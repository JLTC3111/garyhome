"use client";

import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { ChevronDown, Copy, Database, Images, RotateCcw, Trash2, type LucideIcon } from "lucide-react";
import type { GalleryCheckpoint } from "@/lib/listing-gallery-checkpoint";
import { MediaActionButton } from "./media-selection";
import { ContentImage } from "./content-image";
import { DeleteConfirmation } from "./delete-confirmation";
import { useSite } from "./site-context";

export function StorageMediaPanel({count, blocked, title, icon: Icon = Database, children, ...props}: Omit<ComponentPropsWithoutRef<"details">, "title"> & {
  count: number;
  blocked?: boolean;
  title?: string;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  const {t, language} = useSite();
  const formatted = new Intl.NumberFormat(language).format(count);
  const countLabel = t(`${formatted} unsaved ${count === 1 ? "listing" : "listings"}`, `${formatted} tin đăng chưa lưu`);
  return <details className="admin-panel listing-deletion-queue storage-media" {...props}>
    <summary className="storage-media-heading" aria-disabled={blocked || undefined}
      onClick={blocked ? event => event.preventDefault() : undefined}>
      <Icon size={19} aria-hidden="true"/>
      <span>{title ?? t("Storage & Media Management", "Quản lý kho lưu trữ và tệp")}</span>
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
  onDiscard: (entry: GalleryCheckpoint) => Promise<boolean>;
}) {
  const {t, language} = useSite();
  const heading = useId();
  const number = new Intl.NumberFormat(language);
  const date = new Intl.DateTimeFormat(language,{dateStyle:"medium",timeStyle:"short"});
  const [discard, setDiscard] = useState<GalleryCheckpoint|null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState("");
  const titleFor = (entry:GalleryCheckpoint) => {
    const title = language==="vi"?entry.draft?.title_vi:entry.draft?.title_en;
    return title?.trim() || entry.title.trim() || t("Untitled listing","Tin đăng chưa đặt tên");
  };
  const discardLabel = (entry:GalleryCheckpoint) => entry.baseVersion===null ?
    t("Discard unsaved listing","Bỏ tin đăng chưa lưu") : t("Discard unsaved changes","Bỏ thay đổi chưa lưu");
  const discardFailure = t("Couldn’t discard this checkpoint. Reconnect or refresh and try again.",
    "Không thể bỏ bản khôi phục này. Hãy kết nối lại hoặc làm mới rồi thử lại.");

  async function confirmDiscard() {
    if (!discard || discarding || discardDisabled) return;
    setDiscarding(true);setDiscardError("");
    try {
      if (await onDiscard(discard)) setDiscard(null);
      else setDiscardError(discardFailure);
    } catch { setDiscardError(discardFailure); }
    finally { setDiscarding(false); }
  }

  if (!entries.length) return null;
  return <section className="storage-media-list gallery-recovery" aria-labelledby={heading}>
    <h3 id={heading}><Images size={18} aria-hidden="true"/>{t("Unsaved listings","Tin đăng chưa lưu")}</h3>
    <ul className="gallery-recovery-list">
      {entries.map(entry => {
        const photos = entry.gallery.images.length;
        const saved = new Date(entry.savedAt);
        const titleId = `${heading}-${entry.key}`;
        return <li key={entry.key} aria-labelledby={titleId}>
          <div className="gallery-recovery-card">
            <div className="gallery-recovery-info">
              <h4 id={titleId}>{titleFor(entry)}</h4>
              <p>{entry.baseVersion===null?t("New unsaved listing","Tin đăng mới chưa lưu"):
                t("Unsaved changes to an existing listing","Thay đổi chưa lưu trên tin đăng hiện có")}</p>
              <p className="gallery-recovery-meta">
                {Number.isFinite(saved.getTime())&&<span>{t("Checkpoint saved","Đã lưu bản khôi phục")}{" "}
                  <time dateTime={saved.toISOString()}>{date.format(saved)}</time></span>}
                <span>{number.format(photos)} {t(photos===1?"photo":"photos","ảnh")}</span>
                {entry.pending.length>0&&<span>{number.format(entry.pending.length)} {t(
                  entry.pending.length===1?"unconfirmed upload":"unconfirmed uploads","tệp tải lên chưa xác nhận")}</span>}
              </p>
              {!entry.draft&&<p className="gallery-recovery-meta">{t("Gallery-only checkpoint","Bản khôi phục chỉ có bộ ảnh")}</p>}
            </div>
            {photos>0&&<div className="gallery-recovery-thumbs" aria-hidden="true">
              {entry.gallery.images.slice(0,3).map((src,index)=><ContentImage key={src+index} src={src} alt="" width={64} height={48}
                sizes="64px" loading="lazy"/>)}
            </div>}
          </div>
          <div className="storage-media-actions">
            <MediaActionButton icon={RotateCcw} tone="primary" disabled={resumeDisabled}
              onClick={() => onResume(entry)}>
              <span className="storage-label-full">{t("Continue editing","Tiếp tục chỉnh sửa")}</span>
              <span className="storage-label-short">{t("Continue","Tiếp tục")}</span>
            </MediaActionButton>
            <MediaActionButton icon={Copy} onClick={() => onCopy(entry)}>
              <span className="storage-label-full">{t("Copy recovery data","Sao chép dữ liệu khôi phục")}</span>
              <span className="storage-label-short">{t("Copy data","Sao chép")}</span>
            </MediaActionButton>
            <MediaActionButton icon={Trash2} data-button-variant="danger" data-recovery-discard="" disabled={discardDisabled}
              onClick={() => {setDiscardError("");setDiscard(entry);}}>
              <span className="storage-label-full">{discardLabel(entry)}</span>
              <span className="storage-label-short">{t("Discard","Bỏ")}</span>
            </MediaActionButton>
          </div>
        </li>;
      })}
    </ul>
    {discard&&<DeleteConfirmation title={discardLabel(discard)} target={titleFor(discard)}
      description={discard.baseVersion===null?t(
        "This discards the recovery copy and releases protection for its unsaved uploads.",
        "Thao tác này bỏ bản khôi phục và ngừng bảo vệ tệp tải lên chưa lưu."):
        t("This discards the unsaved changes. The saved listing and its published media stay in place.",
          "Thao tác này bỏ các thay đổi chưa lưu. Tin đăng đã lưu và tệp đã xuất bản vẫn được giữ nguyên.")}
      busy={discarding} error={discardError} onCancel={()=>setDiscard(null)} onConfirm={()=>void confirmDiscard()}
      confirmLabel={t("Discard","Bỏ")} busyLabel={t("Discarding…","Đang bỏ…")}/>}
  </section>;
}
