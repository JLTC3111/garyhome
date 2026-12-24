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

// Seasonal art is drawn on a canvas and needs the page's own origin. Icons, fonts and
// the shared app files also stay with the site.
const movable = /^\/(?:images\/(?!seasonal\/)|vinhomes_affiliation\/)/;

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
export function listingMediaUrl(src: string, base = listingOrigin) {
  return base && src.startsWith(LISTING_R2_ORIGIN + "/") ? base + src.slice(LISTING_R2_ORIGIN.length) : src;
}
