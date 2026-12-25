"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type RefObject } from "react";
import { listingPartUrl, withListingText, type ListingPart, type ListingParts } from "@/lib/listing-parts";
import { fetchWithDeadline } from "@/lib/requests";
import type { Content, Property } from "@/lib/types";

type Entry = { url: string; at: number; status: "loading" | "ready" | "failed"; data?: ListingParts[ListingPart] };

const RETRY_MS = 15_000;
// Listings refreshed in the browser do not know the file version. Ask for the current one again later.
const RECHECK_MS = 5 * 60_000;
// One entry for the descriptions and one for each group of photos.
const entries = new Map<string, Entry>();
const slot = (part: ListingPart, group?: number) => group === undefined ? part : part + group;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function update(key: string, entry: Entry) {
  entries.set(key, entry);
  for (const listener of listeners) listener();
}

// One download serves every search, or every card in a group. The browser cache answers later visits.
async function load(part: ListingPart, version?: string, group?: number) {
  const key = slot(part, group), url = listingPartUrl(part, version), current = entries.get(key);
  if (current?.url === url) {
    const age = Date.now() - current.at;
    if (current.status === "loading" || current.status === "ready" && (version || age < RECHECK_MS) || current.status === "failed" && age < RETRY_MS) return;
  }
  update(key, { url, at: Date.now(), status: "loading", data: current?.data });
  let result: Pick<Entry, "status" | "data">;
  try {
    const response = await fetchWithDeadline(url, { credentials: "omit" }, 20_000);
    if (!response.ok) throw new Error("Listing file unavailable");
    result = { status: "ready", data: await response.json() as ListingParts[ListingPart] };
  } catch { result = { status: "failed", data: current?.data }; }
  if (entries.get(key)?.url === url) update(key, { url, at: Date.now(), ...result });
}

/** Listings with their long text for keyword search. Nothing downloads until there is a query. */
export function useSearchableListings({ properties, listingParts }: Content, query: string) {
  const wanted = query.trim(), version = listingParts?.text;
  const entry = useSyncExternalStore(subscribe, () => entries.get("text"), () => undefined);
  const text = entry?.data as ListingParts["text"] | undefined, shortened = properties.some(property => property.card_only);
  useEffect(() => { if (wanted && shortened) void load("text", version); }, [wanted, shortened, version]);
  const listings = useMemo(() => withListingText(properties, text), [properties, text]);
  const missing = !!wanted && shortened && !text;
  return { listings, pending: missing && entry?.status !== "failed", failed: missing && entry?.status === "failed" };
}

/** A card's photos. Until the visitor comes near, a shortened card keeps only its cover. */
export function useCardPhotos(property: Property, content: Content, card: RefObject<Element | null>) {
  const shortened = (property.photo_count ?? 0) > property.images.length, group = property.photo_group;
  const version = group === undefined ? undefined : content.listingParts?.photoGroups?.[group];
  const [near, setNear] = useState(false), wanted = shortened && near;
  const photos = useSyncExternalStore(subscribe, () => wanted ? (entries.get(slot("photos", group))?.data as ListingParts["photos"] | undefined)?.[property.id] : undefined, () => undefined);
  useEffect(() => {
    if (!shortened || near || !card.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(changes => { if (changes.some(change => change.isIntersecting)) setNear(true); }, { rootMargin: "800px 0px" });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [shortened, near, card]);
  useEffect(() => { if (wanted) void load("photos", version, group); }, [wanted, version, group]);
  return photos ?? property.images;
}
