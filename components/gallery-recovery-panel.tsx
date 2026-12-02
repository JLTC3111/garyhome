"use client";

import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { ChevronDown, Copy, Database, Images, RotateCcw, Trash2 } from "lucide-react";
import type { GalleryCheckpoint } from "@/lib/listing-gallery-checkpoint";
import { MediaActionButton } from "./media-selection";
import { useSite } from "./site-context";

export function StorageMediaPanel({count, blocked, children, ...props}: ComponentPropsWithoutRef<"details"> & {
  count: number;
  blocked?: boolean;
  children: ReactNode;
}) {
  const {t, language} = useSite();
  const formatted = new Intl.NumberFormat(language).format(count);
  const countLabel = t(`${formatted} unsaved ${count === 1 ? "gallery" : "galleries"}`, `${formatted} bộ ảnh chưa lưu`);
  return <details className="admin-panel listing-deletion-queue storage-media" {...props}>
    <summary className="storage-media-heading" aria-disabled={blocked || undefined}
      onClick={blocked ? event => event.preventDefault() : undefined}>
      <Database size={19} aria-hidden="true"/>
      <span>{t("Storage & Media Management", "Quản lý kho lưu trữ và tệp")}</span>
      {count > 0 && <span className="storage-media-count" title={countLabel}><span aria-hidden="true">{formatted}</span><span className="sr-only">{countLabel}</span></span>}
      <ChevronDown size={17} aria-hidden="true"/>
    </summary>
    <div className="storage-media-body">{children}</div>
  </details>;
}

export function GalleryRecovery({entries, resumeDisabled, discardDisabled, onResume, onCopy, onDiscard}: {
  entries: GalleryCheckpoint[];
  resumeDisabled: boolean;
  discardDisabled: boolean;
  onResume: (entry: GalleryCheckpoint) => void;
  onCopy: (entry: GalleryCheckpoint) => void;
  onDiscard: (entry: GalleryCheckpoint) => void;
}) {
  const {t, language} = useSite();
  const heading = useId();
  const number = new Intl.NumberFormat(language);
  if (!entries.length) return null;
  return <section className="storage-media-list gallery-recovery" aria-labelledby={heading}>
    <h3 id={heading}><Images size={16} aria-hidden="true"/>{t("Unsaved photo galleries", "Bộ ảnh chưa lưu")}</h3>
    <ul className="gallery-recovery-list">
      {entries.map(entry => {
        const photos = entry.gallery.images.length;
        const titleId = `${heading}-${entry.key}`;
        return <li key={entry.key} aria-labelledby={titleId}>
          <h4 id={titleId}>{entry.title.trim() || t("New listing", "Tin đăng mới")}</h4>
          <p>{number.format(photos)} {t(photos === 1 ? "photo" : "photos", "ảnh")}
            {entry.pending.length > 0 && ` · ${number.format(entry.pending.length)} ${t("unconfirmed", "chưa xác nhận")}`}</p>
          <div className="storage-media-actions">
            <MediaActionButton icon={RotateCcw} tone="primary" disabled={resumeDisabled}
              onClick={() => onResume(entry)}>{t("Resume gallery", "Tiếp tục bộ ảnh")}</MediaActionButton>
            <MediaActionButton icon={Copy} onClick={() => onCopy(entry)}>{t("Copy recovery data", "Sao chép dữ liệu khôi phục")}</MediaActionButton>
            <MediaActionButton icon={Trash2} tone="destructive" disabled={discardDisabled}
              onClick={() => onDiscard(entry)}>{t("Discard local copy", "Bỏ bản trên thiết bị")}</MediaActionButton>
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
