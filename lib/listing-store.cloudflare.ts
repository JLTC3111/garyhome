import type { Property } from "./types";

// The local preview runs in a Worker. Its cache is kept in .wrangler, so a restart
// or a code change does not download all the listings again.
const cache = () => (caches as unknown as { default: Cache }).default;
const address = (key: string) => "https://listing-copy.invalid/" + key;

export async function readListingCopy(key: string): Promise<Property[] | null> {
  const copy = await cache().match(address(key));
  return copy ? await copy.json() as Property[] : null;
}

export async function saveListingCopy(key: string, rows: Property[]) {
  await cache().put(address(key), Response.json(rows, { headers: { "Cache-Control": "max-age=31536000" } }));
}
