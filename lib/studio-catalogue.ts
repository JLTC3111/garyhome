import type { SupabaseClient } from "@supabase/supabase-js";
import { listingPartUrl } from "./listing-parts.ts";
import { firstPageCount, readAllRows } from "./pagination.ts";
import { fetchWithDeadline } from "./requests.ts";
import type { Property } from "./types";

// Keep sortable fields, ordering keys, and the photo list used by Studio KPI
// and media tools. Editors fetch the full row before opening a saved listing.
export const STUDIO_PROPERTY_FIELDS = "id,slug,listing_code,title_en,title_vi,author_id,description_en,description_vi,district_slug,address,map_address,price,price_max,currency,price_vnd,price_vnd_max,price_period,rental_term,listing_type,property_type,bedrooms,bathrooms,area_sqm,amenities,images,video_url,featured,status,availability,published_at,source_url,sort_order,created_at,updated_at";

export const STUDIO_REFRESH_AGE_MS = 5 * 60 * 1000;

const LISTING_BATCH = 50;
const fields = STUDIO_PROPERTY_FIELDS.split(",") as (keyof Property)[];

export function studioRow(property: Property) {
  return Object.fromEntries(fields.map(field => [field, property[field]])) as Partial<Property>;
}

/** Listings in display order, exactly as the database returned them. */
export type StudioListings = Map<string, Property>;

function byId(rows: Property[]): StudioListings {
  return new Map(rows.map(row => [row.id, row]));
}

/** The published listings from this site's own file, or nothing when it cannot supply complete rows. */
export async function readPublishedRows(signal: AbortSignal): Promise<StudioListings> {
  try {
    const response = await fetchWithDeadline(listingPartUrl("rows"), { credentials: "omit", signal }, 10_000);
    const rows: unknown = response.ok ? await response.json() : null;
    return byId(Array.isArray(rows) && rows.every(row => row && fields.every(field => field in row)) ? rows : []);
  } catch { return new Map(); }
}

/** Every listing Studio may see. The complete list is a large download, so this reads when each
 *  listing last changed and then downloads only those that differ from the rows already held.
 *  The database moves updated_at forward on every write, so equal times mean equal rows. */
export async function readStudioListings(db: SupabaseClient, columns: string, held: StudioListings | Promise<StudioListings>, signal: AbortSignal): Promise<StudioListings> {
  const read = (select: string, ids?: string[]) => readAllRows<Property>((from, to) => {
    const query = db.from("properties").select(select, firstPageCount(from));
    return (ids ? query.in("id", ids) : query).order("sort_order").order("id").range(from, to).abortSignal(signal) as unknown as
      PromiseLike<{ data: Property[] | null; error: unknown; count: number | null }>;
  });
  const [index, known] = await Promise.all([read("id,updated_at"), held]);
  if (!known.size) return byId(await read(columns));
  const rows = byId(index.flatMap(({ id, updated_at }) => {
    const row = known.get(id);
    return row && row.updated_at === updated_at ? [row] : [];
  }));
  const changed = index.filter(({ id }) => !rows.has(id)).map(({ id }) => id);
  const batches = Array.from({ length: Math.ceil(changed.length / LISTING_BATCH) }, (_, n) => changed.slice(n * LISTING_BATCH, (n + 1) * LISTING_BATCH));
  for (const row of (await Promise.all(batches.map(ids => read(columns, ids)))).flat()) rows.set(row.id, row);
  // Follow the index for the order. A listing deleted between the two reads has no row.
  return byId(index.flatMap(({ id }) => rows.get(id) ?? []));
}
