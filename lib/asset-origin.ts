// Site photos can be served from a custom image domain. Set NEXT_PUBLIC_ASSET_ORIGIN
// only after scripts/upload-site-assets.mjs --check passes for that domain. The files
// also stay in public/, so older links work and removing the setting switches back.
export function readAssetOrigin(value?: string, name = "NEXT_PUBLIC_ASSET_ORIGIN") {
  if (!value) return "";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value.replace(/\/$/, "") || url.hostname.endsWith(".r2.dev")) {
    throw new Error(name + " must be an https custom domain without a path, not an r2.dev address.");
  }
  return url.origin;
}
const origin = readAssetOrigin(process.env.NEXT_PUBLIC_ASSET_ORIGIN);

// Seasonal art stays with the site, because the Xmas lettering is drawn with WebGL and needs
// the page's own origin. The frost picture is only painted, so it can move. Icons, fonts and
// the shared app files also stay.
const movable = /^\/(?:images\/(?!seasonal\/(?!fern-frost))|vinhomes_affiliation\/)/;

export function assetUrl(path: string, base = origin) {
  return base && movable.test(path) ? base + path : path;
}
export function assetSrcSet(srcSet: string, base = origin) {
  return base ? srcSet.split(", ").map(item => assetUrl(item, base)).join(", ") : srcSet;
}

// Listing media keeps its original R2 address as its identity in the database, drafts
// and cleanup records. Visitors load the same file through the bucket's custom domain.
const LISTING_R2_ORIGIN = "https://pub-75f16771a5604719bf1a6dc8a07d1f01.r2.dev";
const listingOrigin = readAssetOrigin(process.env.NEXT_PUBLIC_LISTING_MEDIA_ORIGIN, "NEXT_PUBLIC_LISTING_MEDIA_ORIGIN");

// Older listing photos are stored in Supabase. The Worker in cloudflare/listing-photos.mjs
// copies each one to R2 when it is first loaded. Their saved addresses do not change either.
const SUPABASE_PHOTO = /^https:\/\/duyiihsmaqfgwezmsnjs\.supabase\.co\/storage\/v1\/object\/public\/property-media\/(properties\/(?:[\w-]+\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|avif))$/i;
const supabasePhotoOrigin = readAssetOrigin(process.env.NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN, "NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN");

export function listingMediaUrl(src: string, base = listingOrigin, photoBase = supabasePhotoOrigin) {
  if (base && src.startsWith(LISTING_R2_ORIGIN + "/")) return base + src.slice(LISTING_R2_ORIGIN.length);
  const photo = photoBase && SUPABASE_PHOTO.exec(src);
  return photo ? `${photoBase}/${photo[1]}` : src;
}
