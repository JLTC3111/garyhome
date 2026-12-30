import type { NextConfig } from "next";
import movedAssets from "./data/asset-paths.json";
import { LOCAL_STAFF_HOST } from "./lib/site-origin";
import { publicPageCache, reviewPageTags } from "./lib/page-cache";

const branch = process.env.BRANCH?.toLowerCase();
const deployment = branch === "r2migration" ? "staging"
  : branch === "main" || process.env.CONTEXT === "production" ? "production" : "";

const nextConfig: NextConfig = {
  env: { GARY_HOME_DEPLOYMENT: deployment },
  allowedDevOrigins: [LOCAL_STAFF_HOST],
  images: { unoptimized: true },
  // Return the final localized Metadata API result in the initial HTML head
  // for browsers and crawlers alike, rather than streaming it after the body.
  htmlLimitedBots: /.*/,
  async headers() {
    return [...publicPageCache, ...reviewPageTags, { source: "/shared/gary-apps/v1/:asset*", headers: [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
      { key: "X-Content-Type-Options", value: "nosniff" },
    ] }, { source: "/images/optimized/:asset*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }, { source: "/enquiry", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] }];
  },
  async redirects(){return Object.entries(movedAssets).map(([source,destination])=>({source,destination,permanent:true}));}
};

export default nextConfig;
