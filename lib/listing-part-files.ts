import { createHash } from "node:crypto";
import { listingPart, photoGroups, trimListings, type ListingFile } from "./listing-parts.ts";
import { studioRow } from "./studio-catalogue.ts";
import type { Content, Property } from "./types";

// Server only. The version is a hash of the file, so an unchanged file keeps its address.
export type ListingPartFile = { version: string; body: string };

export function listingPartFile(part: ListingFile, properties: Property[]): ListingPartFile {
  const body = JSON.stringify(part === "rows" ? properties.map(studioRow) : listingPart(part, properties));
  return { version: createHash("sha256").update(body).digest("hex").slice(0, 16), body };
}

/** One file for each group of homes. A card's photo_group is its place in this list. */
export function photoGroupFiles(properties: Property[]): ListingPartFile[] {
  return photoGroups(properties).map(homes => listingPartFile("photos", homes));
}

export function listingPageContent(content: Content, path: string): Content {
  return { ...trimListings(content, path), listingParts: {
    photoGroups: photoGroupFiles(content.properties).map(file => file.version), text: listingPartFile("text", content.properties).version,
  } };
}
