"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { contentAssets } from "@/lib/content-assets";
import type { Property } from "@/lib/types";
import { useSite } from "./site-context";
import { PropertyDetailContent } from "./property-detail";
import { LanguageSwitcher } from "./language-switcher";
import { useR2StaffMediaSources } from "./use-r2-staff-media";
import { imageFilenameKey } from "@/lib/image-filenames";

// Mounted from Studio only after the existing staff session has resolved.
// The draft is fetched with that staff session, so the properties RLS policy
// and editorTask's account checks still govern access to every preview.
export function StaffListingPreview({ listingId }: { listingId: string }) {
  const { content, t, editorTask, portalOrigins } = useSite();
  const [property, setProperty] = useState<Property | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!root?.dataset) return;
    const previous = root.dataset.homePublic;
    root.dataset.homePublic = "true";
    return () => {
      if (previous === undefined) delete root.dataset.homePublic;
      else root.dataset.homePublic = previous;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setProperty(null);
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(listingId)) {
      setLoading(false);
      return;
    }
    void editorTask(async (db, signal) => {
      const {data,error} = await db.from("properties").select("*").eq("id",listingId)
        .abortSignal(AbortSignal.any([signal,controller.signal])).maybeSingle();
      if (error || !data) throw new Error("Listing unavailable");
      return data as Property;
    }).then(record => {
      if (!controller.signal.aborted) setProperty(record);
    }).catch(() => {
      if (!controller.signal.aborted) setProperty(null);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [listingId, editorTask, retry]);

  const media=useR2StaffMediaSources(property?.images??[]);
  const preview=property?{...property,images:property.images.map(media.source),image_metadata:Object.fromEntries(property.images.flatMap(src=>{
    const metadata=property.image_metadata?.[imageFilenameKey(src)];return metadata?[[imageFilenameKey(media.source(src)),metadata]]:[];
  }))}:null;
  const listing = preview ? contentAssets({...content,properties:[preview]}).properties[0] : null;
  return <div className="staff-listing-preview">
    <header className="staff-listing-preview-bar">
      <div className="container">
        <a className="text-link" href={`${portalOrigins.staff}/admin`}><ArrowLeft size={17}/>{t("Back to listings", "Quay lại tin đăng")}</a>
        <span>{t("Staff-only listing preview", "Xem trước tin đăng dành cho nhân viên")}</span>
        <LanguageSwitcher/>
      </div>
    </header>
    {loading||media.loading ? <div className="container section" role="status">{t("Loading listing preview…", "Đang tải bản xem trước tin đăng…")}</div> :
      listing ? <PropertyDetailContent property={listing} district={content.neighbourhoods.find(row=>row.slug===listing.district_slug)} preview/> :
        <div className="container section empty-state"><h1>{t("Listing preview unavailable", "Không thể xem trước tin đăng")}</h1><button className="button" type="button" onClick={()=>setRetry(value=>value+1)}>{t("Retry", "Thử lại")}</button></div>}
  </div>;
}
