"use client";

import { X } from "lucide-react";
import type { Property } from "@/lib/types";
import { useStudioText } from "./use-studio-text";
import { PropertyVideo } from "./property-video";

/** Videos can no longer be uploaded. A listing that already has one can keep it or remove it. */
export function PropertyVideoField({ property, onChange, disabled = false }: {
  property: Pick<Property, "video_url">; disabled?: boolean; onChange: (url: null) => void;
}) {
  const text = useStudioText();
  if (!property.video_url) return null;
  return <div className="property-video-field">
    <div className="editor-section-title">{text("Property video")}</div>
    <p className="form-info">{text("Videos can no longer be uploaded. If you remove this video and save the listing, it can’t be added again.")}</p>
    <PropertyVideo url={property.video_url}/>
    <button data-button-variant="danger" className="button button-outline button-small" type="button" disabled={disabled}
      onClick={() => onChange(null)}><X size={15}/>{text("Remove video")}</button>
  </div>;
}
