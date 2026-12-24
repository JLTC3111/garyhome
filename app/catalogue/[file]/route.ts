import { listingPartFile, type ListingPartFile } from "@/lib/listing-part-files";
import { listingPartUrl, readListingPartUrl, type ListingPart } from "@/lib/listing-parts";
import { readListingPartRows } from "@/lib/public-content";
import { publicSupabase } from "@/lib/server";

// Photos and long text for the listing pages. A versioned address never changes its
// content, so browsers and the CDN keep it. This stays outside /api, which crawlers skip.
const headers = { "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };
const copies = new Map<ListingPart, { at: number; file: Promise<ListingPartFile> }>();

async function currentFile(db: NonNullable<ReturnType<typeof publicSupabase>>, part: ListingPart, version?: string) {
  const held = copies.get(part), age = held ? Date.now() - held.at : Infinity;
  if (held && age < 60_000) {
    const file = await held.file;
    // A page can name a newer version than this copy. Limit how often that causes a read.
    if (!version || file.version === version || age < 5_000) return file;
  }
  const next = { at: Date.now(), file: readListingPartRows(db, part).then(rows => listingPartFile(part, rows)) };
  copies.set(part, next);
  try { return await next.file; } catch (error) {
    if (copies.get(part) === next) copies.delete(part);
    throw error;
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const wanted = readListingPartUrl((await params).file), db = wanted && publicSupabase();
  if (!wanted || !db) return new Response(null, { status: 404, headers: { ...headers, "Cache-Control": "no-store" } });
  try {
    const file = await currentFile(db, wanted.part, wanted.version);
    if (!wanted.version) return new Response(null, { status: 307, headers: { ...headers, "Cache-Control": "no-store", Location: listingPartUrl(wanted.part, file.version) } });
    // An outdated address still gets the current listings, but nothing may store them under it.
    return new Response(file.body, { headers: { ...headers, "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": file.version === wanted.version ? "public, max-age=31536000, immutable" : "no-store" } });
  } catch {
    console.warn("[Gary Home] Listing file unavailable", { part: wanted.part });
    return Response.json({ error: "Listing details are temporarily unavailable." }, { status: 503, headers: { ...headers, "Cache-Control": "no-store" } });
  }
}
