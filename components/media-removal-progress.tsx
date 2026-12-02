"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Clock3, FileCheck, Files, Pause, Play, RotateCw, X } from "lucide-react";
import type { Observation } from "@/lib/home-media-observation";
import { pendingTrashRequest, trashRunEta, trashRunIssueCode, trashRunTiming, trashRunTotals, type TrashOperationState, type TrashRun, type TrashRunClock } from "@/lib/home-media-trash";
import { useSite } from "./site-context";
import { MediaActionButton, MediaDeleteButton } from "./media-selection";

function duration(seconds:number) {
  const hours=Math.floor(seconds/3600);
  const minutes=Math.floor(seconds%3600/60);
  const remainder=String(seconds%60).padStart(2,"0");
  return hours>0?`${hours}:${String(minutes).padStart(2,"0")}:${remainder}`:`${String(minutes).padStart(2,"0")}:${remainder}`;
}

type MeterState = "loading"|"running"|"paused"|"completed"|"failed"|"disabled";

function MediaProgressMeter({state,label,processed,total,remaining,elapsedMs}: {
  state:MeterState;label:string;processed?:number;total?:number;remaining?:number;elapsedMs?:number;
}) {
  const {t,language}=useSite();
  const count=new Intl.NumberFormat(language==="vi"?"vi-VN":"en");
  const percent=total===undefined?undefined:total>0?
    Math.floor(100*Math.max(0,Math.min(total,processed??0))/total):state==="completed"?100:0;
  return <div className="storage-media-meter" data-progress-state={state}>
    <div className="storage-media-meter__summary">
      <span className="storage-media-meter__percent">{percent===undefined?"—":`${count.format(percent)}%`}</span>
      <span><Clock3 size={15} aria-hidden="true"/>{t("Elapsed","Đã chạy")} <b>{elapsedMs===undefined?"—":duration(Math.floor(elapsedMs/1000))}</b></span>
      <span><Files size={15} aria-hidden="true"/>{t("Remaining files","Tệp còn lại")} <b>{remaining===undefined?"—":count.format(remaining)}</b></span>
    </div>
    <div className="storage-removal-progress__track" role="progressbar" aria-label={label} aria-valuenow={percent}
      data-indeterminate={state==="loading"&&total===undefined} data-running={state==="running"}>
      <div className="storage-removal-progress__fill" style={percent===undefined?undefined:{width:`${percent}%`}}/>
    </div>
  </div>;
}

export function MediaVerificationProgress({observation,target,checking,loading,issue,statusUnavailable,reasonId,pausing,formatTime,onPause,onContinue}: {
  observation:Observation|null;target:number|null;checking:boolean;loading:boolean;issue:string;
  statusUnavailable:boolean;reasonId?:string;pausing:boolean;formatTime:(time:string|null)=>string;
  onPause:()=>void;onContinue:()=>void;
}) {
  const {t,language}=useSite();
  const id=useId();
  const count=new Intl.NumberFormat(language==="vi"?"vi-VN":"en");
  const result=observation&&observation.status!=="idle"&&(target===null||observation.cycle>=target)?observation:null;
  const state:MeterState|"idle"=checking?(pausing?"paused":!result?"loading":result.status==="complete"?"completed":"running"):
    issue?"failed":result?.status==="complete"?"completed":result||target!==null?"paused":loading?"loading":"idle";
  const stateText={
    idle:t("Ready to check file references","Sẵn sàng kiểm tra tham chiếu tệp"),
    loading:checking?t("Preparing reference check","Đang chuẩn bị kiểm tra tham chiếu"):t("Loading saved progress","Đang tải tiến độ đã lưu"),
    running:t("Checking file references","Đang kiểm tra tham chiếu tệp"),
    paused:pausing?t("Pausing after the current batch","Sẽ tạm dừng sau đợt hiện tại"):
      result?.status==="running"||result?.status==="busy"?t("Reference check ready to resume","Có thể tiếp tục kiểm tra tham chiếu"):
        t("Reference check paused","Đã tạm dừng kiểm tra tham chiếu"),
    completed:t("Reference check complete","Đã kiểm tra xong tham chiếu"),
    failed:t("Reference check needs attention","Cần xem lại lượt kiểm tra tham chiếu"),
  }[state];
  const actionLabel=checking?(pausing?t("Pausing…","Đang tạm dừng…"):t("Pause","Tạm dừng")):
    issue?(statusUnavailable?t("Retry loading progress","Tải lại tiến độ"):t("Retry from checkpoint","Thử lại từ tiến độ đã lưu")):
    state==="paused"?t("Resume reference check","Tiếp tục kiểm tra tham chiếu"):
    state==="completed"?t("Start new reference check","Kiểm tra tham chiếu mới"):
    t("Start reference check","Bắt đầu kiểm tra tham chiếu");
  const actionIcon=checking?Pause:issue?RotateCw:state==="paused"?Play:FileCheck;
  return <section className="storage-media-observation" data-progress-state={state} aria-labelledby={`${id}-title`}>
    <div className="storage-removal-progress__header">
      <div>
        <h3 id={`${id}-title`}>{t("File reference check","Kiểm tra tham chiếu tệp")}</h3>
        {observation&&<p className="storage-media-note">{t("Last completed reference check","Lần kiểm tra tham chiếu hoàn tất gần nhất")} <strong>{observation.lastSuccessfulAt?
          formatTime(observation.lastSuccessfulAt):t("None yet","Chưa có")}</strong></p>}
      </div>
      <MediaActionButton icon={actionIcon} tone={checking?"warning":"primary"} disabled={checking?pausing:loading||!!reasonId}
        aria-describedby={checking?undefined:reasonId} onClick={checking?onPause:onContinue}>
        {actionLabel}
      </MediaActionButton>
    </div>
    <p className="storage-media-operation-label" role="status">{stateText}{result&&t(
      ` · ${count.format(result.checked)} of ${count.format(result.total)} checked · ${count.format(result.recorded)} recorded as unused · ${count.format(result.reset)} retention timers cleared`,
      ` · Đã kiểm tra ${count.format(result.checked)}/${count.format(result.total)} · Ghi nhận ${count.format(result.recorded)} tệp chưa sử dụng · Đã xóa ${count.format(result.reset)} bộ đếm lưu giữ`)}</p>
    {state!=="idle"&&(checking||result||issue)&&<MediaProgressMeter state={state}
      label={t("File reference check progress","Tiến độ kiểm tra tham chiếu tệp")}
      processed={result?.checked} total={result?.total} remaining={result?Math.max(0,result.total-result.checked):undefined} elapsedMs={result?.elapsedMs??undefined}/>}
    {state==="paused"&&!checking&&<p className="storage-media-note">{t("Continue from the last saved batch.","Tiếp tục từ đợt đã lưu gần nhất.")}</p>}
    {issue&&<p className="storage-media-feedback" data-tone="error" role="alert">{issue}</p>}
  </section>;
}

export function MediaRemovalProgress({
  run,state,clock,preparing,visible,reconciling,refreshing,actionsBusy,detailsId,resumeReason,message,formatBytes,describeReason,onStop,onResume,onCancel,onCheckReceipt,onChooseFiles,
}: {
  run:TrashRun|null;state:TrashOperationState;clock:TrashRunClock|null;preparing:boolean;visible:boolean;
  reconciling:boolean;refreshing:boolean;actionsBusy:boolean;detailsId:string;resumeReason:string;message:string;
  formatBytes:(bytes:number)=>string;describeReason:(code?:string)=>string;onStop:()=>void;onResume:()=>void;onCancel:()=>void;onCheckReceipt:()=>void;onChooseFiles:()=>void;
}) {
  const {t,language}=useSite();
  const id=useId();
  const panel=useRef<HTMLElement|null>(null);
  const [now,setNow]=useState(0);
  useEffect(()=>{
    if(!clock||!visible)return;
    const update=()=>setNow(performance.now());
    update();const timer=setInterval(update,1000);
    return ()=>clearInterval(timer);
  },[clock,visible]);
  useEffect(()=>{
    if(visible&&(preparing||reconciling||state==="stopping"))panel.current?.focus();
  },[preparing,reconciling,state,visible]);

  if(state==="idle")return null;
  const currentRun=preparing?null:run;
  const totals=currentRun?trashRunTotals(currentRun):null;
  const total=currentRun?.entries.length??0;
  const remaining=totals?.pending??0;
  const processed=total-remaining-(totals?.cancelled??0);
  const current=pendingTrashRequest(currentRun);
  const resumable=(remaining>0||!!current)&&(state==="paused"||state==="failed");
  const timing=clock?trashRunTiming(clock,processed,now):currentRun?.timing;
  const eta=state==="cancelled"?null:trashRunEta(remaining,timing);
  const issueCode=currentRun?.issue&&currentRun.issue!=="stopped"?trashRunIssueCode(currentRun.issue):null;
  const waitingForLock=state==="running"&&(issueCode==="media_busy"||issueCode==="cleanup_worker_busy");
  const systemPause=!!issueCode&&(state==="paused"||state==="failed");
  const showIssue=systemPause||waitingForLock;
  const issueItemId=currentRun?.issueItemId;
  const affected=(showIssue&&issueItemId?currentRun?.entries.find(item=>item.id===issueItemId):undefined)??current;
  const filename=affected?.name.split("/").at(-1)||affected?.name;
  const count=new Intl.NumberFormat(language==="vi"?"vi-VN":"en");
  const headings={
    running:preparing?t("Preparing permanent deletion","Đang chuẩn bị xóa vĩnh viễn"):waitingForLock?
      t("Waiting to retry a locked file","Đang chờ thử lại tệp bị khóa"):t("Permanently deleting files","Đang xóa vĩnh viễn tệp"),
    stopping:t("Pausing after the current file","Sẽ tạm dừng sau tệp hiện tại"),
    paused:systemPause?t("Permanent deletion paused by the system","Hệ thống đã tạm dừng xóa vĩnh viễn"):t("Permanent deletion paused","Đã tạm dừng xóa vĩnh viễn"),
    completed:t("Permanent deletion run complete","Đã hoàn tất lượt xóa vĩnh viễn"),
    cancelled:t("Deletion of remaining files cancelled","Đã hủy xóa các tệp còn lại"),
    failed:t("Permanent deletion needs attention","Cần kiểm tra lượt xóa vĩnh viễn"),
  };
  const issue=waitingForLock?t("The system will retry after a short delay.","Hệ thống sẽ thử lại sau giây lát."):
    systemPause?describeReason(issueCode??undefined):"";
  const blocked=resumable?resumeReason:"";
  const details=reconciling?t("Checking the last deletion receipt…","Đang kiểm tra biên nhận xóa cuối…"):
    message||issue||(refreshing?t("Refreshing inventory and Cleanup History…","Đang làm mới kho và Lịch sử dọn tệp…"):
      blocked||(resumable?t("Hold to continue permanent deletion from the saved checkpoint, or cancel the remaining files.",
        "Nhấn giữ để tiếp tục xóa vĩnh viễn từ tiến độ đã lưu hoặc hủy xóa các tệp còn lại."):""));
  const cancelled=totals?.cancelled??0;
  const deferred=currentRun?.entries.filter(item=>item.reason==="media_lock_deferred").length??0;
  const meterState:MeterState=preparing||reconciling?"loading":state==="stopping"||waitingForLock?"paused":state==="cancelled"?"disabled":state;

  return <section ref={panel} tabIndex={-1} className="storage-removal-progress" data-state={state} aria-labelledby={`${id}-title`}>
    <header className="storage-removal-progress__header">
      <h3 id={`${id}-title`}>{headings[state]}</h3>
      {state==="running"&&clock&&remaining>0&&<MediaActionButton icon={Pause} tone="warning" onClick={onStop}>
        {t("Pause","Tạm dừng")}
      </MediaActionButton>}
      {resumable&&<div className="storage-media-actions">
        {current&&<MediaActionButton icon={RotateCw} disabled={actionsBusy} onClick={onCheckReceipt}>
          {t("Check last request","Kiểm tra yêu cầu cuối")}
        </MediaActionButton>}
        <MediaDeleteButton icon={state==="failed"?RotateCw:Play} variant="confirm" disabled={actionsBusy||!!blocked}
          aria-describedby={blocked?(blocked===details?detailsId:`${id}-blocked`):undefined} onHold={onResume}>
          {state==="failed"?t("Retry from checkpoint","Thử lại từ tiến độ đã lưu"):t("Resume permanent deletion","Tiếp tục xóa vĩnh viễn")}
        </MediaDeleteButton>
        <MediaActionButton icon={X} disabled={actionsBusy} onClick={onCancel}>
          {t("Cancel remaining","Hủy các tệp còn lại")}
        </MediaActionButton>
      </div>}
      {state==="completed"&&<MediaActionButton icon={Files} disabled={actionsBusy} onClick={onChooseFiles}>
        {t("Choose files for a new run","Chọn tệp cho lượt xóa mới")}
      </MediaActionButton>}
    </header>
    {(totals||preparing)&&<MediaProgressMeter state={meterState} label={t("Permanent deletion progress","Tiến độ xóa vĩnh viễn")}
      processed={totals?processed:undefined} total={totals?total:undefined} remaining={totals?remaining:undefined} elapsedMs={timing?.elapsedMs}/>}
    {filename&&!showIssue&&<p className="storage-removal-progress__current">
      <span>{clock?t("Current file","Tệp hiện tại"):t("Last request","Yêu cầu cuối")}</span><strong title={filename}>{filename}</strong>
    </p>}
    {totals&&<dl className="storage-removal-progress__metrics">
      <div><dt>{t("Processed","Đã xử lý")}</dt><dd>{count.format(processed)} / {count.format(total)}</dd></div>
      <div><dt>{t("Removed","Đã xóa")}</dt><dd>{count.format(totals.removed)}</dd></div>
      <div><dt>{t("Skipped","Bỏ qua")}</dt><dd>{count.format(totals.skipped)}
        {deferred>0&&<small>{t(`${count.format(deferred)} deferred by media locks`,`${count.format(deferred)} tệp hoãn do khóa`)}</small>}
      </dd></div>
      <div><dt>{t("Failed","Lỗi")}</dt><dd>{count.format(totals.failed)}</dd></div>
      <div><dt>{t("Reclaimed","Dung lượng thu hồi")}</dt><dd>{formatBytes(totals.reclaimedBytes)}
        {totals.unknownSizes>0&&<small>{t(`${totals.unknownSizes} sizes unknown`,`${totals.unknownSizes} tệp chưa rõ dung lượng`)}</small>}
      </dd></div>
      <div><dt>{resumable?t("ETA after resuming","Thời gian sau khi tiếp tục"):t("ETA","Còn khoảng")}</dt>
        <dd>{eta===null?(clock?t("Estimating…","Đang ước tính…"):"—"):duration(Math.ceil(eta/1000))}</dd></div>
    </dl>}
    {details&&<div className="storage-removal-progress__detail" id={detailsId} role="status">
      <p>{details}</p>
      {showIssue&&<dl className="storage-removal-progress__diagnostic">
        {filename&&<div><dt>{t("File","Tệp")}</dt><dd>{filename}</dd></div>}
        <div><dt>{t("Error code","Mã lỗi")}</dt><dd><code>{issueCode}</code></dd></div>
        <div><dt>{t("Retries","Số lần thử lại")}</dt><dd>{affected?.retryCount===undefined?
          t("Unrecorded","Chưa ghi nhận"):count.format(affected.retryCount)}</dd></div>
      </dl>}
    </div>}
    {blocked&&blocked!==details&&<p className="storage-removal-progress__detail" id={`${id}-blocked`}>{blocked}</p>}
    {state==="cancelled"&&!refreshing&&<p className="storage-removal-progress__detail" role="status">
      {t(`${count.format(cancelled)} files released for normal management.`,`Đã trả ${count.format(cancelled)} tệp về quản lý thông thường.`)}
    </p>}
    {!details&&state!=="cancelled"&&<span className="sr-only" role="status">{headings[state]}{totals&&
      t(`. ${processed} of ${total} files processed`,`. Đã xử lý ${processed}/${total} tệp`)}</span>}
    {!clock&&!reconciling&&!refreshing&&currentRun&&totals&&(totals.skipped>0||totals.failed>0)&&<details>
      <summary>{t("Skipped and failed files","Tệp bỏ qua và lỗi")}</summary>
      <ul className="storage-media-rows">{currentRun.entries.filter(item=>item.outcome==="skipped"||item.outcome==="failed").map(item=><li key={item.id}>
        <strong>{item.name.split("/").at(-1)}</strong><span>{describeReason(item.reason)}
          {item.reason==="media_lock_deferred"&&<small>
            <code>media_busy</code> · {t(`${count.format(item.retryCount??0)} retries`,`${count.format(item.retryCount??0)} lần thử lại`)}
          </small>}
        </span>
      </li>)}</ul>
    </details>}
  </section>;
}
