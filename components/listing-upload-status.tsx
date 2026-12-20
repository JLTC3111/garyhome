"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { useMotionPreference } from "./use-motion-preference";
import { LISTING_UPLOAD_IDLE_MS, type ListingUploadProgress } from "@/lib/listing-file-upload";
import type { PropertyImageUploadProgress } from "@/lib/property-image-upload";
import Counter from "./react-bits/counter";
import { useSite } from "./site-context";
import { useStudioText } from "./use-studio-text";

function useUploadTiming(progress: ListingUploadProgress | undefined, activeSince?: number) {
  const [now, setNow] = useState(() => Date.now());
  const active = !!progress || activeSince!==undefined;
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, activeSince===undefined?1000:100);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [active,activeSince]);
  const elapsedMs = Math.max(0,now-(activeSince??progress?.startedAt??now));
  const elapsed = Math.floor(elapsedMs/1000);
  const idle = Math.max(0, now - (progress?.lastActivityAt ?? now));
  const remaining = Math.max(0, Math.ceil((LISTING_UPLOAD_IDLE_MS - idle) / 1000));
  return { elapsed, elapsedMs, idle, remaining };
}

export function ListingUploadStatus({ progress, filename, cancel }: { progress: ListingUploadProgress; filename: string; cancel: () => void }) {
  const text = useStudioText();
  const { elapsed, idle, remaining } = useUploadTiming(progress);
  return <div className="listing-upload-status">
    <div className="listing-upload-metrics" aria-live="off">
      <div><span>{text("Upload progress")}</span><Counter value={progress.percent} fontSize={32} fontWeight={600} suffix="%" intro={false}/></div>
      <div><span>{text("Elapsed time")}</span><Counter value={elapsed} fontSize={24} fontWeight={600} suffix={` ${text("seconds")}`} intro={false}/></div>
      <button className="button button-outline button-small" type="button" onClick={cancel}>{text("Cancel upload")}</button>
    </div>
    <progress max={100} value={progress.percent} aria-label={text("Upload progress for {filename}", { filename })}/>
    <p className="small muted">{text(progress.retrying ? "Connection interrupted. Resuming upload…" : "Uploads can continue beyond 120 seconds while making progress.")}</p>
    {idle >= 15000 && <p className="upload-idle-note" aria-live="off">{text("Waiting for progress. Retry becomes available in")} <Counter value={remaining} fontSize={18} fontWeight={600} intro={false}/> {text("seconds")}</p>}
  </div>;
}

export type ListingPhotoUploadProgress = PropertyImageUploadProgress | { phase: "done"; count: number } | { phase: "error"; percent?: number; failed?: number; total?: number };

export function ListingPhotoUploadStatus({ progress, filename, fileNumber, fileCount, startedAt, cancel }: {
  progress: ListingPhotoUploadProgress; filename: string; fileNumber?:number; fileCount?:number; startedAt:number; cancel: () => void;
}) {
  const text = useStudioText();
  const { t } = useSite();
  const { phase } = progress;
  const transfer = phase === "uploading" ? progress : undefined;
  const active = phase !== "done" && phase !== "error";
  const completed = phase === "done";
  const reduceMotion = useMotionPreference();
  const chipFill = useRef<HTMLDivElement>(null);
  const [visible,setVisible] = useState(true);
  const { elapsedMs, idle, remaining } = useUploadTiming(transfer,active?startedAt:undefined);

  // Call Chip’s timed fill is decorative. The percentage and progressbar
  // semantics report measured transfer progress.
  useLayoutEffect(()=>{
    const fill=chipFill.current;
    if(!fill)return;
    if(active){
      fill.style.transition="none";
      fill.style.clipPath="inset(0 100% 0 0)";
      fill.getBoundingClientRect();
      fill.style.transition="";
      fill.style.clipPath=reduceMotion?"inset(0 70% 0 0)":"inset(0 10% 0 0)";
    }else fill.style.clipPath="inset(0)";
  },[active,completed,reduceMotion]);
  useEffect(()=>{
    if(!completed){setVisible(true);return;}
    const timer=setTimeout(()=>setVisible(false),2100);
    return ()=>clearTimeout(timer);
  },[completed]);
  const percent = phase === "done" ? 100 : phase === "uploading" || phase === "error" ? progress.percent : undefined;
  const hasProgress = phase !== "done" && (phase !== "error" || percent !== undefined);
  const indeterminate = hasProgress && (percent === undefined || (phase === "uploading" && percent === 0));
  const label = {
    preparing: t(`Preparing upload for ${filename}…`, `Đang chuẩn bị tải ảnh ${filename}…`),
    optimizing: t(`Optimizing ${filename}…`, `Đang tối ưu ảnh ${filename}…`),
    uploading: text("Uploading {filename}", { filename }),
    verifying: t(`Storing and verifying ${filename}…`, `Đang lưu và xác minh ảnh ${filename}…`),
    done: phase === "done" ? t(progress.count === 1 ? "Photo uploaded" : `${progress.count} photos uploaded`, `Đã tải lên ${progress.count} ảnh`) : "",
    error: phase === "error" && progress.failed !== undefined ? t(`${progress.failed} of ${progress.total} photos need retry`, `${progress.failed}/${progress.total} ảnh cần tải lại`) : t(`Couldn’t upload ${filename}`, `Không thể tải ảnh ${filename} lên`),
  }[phase];

  // Both layers share the same wrapping and text. The clipped copy is decorative.
  const details = (decorative = false) => <>
    <div className="listing-photo-upload-row">
      <p role={decorative?undefined:"status"}>{label}</p>
      {active&&fileNumber&&fileCount&&fileCount>1&&<span className="small muted">{t(`Photo ${fileNumber} of ${fileCount}`,`Ảnh ${fileNumber}/${fileCount}`)}</span>}
      {phase !== "done" && percent !== undefined && <span className="listing-photo-upload-percent" aria-hidden="true">{percent}%</span>}
      {active && <span className="listing-photo-upload-time" aria-live={decorative?undefined:"off"} aria-label={decorative?undefined:text("Elapsed time")}>{(elapsedMs/1000).toFixed(1)} <span>{text("seconds")}</span></span>}
      {active && (decorative
        ? <span className="button button-outline button-small listing-photo-upload-cancel-placeholder">{text("Cancel upload")}</span>
        : <button className="button button-outline button-small" type="button" onClick={cancel}>{text("Cancel upload")}</button>)}
    </div>
    {transfer?.retrying && <p className="small muted" role={decorative?undefined:"status"}>{text("Connection interrupted. Resuming upload…")}</p>}
    {idle >= 15000 && <p className="upload-idle-note" aria-live={decorative?undefined:"off"}>{text("Waiting for progress. Retry becomes available in")} {remaining} {text("seconds")}</p>}
  </>;

  return <AnimatePresence initial={false}>{visible&&<m.div key="upload-status" className="listing-photo-upload-shell"
    initial={false} animate={{height:"auto",opacity:1,y:0}} exit={{height:0,opacity:0,y:-8}}
    transition={{duration:reduceMotion?0:.26,ease:[.23,1,.32,1]}}>
  <div className="listing-upload-status listing-photo-upload" data-phase={phase}>
    <div ref={chipFill} className="listing-photo-upload-chip-fill" aria-hidden="true">
      <div className="listing-photo-upload-fill-surface">
        <span className="listing-photo-upload-fill"/>
        <div className="listing-photo-upload-filled-content">{details(true)}</div>
      </div>
    </div>
    {details()}
    {hasProgress && <span className="sr-only" data-indeterminate={indeterminate||undefined} role="progressbar"
      aria-label={text("Upload progress for {filename}", { filename })} aria-valuenow={indeterminate?undefined:percent}/>}
  </div></m.div>}</AnimatePresence>;
}
