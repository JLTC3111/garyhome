import { listingMediaUrl } from "./asset-origin.ts";
import { applyPropertyOrder, newestFirst } from "./property-order.ts";
import { isPublicRental } from "./rentals.ts";
import type { Content, Property, PropertyOrderScope } from "./types";

// Listing pages embed every home, and that HTML is downloaded again on each visit.
// Keep each row to what its card shows. The other photos and the long text live in
// separate files whose address changes with their content, so browsers can keep them.
// Photos come in groups of about 10 KB, because most visitors look at one or two pages of homes.
const PHOTO_GROUP = 24;
export const LISTING_PARTS = ["photos", "text"] as const;
export type ListingPart = (typeof LISTING_PARTS)[number];
/** Studio also starts from "rows": every published listing with the fields Studio lists. No page names it. */
export type ListingFile = ListingPart | "rows";

const searchText = ["overview_en", "overview_vi", "location_en", "location_vi", "description_en", "description_vi"] as const;
// Only listing details and Studio show these. Both read complete rows.
const detailFields = ["furnishings_en", "furnishings_vi", "image_metadata", "image_filenames", "map_address"] as const;

export type ListingText = Partial<Pick<Property, (typeof searchText)[number]>>;
export type ListingParts = { photos: Record<string, string[]>; text: Record<string, ListingText> };

export const LISTING_CARD_COLUMNS = "id,slug,title_en,title_vi,listing_code,author_id,price_period,rental_term,seo_features,"
  + "district_slug,address,price,price_max,currency,price_vnd,price_vnd_max,listing_type,property_type,bedrooms,bathrooms,"
  + "area_sqm,amenities,images,featured,status,availability,published_at,sort_order,created_at,updated_at";

export function listingPartUrl(part: ListingFile, version?: string) {
  return `/catalogue/${part}${version ? `-${version}` : ""}.json`;
}
export function readListingPartUrl(file: string): { part: ListingFile; version?: string } | null {
  const match = /^(photos|text|rows)(?:-([0-9a-f]{16}))?\.json$/.exec(file);
  return match ? { part: match[1] as ListingFile, version: match[2] } : null;
}

export function listingCard(property: Property): Property {
  const card: Property = { ...property, description_en: "", description_vi: "", source_url: null, card_only: true };
  for (const field of ["overview_en", "overview_vi", "location_en", "location_vi", ...detailFields] as const) delete card[field];
  // The database still returns this unused column.
  delete (card as { video_url?: unknown }).video_url;
  return card;
}

/** Homes in the order they were published, so neighbours on a page share a file and a new home changes only the last one. */
export function photoGroups(properties: Property[]): Property[][] {
  const homes = properties.filter(row => row.images.length > 1).sort(newestFirst).reverse();
  return Array.from({ length: Math.ceil(homes.length / PHOTO_GROUP) }, (_, i) => homes.slice(i * PHOTO_GROUP, (i + 1) * PHOTO_GROUP));
}

// The first cards on these pages open with their whole gallery. Later cards start with the cover.
const openGalleries: Record<string, { scope: PropertyOrderScope; count: number } | undefined> = {
  "/": { scope: "home", count: 6 }, "/homes": { scope: "listings", count: 12 },
};
export function trimListings(content: Content, path: string): Content {
  const first = openGalleries[path];
  const open = new Set(first ? applyPropertyOrder(content.properties.filter(isPublicRental), content.propertyOrders?.[first.scope])
    .slice(0, first.count).map(property => property.id) : []);
  const group = new Map(photoGroups(content.properties).flatMap((homes, i) => homes.map(home => [home.id, i] as const)));
  return { ...content, properties: content.properties.map(property => {
    const card = listingCard(property), count = property.images.length;
    // Cards are sorted by the day a home was published and use neither of these.
    if (property.published_at) card.created_at = card.updated_at = "";
    return count < 2 || open.has(property.id) ? card
      : { ...card, images: property.images.slice(0, 1), photo_count: count, photo_group: group.get(property.id) };
  }) };
}

export function listingPart(part: ListingPart, properties: Property[]): ListingParts[ListingPart] {
  if (part === "photos") return Object.fromEntries(properties.filter(row => row.images.length > 1).map(row => [row.id, row.images.map(src => listingMediaUrl(src))]));
  return Object.fromEntries(properties.map(row => [row.id, Object.fromEntries(
    searchText.filter(field => row[field]?.trim()).map(field => [field, row[field]]),
  )] as const).filter(([, text]) => Object.keys(text).length));
}

export function withListingText(properties: Property[], text?: ListingParts["text"]) {
  return text ? properties.map(row => row.card_only && text[row.id] ? { ...row, ...text[row.id] } : row) : properties;
}
