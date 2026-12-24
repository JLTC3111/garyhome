import { BLOCKED_CRAWLER_PATTERN } from "./crawlers.ts";
import { CURRENCY_COOKIE } from "./currency.ts";

// Public pages depend only on their address and the currency cookie, so visitors can
// share a copy. Account, enquiry and staff pages have no /en or /vi address and are
// never stored. Other hosts are left out because staff links differ on previews.
const headers = [
  { key: "Cache-Control", value: "public, max-age=60" },
  { key: "Netlify-CDN-Cache-Control", value: "public, s-maxage=60, stale-while-revalidate=300, durable" },
  { key: "Netlify-Vary", value: `query,cookie=${CURRENCY_COOKIE}` },
];
const has = [{ type: "host" as const, value: "www.garyhome.vn" }];
// A refused crawler must never leave its 403 in the cache for real visitors.
const missing = [{ type: "header" as const, key: "user-agent", value: BLOCKED_CRAWLER_PATTERN }];

export const publicPageCache = ["/:locale(en|vi)", "/:locale(en|vi)/:path*"].map(source => ({ source, has, missing, headers }));
