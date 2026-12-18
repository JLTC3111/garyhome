// Match the existing production hostname redirect (apex -> www). Preview and
// deployment environment names must never become indexable canonical URLs.
export const CANONICAL_SITE_ORIGIN = "https://www.garyhome.vn";
export const STAFF_PORTAL_ORIGIN = "https://staff.garyhome.vn";
export const LOCAL_STAFF_HOST = "staff.localhost";
export const HOME_PORTAL_ORIGINS = { public: CANONICAL_SITE_ORIGIN, staff: STAFF_PORTAL_ORIGIN };
const HOME_HOSTED_AUTH_ORIGIN = "https://duyiihsmaqfgwezmsnjs.supabase.co";

export function customerConfirmationUrl(pageOrigin: string, authUrl?: string) {
  // A local or preview frontend can share the same Auth backend as production.
  const origin = authUrl && new URL(authUrl).origin === HOME_HOSTED_AUTH_ORIGIN
    ? CANONICAL_SITE_ORIGIN : pageOrigin;
  return new URL("/account", origin).href;
}

export function localHomePortalOrigins(host: string | null) {
  if (process.env.NODE_ENV !== "development") return null;
  const match = /^(localhost|127\.0\.0\.1|staff\.localhost)(:\d{1,5})?$/.exec(host?.toLowerCase() || "");
  if (!match) return null;
  const [, hostname, port = ""] = match;
  if (Number(port.slice(1)) > 65535) return null;
  return {
    public: `http://${hostname === "127.0.0.1" ? hostname : "localhost"}${port}`,
    staff: `http://${LOCAL_STAFF_HOST}${port}`,
  };
}

export function homePortalOrigins(host: string | null) {
  const local = localHomePortalOrigins(host);
  if (local) return local;

  // Gary Home's Netlify branch deploys and deploy previews serve both portals
  // on the same hostname. Only accept deploy hosts for this site.
  const previewHost = host?.toLowerCase();
  if (previewHost && /^[a-z0-9][a-z0-9-]*--garyhomerental\.netlify\.app(?::443)?$/.test(previewHost)) {
    const origin = `https://${previewHost.replace(/:443$/, "")}`;
    return { public: origin, staff: origin };
  }

  return HOME_PORTAL_ORIGINS;
}
