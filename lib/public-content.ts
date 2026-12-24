import type { SupabaseClient } from "@supabase/supabase-js";
import type { Content, FeedbackProperty, Property } from "./types";
import { assetPath, contentAssets, listingAssets } from "./content-assets.ts";
import { LISTING_CARD_COLUMNS, listingCard } from "./listing-parts.ts";
import { propertyOrders } from "./property-order.ts";
import { fetchWithDeadline, request } from "./requests.ts";
import { firstPageCount, readAllRows } from "./pagination.ts";
import { unlocalizedPath } from "./localized-routes.ts";

// The supplied Vinhomes collection is static and needs only the shared shell.
const listingPages = new Set(["/","/homes","/neighbourhoods","/saved","/cart","/account"]);
const cataloguePaths = new Set([...listingPages,"/sitemap.xml"]);
const orderedPages = new Set(["/","/homes","/saved","/cart"]);
const feedbackColumns = ["id","slug","listing_code","address","status","listing_type","availability"] as const;

export function isListingPage(path?: string): path is string { return !!path && listingPages.has(path); }
/** Whether content read for one listing page already has everything another one shows. */
export function coversListingPage(from: string, to: string) {
  return (from === "/" || to !== "/") && (orderedPages.has(from) || !orderedPages.has(to));
}

export function publicContentPath(pathname: string) {
  const path = unlocalizedPath(pathname).replace(/\/+$/, "") || "/";
  return cataloguePaths.has(path) || path === "/feedback" || path === "/activities" || path === "/tips-and-news"
    || /^\/(homes|tips-and-news)\/[a-z0-9-]+$/.test(path) ? path : "/shell";
}

function publicProperties(db: SupabaseClient, columns = "*", from = -1) {
  return db.from("home_public_properties").select(columns,firstPageCount(from)).eq("status","published")
    .eq("listing_type","rent").in("availability",["available","on_request"]).order("sort_order").order("id");
}

export async function readSavedPublicProperties(db: SupabaseClient, ids: string[], signal: AbortSignal) {
  ids = ids.filter(id=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id));
  const properties: Property[] = [];
  for (let index = 0; index < ids.length; index += 50) {
    const batch = ids.slice(index,index+50);
    properties.push(...await readAllRows(async (from,to)=>{
      const result = await publicProperties(db,"*",from).in("id",batch).range(from,to).abortSignal(signal);
      if (result.error) throw new ContentReadError("properties",result.status,result.error.code);
      return {data:result.data as unknown as Property[],error:null,count:result.count};
    },50));
  }
  return properties;
}

export class ContentReadError extends Error {
  readonly resource: string;
  readonly status: number;
  readonly code: string;
  constructor(resource: string, status: number, code: string) {
    super("Public content unavailable");
    this.name = "ContentReadError";
    this.resource = resource;
    this.status = status;
    this.code = code;
  }
}

async function list<T>(resource: string, query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code: string } | null; status: number; count?: number | null }>) {
  const data = await readAllRows(async (from, to) => {
    const result = await query(from, to);
    if (result.error) throw new ContentReadError(resource, result.status, result.error.code);
    return result;
  });
  return { data, error: null };
}
function readActivities(db: SupabaseClient, signal: AbortSignal) {
  return list("site_activities", (from,to) => db.from("site_activities").select("*",firstPageCount(from)).eq("published",true).order("sort_order").order("id").range(from,to).abortSignal(signal));
}
function readOrders(db: SupabaseClient, signal: AbortSignal) {
  return list("property_display_orders", (from,to) => db.from("property_display_orders").select("scope,property_ids",firstPageCount(from)).order("scope").range(from,to).abortSignal(signal));
}

/** What a page shows, from the copy this site shares between visitors. Takes a publicContentPath. */
export async function readSharedContent(path: string, signal: AbortSignal): Promise<Content> {
  const response = await fetchWithDeadline("/api/content" + (path === "/" ? "" : path), { credentials: "omit", signal }, 8000);
  const content = response.ok ? (await response.json() as { content?: Content }).content : undefined;
  if (!content?.settings || !Array.isArray(content.properties)) throw new ContentReadError("site", response.status, "UNAVAILABLE");
  return content;
}

/** Keep listings from an earlier page in this visit and read only what the next page adds. */
export async function completeListingPage(db: SupabaseClient, held: { content: Content; path: string }, path: string, upstream: AbortSignal): Promise<Content> {
  return request(async deadline => {
    const signal = AbortSignal.any([upstream, deadline]);
    const [orders, activities] = await Promise.all([
      orderedPages.has(path) && !orderedPages.has(held.path) ? readOrders(db, signal) : null,
      path === "/" && held.path !== "/" ? readActivities(db, signal) : null,
    ]);
    return { ...held.content, ...(orders ? {propertyOrders:propertyOrders(orders.data)} : {}),
      ...(activities ? {activities:activities.data.map(row=>({...row,image_url:assetPath(row.image_url)}))} : {}) };
  }, 12000);
}

// The shared copy of the published listings, kept by publishedListings in server.ts.
// Next.js stores at most 2 MB in one cached value, and 50 complete rows stay well below that.
export const LISTING_BATCH = 50;

/** Differs whenever a published listing was added, edited or hidden. About 1 KB.
 *  Saves that overlap can finish out of order and be missed, so it also differs every hour. */
export async function readListingMark(db: SupabaseClient): Promise<string> {
  const result = await request(signal => db.from("home_public_properties").select("updated_at",{count:"exact"})
    .order("updated_at",{ascending:false}).limit(1).abortSignal(signal), 12000);
  if (result.error) throw new ContentReadError("properties",result.status,result.error.code);
  return [result.count, result.data[0]?.updated_at, Math.floor(Date.now() / 3600000)].join("@");
}

/** Every published listing in display order with the time it last changed. About 11 KB. */
export async function readListingIndex(db: SupabaseClient): Promise<Pick<Property, "id" | "updated_at">[]> {
  const rows = await request(signal => list("properties", (from,to) => publicProperties(db,"id,updated_at",from).range(from,to).abortSignal(signal)), 12000);
  return rows.data as unknown as Pick<Property, "id" | "updated_at">[];
}

/** One batch of complete rows by position. The index finds any row that moved or changed since. */
export async function readListingBatch(db: SupabaseClient, batch: number): Promise<Property[]> {
  const from = batch * LISTING_BATCH;
  const result = await request(signal => publicProperties(db).range(from,from + LISTING_BATCH - 1).abortSignal(signal), 12000);
  if (result.error) throw new ContentReadError("properties",result.status,result.error.code);
  return (result.data as unknown as Property[]).map(listingAssets);
}

export async function readListingsById(db: SupabaseClient, ids: string[]): Promise<Property[]> {
  return (await request(signal => readSavedPublicProperties(db,ids,signal), 12000)).map(listingAssets);
}

/** Whether a page shows any listing. No path means all public content. */
export function showsListings(path?: string) {
  return !path || cataloguePaths.has(path) || path === "/feedback" || path.startsWith("/homes/");
}

/** What one page takes from the shared copy: the same listings readPublishedContent reads for it. */
export function pageListings(path: string | undefined, rows: Property[]): Pick<Content, "properties" | "feedbackProperties"> {
  if (path === "/feedback") return { properties: [], feedbackProperties: rows.map(row =>
    Object.fromEntries(feedbackColumns.map(column => [column, row[column]])) as unknown as FeedbackProperty) };
  if (!path?.startsWith("/homes/")) return { properties: rows };
  const home = rows.find(row => row.slug === path.slice("/homes/".length));
  return { properties: home ? [home, ...rows.filter(row => row.id !== home.id && row.district_slug === home.district_slug).slice(0,3)] : [] };
}

// Use an anonymous client for these reads, including in the browser. A Studio
// session must never turn the public fallback cache into a cache of draft homes.
// Browsers ask for cards: listing pages then skip the long text and photo metadata.
// The server leaves listings out and adds them from its shared copy.
export async function readPublishedContent(db: SupabaseClient, upstream?: AbortSignal, scope?: string, { cards = false, withListings = true } = {}): Promise<Content> {
  return request(async deadline => {
    const signal = upstream ? AbortSignal.any([upstream, deadline]) : deadline;
    const path = scope && publicContentPath(scope);
    const propertySlug = path?.startsWith("/homes/") ? path.slice("/homes/".length) : "";
    const articleSlug = path?.startsWith("/tips-and-news/") ? path.slice("/tips-and-news/".length) : "";
    const sitemap = path === "/sitemap.xml";
    const feedback = path === "/feedback";
    const cardsOnly = cards && isListingPage(path);
    const propertyColumns = feedback ? feedbackColumns.join(",")
      : sitemap ? "id,slug,status,listing_type,availability,sort_order" : cardsOnly ? LISTING_CARD_COLUMNS : "*";
    const catalogue = !path || cataloguePaths.has(path);
    const activitiesNeeded = !path || path === "/" || path === "/activities";
    const articlesNeeded = !path || sitemap || path === "/tips-and-news" || !!articleSlug;
    const empty = {data:[],error:null};
    async function detailProperties() {
      const row = await publicProperties(db).eq("slug",propertySlug).abortSignal(signal).maybeSingle();
      if (row.error) throw new ContentReadError("properties",row.status,row.error.code);
      if (!row.data) return empty;
      const property = row.data as unknown as Property;
      const related = await publicProperties(db).eq("district_slug",property.district_slug).neq("id",property.id).limit(3).abortSignal(signal);
      if (related.error) throw new ContentReadError("properties",related.status,related.error.code);
      return {data:[property,...(related.data ?? [])],error:null};
    }
    const [properties, neighbourhoods, settings, authors, activities, orders, articles] = await Promise.all([
      !withListings ? empty : propertySlug ? detailProperties() : catalogue || feedback
        ? list("properties", (from,to) => publicProperties(db,propertyColumns,from).range(from,to).abortSignal(signal)) : empty,
      list("neighbourhoods", (from,to) => db.from("neighbourhoods").select("*",firstPageCount(from)).order("sort_order").order("slug").range(from,to).abortSignal(signal)),
      db.from("site_settings").select("*").eq("id", "main").abortSignal(signal).single(),
      (!path || catalogue && !sitemap || propertySlug) ? list("listing_authors", (from,to) => db.from("listing_authors").select("*",firstPageCount(from)).eq("published",true).order("sort_order").order("id").range(from,to).abortSignal(signal)) : empty,
      activitiesNeeded ? readActivities(db,signal) : empty,
      (!path || orderedPages.has(path)) ? readOrders(db,signal) : empty,
      articlesNeeded ? list("editorial_articles", (from,to) => {
        let query = db.from("editorial_articles").select(sitemap?"id,slug,status,published_on,created_at":"*",firstPageCount(from)).eq("status","published");
        if (articleSlug) query = query.eq("slug",articleSlug);
        return query.order("published_on",{ascending:false,nullsFirst:false}).order("id").range(from,to).abortSignal(signal);
      }) : empty,
    ]);
    if (settings.error) throw new ContentReadError("site_settings", settings.status, settings.error.code);
    if (!Array.isArray(properties.data) || !Array.isArray(neighbourhoods.data) || !settings.data) {
      throw new ContentReadError("response", 200, "INVALID_CONTENT");
    }
    // A feedback option has no gallery or pricing. Keep it out of full rental cards on navigation.
    const listings = feedback ? {properties:[], feedbackProperties:properties.data}
      : sitemap ? {properties:(properties.data as Partial<Property>[]).map(row=>({...row,images:[]}))}
      : {properties:cardsOnly?(properties.data as unknown as Property[]).map(listingCard):properties.data};
    return contentAssets({ editorial:articles.data||[], ...listings, neighbourhoods: neighbourhoods.data, settings: settings.data, authors: authors.data||[], activities: activities.data||[],propertyOrders:propertyOrders(orders.data) } as Content);
  }, 12000);
}
