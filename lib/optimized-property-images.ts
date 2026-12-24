import {PROPERTY_IMAGE_ORIGIN, propertyPhotoPath, propertyPhotoUrl} from "./property-photo-files";
import {assetUrl, listingMediaUrl} from "./asset-origin";

const transformPrefix = PROPERTY_IMAGE_ORIGIN + "/storage/v1/render/image/public/property-media/";

// Resolve legacy transform URLs at display time. CMS references, filename
// metadata keys and the photo rename workflow still use the stored source.
export function publicPropertyImageSource(src: string) {
  const key = src.startsWith(transformPrefix) ? propertyPhotoPath(src, PROPERTY_IMAGE_ORIGIN) : null;
  return listingMediaUrl(key ? propertyPhotoUrl(PROPERTY_IMAGE_ORIGIN, key) : assetUrl(src));
}
