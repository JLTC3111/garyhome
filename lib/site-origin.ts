// Match the existing production hostname redirect (apex -> www). Preview and
// deployment environment names must never become indexable canonical URLs.
export const CANONICAL_SITE_ORIGIN = "https://www.garyhome.vn";
export const STAFF_PORTAL_ORIGIN = "https://staff.garyhome.vn";
export const LOCAL_STAFF_HOST = "staff.localhost";
export const HOME_PORTAL_ORIGINS = { public: CANONICAL_SITE_ORIGIN, staff: STAFF_PORTAL_ORIGIN };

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
