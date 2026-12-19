"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { StatusMark } from "./react-bits/status-mark";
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
  const chipFill = useRef<HTMLSpanElement>(null);
  const [visible,setVisible] = useState(true);
  const { elapsedMs, idle, remaining } = useUploadTiming(transfer,active?startedAt:undefined);

  // Call Chip's timed fill is decorative; the separate bar still reports
  // measured transfer progress and server-side verification status.
  useLayoutEffect(()=>{
    const fill=chipFill.current;
    if(!fill)return;
    if(active){
      fill.style.transition="none";
      fill.style.transform="scaleX(0)";
      fill.getBoundingClientRect();
      fill.style.transition="";
      fill.style.transform=reduceMotion?"scaleX(.3)":"scaleX(.9)";
    }else fill.style.transform="scaleX(1)";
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

  return <AnimatePresence initial={false}>{visible&&<m.div key="upload-status" className="listing-photo-upload-shell"
    initial={false} animate={{height:"auto",opacity:1,y:0}} exit={{height:0,opacity:0,y:-8}}
    transition={{duration:reduceMotion?0:.26,ease:[.23,1,.32,1]}}>
  <div className="listing-upload-status listing-photo-upload" data-phase={phase}>
    <span ref={chipFill} className="listing-photo-upload-chip-fill" aria-hidden="true"/>
    <div className="listing-photo-upload-row">
      <p role="status">{label}</p>
      {phase!=="done"&&phase!=="error"&&fileNumber&&fileCount&&fileCount>1&&<span className="small muted">{t(`Photo ${fileNumber} of ${fileCount}`,`Ảnh ${fileNumber}/${fileCount}`)}</span>}
      {phase !== "done" && percent !== undefined && <span className="listing-photo-upload-percent" aria-hidden="true">{percent}%</span>}
      {active && <span className="listing-photo-upload-time" aria-live="off" aria-label={text("Elapsed time")}>{(elapsedMs/1000).toFixed(1)} <span>{text("seconds")}</span></span>}
      {phase !== "done" && phase !== "error" && <button className="button button-outline button-small" type="button" onClick={cancel}>{text("Cancel upload")}</button>}
    </div>
    <div className="listing-photo-upload-bar" data-indeterminate={indeterminate||undefined} role={hasProgress ? "progressbar" : undefined} aria-hidden={hasProgress ? undefined : true}
      aria-label={hasProgress ? text("Upload progress for {filename}", { filename }) : undefined} aria-valuenow={hasProgress&&!indeterminate?percent:undefined}>
      <span className="listing-photo-upload-fill" style={{width:indeterminate?undefined:`${percent??0}%`}}/>
      <span className="listing-photo-upload-check" aria-hidden="true"><StatusMark
        status={completed?"done":phase==="error"?"failed":"running"}
        progress={indeterminate||percent===undefined?undefined:percent/100}/></span>
    </div>
    {transfer?.retrying && <p className="small muted" role="status">{text("Connection interrupted. Resuming upload…")}</p>}
    {idle >= 15000 && <p className="upload-idle-note" aria-live="off">{text("Waiting for progress. Retry becomes available in")} {remaining} {text("seconds")}</p>}
  </div></m.div>}</AnimatePresence>;
}
