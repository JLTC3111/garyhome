"use client";

import {useEffect,useId,useRef,useState,type ReactNode} from "react";
import {Eye,FileImage,Film,X} from "lucide-react";
import {PROPERTY_IMAGE_ORIGIN} from "@/lib/property-photo-files";
import {MediaActionButton} from "./media-selection";
import {useSite} from "./site-context";

type ReviewFile = {
  bucket:string; path:string; filename?:string|null; mime?:string|null; bytes:number|null; listingCode?:string|null;
};

export function reviewFilename(file:Pick<ReviewFile,"filename"|"path">) {
  return file.filename?.trim()||file.path.split("/").at(-1)||"—";
}

function fileFormat(file:ReviewFile) {
  const mimeFormat=file.mime?.match(/^(?:image|video)\/([a-z0-9]+)(?:;|$)/i)?.[1];
  const extension=file.path.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  return (mimeFormat||extension||"").toUpperCase();
}

function previewURL(file:ReviewFile) {
  const parts=file.path.split("/");
  if(!["property-media","listing-videos"].includes(file.bucket)||
    parts.some(part=>!part||part==="."||part===".."||/[\\\u0000-\u001f\u007f]/.test(part)))return null;
  return PROPERTY_IMAGE_ORIGIN+"/storage/v1/object/public/"+file.bucket+"/"+parts.map(encodeURIComponent).join("/");
}

function MediaThumbnail({file,filename,available}: {file:ReviewFile;filename:string;available:boolean}) {
  const {t}=useSite();
  const url=available?previewURL(file):null;
  const isVideo=file.bucket==="listing-videos"||file.mime?.startsWith("video/");
  const [videoInView,setVideoInView]=useState(false);
  const [thumbnailFailed,setThumbnailFailed]=useState(false);
  const [previewOpen,setPreviewOpen]=useState(false);
  const [previewFailed,setPreviewFailed]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLDialogElement>(null);
  const title=useId();
  const label=t("Preview "+filename,"Xem trước "+filename);
  const placeholder=isVideo?<Film size={23} aria-hidden="true"/>:<FileImage size={23} aria-hidden="true"/>;

  useEffect(()=>{
    const button=trigger.current;
    if(!isVideo||!url||!button||typeof IntersectionObserver==="undefined")return;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      setVideoInView(true);observer.disconnect();
    });
    observer.observe(button);
    return ()=>observer.disconnect();
  },[isVideo,url]);

  if(!url)return <span className="storage-review-thumb" role="img" aria-label={t("Preview unavailable","Không có bản xem trước")}>{placeholder}</span>;
  return <>
    <button type="button" ref={trigger} className="storage-review-thumb" aria-label={label} aria-haspopup="dialog"
      onClick={()=>{setPreviewFailed(false);dialog.current?.showModal();setPreviewOpen(true);}}>
      {thumbnailFailed||isVideo&&!videoInView?placeholder:isVideo?
        <video src={url+"#t=0.1"} preload="metadata" playsInline muted aria-hidden="true" onError={()=>setThumbnailFailed(true)}/>:
        // eslint-disable-next-line @next/next/no-img-element -- Storage media uses its existing delivery URL.
        <img src={url} loading="lazy" decoding="async" width={112} height={84} alt="" onError={()=>setThumbnailFailed(true)}/>}
      <span className="storage-review-thumb__icon"><Eye size={14} aria-hidden="true"/></span>
    </button>
    <dialog ref={dialog} className="storage-preview-dialog" aria-labelledby={title}
      onClose={()=>{setPreviewOpen(false);trigger.current?.focus();}}>
      <header className="storage-preview-dialog__header">
        <h4 id={title}>{filename}</h4>
        <button type="button" aria-label={t("Close preview","Đóng bản xem trước")} onClick={()=>dialog.current?.close()}><X size={21} aria-hidden="true"/></button>
      </header>
      {previewOpen&&(previewFailed?
        <p role="status">{t("The preview couldn’t load.","Không tải được bản xem trước.")}</p>:
        isVideo?<video src={url} controls playsInline preload="metadata" aria-label={filename} onError={()=>setPreviewFailed(true)}/>:
        // eslint-disable-next-line @next/next/no-img-element -- Full preview intentionally uses the original Storage file.
        <img src={url} alt={filename} decoding="async" onError={()=>setPreviewFailed(true)}/>)}
    </dialog>
  </>;
}

export function MediaReviewFile({file,status,checked,disabledReason,onSelect,actions,details,note,inspect,id,version,etag}:{
  file:ReviewFile;status:{tone:"unchecked"|"verified"|"attention"|"active"|"released";label:string};
  checked:boolean;disabledReason:string;onSelect:(checked:boolean)=>void;
  actions?:ReactNode;details?:ReactNode;note?:ReactNode;inspect?:boolean;
  id?:string|null;version?:string|null;etag?:string|null;
}) {
  const {t,language}=useSite();
  const filename=reviewFilename(file);
  const format=fileFormat(file);
  const size=file.bytes===null?t("Size unknown","Chưa rõ dung lượng"):new Intl.NumberFormat(language==="vi"?"vi-VN":"en",{
    style:"unit",unit:file.bytes<1000?"byte":file.bytes<1_000_000?"kilobyte":"megabyte",maximumFractionDigits:2,
  }).format(file.bytes/(file.bytes<1000?1:file.bytes<1_000_000?1000:1_000_000));
  const disclosure=useRef<HTMLDetailsElement>(null),summary=useRef<HTMLElement>(null);
  const reasonId=useId();
  return <li className="storage-file-row storage-review-row" data-selected={checked} data-review-status={status.tone}>
    <label className="storage-review-pick">
      <input type="checkbox" aria-label={t("Select "+filename,"Chọn "+filename)} aria-describedby={disabledReason?reasonId:undefined}
        checked={checked} disabled={!!disabledReason} onChange={event=>onSelect(event.target.checked)}/>
      {disabledReason&&<span id={reasonId} className="sr-only">{disabledReason}</span>}
    </label>
    <MediaThumbnail key={JSON.stringify([file.path,id,version])} file={file} filename={filename} available={id!==null}/>
    <div className="storage-review-meta">
      <strong className="storage-file-name">{filename}</strong>
      <small className="storage-file-meta">{[size,format,file.listingCode].filter(Boolean).join(" · ")}</small>
      <span className="storage-review-status" data-tone={status.tone}>{status.label}</span>
      {note&&<small>{note}</small>}
    </div>
    {(inspect||actions)&&<div className="storage-media-actions storage-review-row__actions">
      {inspect&&<MediaActionButton icon={Eye} aria-label={t("Inspect "+filename,"Xem chi tiết "+filename)} onClick={()=>{
        if(disclosure.current)disclosure.current.open=true;
        summary.current?.focus();
      }}>{t("Inspect","Xem chi tiết")}</MediaActionButton>}
      {actions}
    </div>}
    <details className="storage-file-detail storage-review-details" ref={disclosure}>
      <summary ref={summary}>{t("File details","Chi tiết tệp")}</summary>
      <dl>
        <dt>{t("Storage bucket","Vùng lưu trữ")}</dt><dd>{file.bucket}</dd>
        <dt>{t("Full path","Đường dẫn đầy đủ")}</dt><dd>{file.path}</dd>
        <dt>{t("Object ID","ID đối tượng")}</dt><dd>{id??"—"}</dd>
        <dt>{t("Object version","Phiên bản đối tượng")}</dt><dd>{version??"—"}</dd>
        {etag&&<><dt>ETag</dt><dd>{etag}</dd></>}
      </dl>
      {details}
    </details>
  </li>;
}
