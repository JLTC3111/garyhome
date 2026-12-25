import { backendConfig } from "@/lib/server";
import { r2ListingPhotoSettings, type R2ListingPhotoConfig } from "@/lib/r2-listing-photo-config";

export type PublicBackend = { url: string; publishableKey: string; configured: boolean; listingPhotoStorage?: R2ListingPhotoConfig };

/** The connection settings every browser may see. Pages carry them, so a visit does not ask for them again. */
export function publicBackend(): PublicBackend {
  const { url, key } = backendConfig(), listingPhotoStorage = r2ListingPhotoSettings()?.config;
  return { url, publishableKey: key, configured: !!(url && key), ...(listingPhotoStorage ? { listingPhotoStorage } : {}) };
}
