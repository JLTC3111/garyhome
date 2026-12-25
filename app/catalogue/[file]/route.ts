import { listingPartFile, photoGroupFiles, type ListingPartFile } from "@/lib/listing-part-files";
import { listingPartUrl, readListingPartUrl, type ListingFile } from "@/lib/listing-parts";
import { publicSupabase, publishedListings } from "@/lib/server";

// Photos and long text for the listing pages, and the published rows Studio starts from.
// A versioned address never changes its content, so browsers and the CDN keep it. This
// stays outside /api, which crawlers skip.
const headers = { "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };
// The first file covers every home. Pages ask for photos in groups, which follow it.
const copies = new Map<ListingFile, { at: number; files: Promise<ListingPartFile[]> }>();

async function currentFile(db: NonNullable<ReturnType<typeof publicSupabase>>, part: ListingFile, version?: string) {
  const named = (files: ListingPartFile[]) => files.find(file => file.version === version);
  const held = copies.get(part), age = held ? Date.now() - held.at : Infinity;
  if (held && age < 60_000) {
    const files = await held.files, file = named(files);
    // A page can name a newer version than this copy. Limit how often that causes a read.
    if (file || !version || age < 5_000) return file ?? files[0];
  }
  const next = { at: Date.now(), files: publishedListings(db).then(rows =>
    [listingPartFile(part, rows), ...(part === "photos" ? photoGroupFiles(rows) : [])]) };
  copies.set(part, next);
  try { const files = await next.files; return named(files) ?? files[0]; } catch (error) {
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
