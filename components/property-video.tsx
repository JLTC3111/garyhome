"use client";

import { listingMediaUrl } from "@/lib/asset-origin";
import { propertyVideoUrlError } from "@/lib/property-video";
import { useSite } from "./site-context";

export function PropertyVideo({ url, title }: { url?: string | null; title?: string }) {
  const { t } = useSite();
  if (!url || propertyVideoUrlError(url)) return null;
  const src = listingMediaUrl(url);
  return <figure className="property-video">
    <video src={src} controls playsInline preload="metadata" aria-label={title || t("Property video", "Video bất động sản")}
      style={{ display: "block", width: "100%", maxHeight: "70vh", background: "#10241b" }}>
      <a href={src}>{t("Open property video", "Mở video bất động sản")}</a>
    </video>
  </figure>;
}
