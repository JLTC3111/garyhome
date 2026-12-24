// Cloudflare Worker for the older listing photos, which are stored in Supabase.
// The first visitor to load a photo copies it into the R2 bucket bound as PHOTOS.
// Everyone after that gets the copy, so each photo leaves Supabase only once.
// Setup: docs/site-assets-on-r2.md
const SUPABASE_PHOTOS = "https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/property-media/";
const PHOTO_PATH = /^properties\/(?:[\w-]+\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|avif)$/i;
const PHOTO_TYPE = /^image\/(?:jpeg|png|webp|avif)$/;
const ONE_YEAR = "public, max-age=31536000, immutable";

function reply(body, status, headers) {
  return new Response(body, { status, headers: {
    "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers,
  } });
}

const photoWorker = {
  async fetch(request, env, ctx) {
    const head = request.method === "HEAD";
    if (!head && request.method !== "GET") return reply("Method not allowed", 405, { Allow: "GET, HEAD" });
    const key = new URL(request.url).pathname.slice(1);
    if (!PHOTO_PATH.test(key)) return reply("Not found", 404);

    const held = request.headers.get("If-None-Match");
    const copy = head ? await env.PHOTOS.head(key)
      : await env.PHOTOS.get(key, held ? { onlyIf: new Headers({ "If-None-Match": held }) } : {});
    if (copy) {
      const headers = { "Content-Type": copy.httpMetadata.contentType, "Cache-Control": ONE_YEAR, ETag: copy.httpEtag };
      if (head) return reply(null, 200, { ...headers, "Content-Length": String(copy.size) });
      // R2 leaves out the body when the browser already holds this photo.
      return copy.body ? reply(copy.body, 200, headers) : reply(null, 304, headers);
    }

    const source = await fetch(SUPABASE_PHOTOS + key, { method: request.method });
    // Supabase answers 400 for a file that does not exist.
    if (source.status === 400 || source.status === 404) return reply("Not found", 404);
    const type = (source.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    if (!source.ok || !PHOTO_TYPE.test(type)) return reply("Photo unavailable", 502);
    const headers = { "Content-Type": type, "Cache-Control": ONE_YEAR };
    if (head) return reply(null, 200, headers);

    const photo = await source.arrayBuffer(), length = source.headers.get("Content-Length");
    // The copy is permanent, so never keep part of a photo.
    if (!photo.byteLength || length && Number(length) !== photo.byteLength) return reply("Photo unavailable", 502);
    ctx.waitUntil(env.PHOTOS.put(key, photo, { httpMetadata: { contentType: type, cacheControl: ONE_YEAR } })
      .catch(error => console.error("Could not keep a copy of " + key, error)));
    return reply(photo, 200, headers);
  },
};

export default photoWorker;
