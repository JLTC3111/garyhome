// Public storage origin used by this project and its matching database constraint.
const LISTING_VIDEO_ORIGIN = "https://duyiihsmaqfgwezmsnjs.supabase.co";
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const savedVideoPath = new RegExp(`^/storage/v1/object/public/listing-videos/${uuid}/${uuid}/${uuid}\\.mp4$`, "i");
const unsupported = "This listing’s video can’t be used. Remove it, then save again.";

/** Videos can no longer be uploaded, so only one already stored for a listing is accepted. */
export function propertyVideoUrlError(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 2048) return unsupported;
  try {
    const url = new URL(value);
    if (url.origin === LISTING_VIDEO_ORIGIN && value.startsWith(LISTING_VIDEO_ORIGIN + "/") && !url.username && !url.password && !url.search && !url.hash && savedVideoPath.test(url.pathname)) return null;
  } catch { /* Show the same actionable message for any unsupported video URL. */ }
  return unsupported;
}
