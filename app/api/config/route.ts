import { backendConfig } from "@/lib/server";
import { r2ListingPhotoSettings } from "@/lib/r2-listing-photo-config";
export async function GET() {
  const { url, key } = backendConfig();
  const listingPhotoStorage = r2ListingPhotoSettings()?.config;
  return Response.json({ url, publishableKey: key, configured: !!(url && key), ...(listingPhotoStorage ? { listingPhotoStorage } : {}) },
    { headers: { "Cache-Control": url && key && !listingPhotoStorage ? "public, max-age=300, s-maxage=300" : "no-store" } });
}
