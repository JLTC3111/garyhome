import { BLOCKED_CRAWLER_PATTERN } from "./crawlers.ts";
import { CURRENCY_COOKIE } from "./currency.ts";

/** A minute in browsers and on the CDN. The CDN may show an older copy while it fetches a new one. */
export const sharedCopy = {
  "Cache-Control": "public, max-age=60",
  "Netlify-CDN-Cache-Control": "public, s-maxage=60, stale-while-revalidate=300, durable",
};

// Public pages depend only on their address and the currency cookie, so visitors can
// share a copy. Account, enquiry and staff pages have no /en or /vi address and are
// never stored. Other hosts are left out because staff links differ on previews.
const headers = [
  ...Object.entries(sharedCopy).map(([key, value]) => ({ key, value })),
  { key: "Netlify-Vary", value: `query,cookie=${CURRENCY_COOKIE}` },
];
const has = [{ type: "host" as const, value: "www.garyhome.vn" }];
// A refused crawler must never leave its 403 in the cache for real visitors.
const missing = [{ type: "header" as const, key: "user-agent", value: BLOCKED_CRAWLER_PATTERN }];

export const publicPageCache = ["/:locale(en|vi)", "/:locale(en|vi)/:path*"].map(source => ({ source, has, missing, headers }));

/** Marks every stored copy of the published reviews. Clearing this tag makes the next visitor get the new list. */
export const PUBLISHED_FEEDBACK_TAG = "published-feedback";
export const reviewPageTags = ["", "/feedback", "/activities"].map(page => ({
  source: "/:locale(en|vi)" + page, has, headers: [{ key: "Netlify-Cache-Tag", value: PUBLISHED_FEEDBACK_TAG }],
}));
