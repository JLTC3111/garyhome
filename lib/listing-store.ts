import { getStore } from "@netlify/blobs";
import type { Property } from "./types";

// One complete copy of the published listings that belongs to the site, not to a deploy.
// Each deploy starts with an empty Next.js cache, so without this copy every push made
// each server download all the listings from Supabase again.
// The Sites/Vite build aliases this module to listing-store.cloudflare.ts.
function store(signal: AbortSignal) {
  // Only Netlify supplies one, and only while the site runs. Builds and other hosts have none.
  // Next.js shares an answer between readers unless the request has a signal, and the store
  // then waits forever when there is no copy yet.
  try { return getStore({ name: "gary-home-listings", fetch: (url, init) => fetch(url, { ...init, signal }) }); } catch { return null; }
}

export async function readListingCopy(key: string, signal: AbortSignal): Promise<Property[] | null> {
  return await store(signal)?.get(key, { type: "json" }) ?? null;
}

export async function saveListingCopy(key: string, rows: Property[], signal: AbortSignal) {
  await store(signal)?.setJSON(key, rows);
}
