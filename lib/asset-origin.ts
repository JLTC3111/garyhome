// Site photos can be served from a custom image domain. Set NEXT_PUBLIC_ASSET_ORIGIN
// only after scripts/upload-site-assets.mjs --check passes for that domain. The files
// also stay in public/, so older links work and removing the setting switches back.
export function readAssetOrigin(value?: string) {
  if (!value) return "";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value.replace(/\/$/, "") || url.hostname.endsWith(".r2.dev")) {
    throw new Error("NEXT_PUBLIC_ASSET_ORIGIN must be an https custom domain without a path, not an r2.dev address.");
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
