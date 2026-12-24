import { createHash } from "node:crypto";
import { LISTING_PARTS, listingPart, trimListings, type ListingPart } from "./listing-parts.ts";
import type { Content, Property } from "./types";

// Server only. The version is a hash of the file, so an unchanged file keeps its address.
export type ListingPartFile = { version: string; body: string };

export function listingPartFile(part: ListingPart, properties: Property[]): ListingPartFile {
  const body = JSON.stringify(listingPart(part, properties));
  return { version: createHash("sha256").update(body).digest("hex").slice(0, 16), body };
}

export function listingPageContent(content: Content, path: string): Content {
  return { ...trimListings(content, path), listingParts: Object.fromEntries(
    LISTING_PARTS.map(part => [part, listingPartFile(part, content.properties).version]),
  ) };
}
