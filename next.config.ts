import type { NextConfig } from "next";
import movedAssets from "./data/asset-paths.json";
import { LOCAL_STAFF_HOST } from "./lib/site-origin";

const nextConfig: NextConfig = {
  allowedDevOrigins: [LOCAL_STAFF_HOST],
  // Return the final localized Metadata API result in the initial HTML head
  // for browsers and crawlers alike, rather than streaming it after the body.
  htmlLimitedBots: /.*/,
  async headers() {
    return [{ source: "/shared/gary-apps/v1/:asset*", headers: [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
      { key: "X-Content-Type-Options", value: "nosniff" },
    ] }];
  },
  async redirects(){return Object.entries(movedAssets).map(([source,destination])=>({source,destination,permanent:true}));}
};

export default nextConfig;
