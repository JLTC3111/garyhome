"use client";

import { useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import { ClipboardList, Clock, FileCheck, MousePointer, RefreshCw,
  RotateCcw, ScanSearch, ShieldCheck, Trash2, Workflow, Zap } from "lucide-react";
import { useSite } from "./site-context";
import { HoldToCleanup } from "./hold-to-confirm";

type Overview = {
  objects?:number; bytes?:number; inventoryCheckedAt?:string; checkedAt?:string; lastScanAt:string|null;
  candidates?:number; candidateBytes?:number; protected?:number; protectedCandidates?:number;
  readyToTrash?:number; trashed:number; activeUploads:number; broken?:number; checkedQueue?:number;
  retentionVerifiedAt?:string|null; retentionCounts?:{verified?:number}; holdCounts?:{recovery:number};
};

export type CleanupPolicy = "detached"|"referenced";
export type CleanupPolicies = {
  masterEnabled:boolean; schedule:string|null; scheduleActive:boolean; timeZone:string|null; nextRunAt:string|null;
} & Record<CleanupPolicy,{enabled:boolean;retentionHours:number}>;

type ManualAction = "refresh"|"scan"|"verify"|"cleanup";
const manualIcons = {refresh:RefreshCw,scan:ScanSearch,verify:FileCheck,cleanup:Trash2};

export function StorageManualButton({action,label,shortLabel,help,reasonId,busy,disabled,onClick}:{
  action:ManualAction; label:string; shortLabel:string; help:string; reasonId?:string; busy?:boolean; disabled:boolean; onClick:()=>void|Promise<void>;
}) {
  const Icon=manualIcons[action];
  const props={className:`media-action media-action--${action}`,disabled,title:help,"aria-describedby":reasonId,"aria-busy":busy||undefined};
  const labels=<><span className="storage-label-full">{label}</span><span className="storage-label-short">{shortLabel}</span></>;
  if(action==="cleanup")return <HoldToCleanup {...props} variant={null} aria-description={help} onHold={onClick}/>;
  return <button type="button" {...props} onClick={onClick}>
    <Icon aria-hidden="true"/>
    {labels}
  </button>;
}

export function StorageOverview({report,loading,formatTime,formatBytes}:{
  report:Overview|null; loading:boolean; formatTime:(time:string|null)=>string; formatBytes:(bytes:number)=>string;
}) {
  const {t,language}=useSite();
  const number=new Intl.NumberFormat(language==="vi"?"vi-VN":"en");
  const count=(value:number|undefined)=>value===undefined?"—":number.format(value);
  const timestamp=(time:string|null|undefined,empty="—")=>time?<time dateTime={time}>{formatTime(time)}</time>:empty;
  const inventoryTime=report?.inventoryCheckedAt;
  const scanTime=report?.lastScanAt;
  return <section className="storage-overview" aria-label={t("Storage overview","Tổng quan kho lưu trữ")} aria-busy={loading||undefined}>
    <p className="storage-overview-intro">{t("Manage media, recovery protection and automatic cleanup.","Quản lý tệp, bảo vệ khôi phục và dọn dẹp tự động.")}</p>
    <dl className="storage-overview-primary">
      <div><dt>{t("Total Files","Tất cả tệp")}</dt><dd>{count(report?.objects)}</dd></div>
      <div><dt>{t("Media storage","Dung lượng tệp")}</dt><dd>{report?.bytes===undefined?"—":formatBytes(report.bytes)}</dd></div>
      <div><dt>{t("Referenced Unused","Tệp chưa sử dụng")}</dt><dd data-tone="pending">{count(report?.retentionCounts?.verified)}</dd></div>
      <div><dt>{t("Recovery Hold","Giữ để khôi phục")}</dt><dd>{count(report?.holdCounts?.recovery)}</dd></div>
    </dl>
    <div className="storage-overview-section">
      <h3>{t("Current inventory","Kho hiện tại")}</h3>
      <dl className="storage-overview-statlines">
        <div><dt>{t("Verified for Trash","Đã xác minh để vào Thùng rác")}</dt><dd>{count(report?.readyToTrash)}</dd></div>
        <div><dt>{t("In File Trash","Trong Thùng rác tệp")}</dt><dd>{count(report?.trashed)}</dd></div>
        <div><dt>{t("Inventory updated","Cập nhật kho")}</dt><dd>{timestamp(inventoryTime)}</dd></div>
        {report?.retentionVerifiedAt!==undefined&&<div>
          <dt>{t("Last completed reference check","Lần kiểm tra tham chiếu hoàn tất gần nhất")}</dt>
          <dd>{timestamp(report.retentionVerifiedAt,t("None yet","Chưa có"))}</dd>
        </div>}
        {report&&!inventoryTime&&report.checkedAt&&<div>
          <dt>{t("Recorded inventory snapshot","Dữ liệu kho đã ghi")}</dt><dd>{timestamp(report.checkedAt)}</dd>
        </div>}
      </dl>
    </div>
    <div className="storage-overview-section">
      <h3>{t("Last scan results","Kết quả quét gần nhất")}</h3>
      <dl className="storage-overview-statlines">
        <div><dt>{t("Potential orphans from last scan","Tệp nghi không còn tham chiếu từ lần quét gần nhất")}</dt><dd>{count(scanTime?report?.candidates:undefined)}</dd></div>
        <div><dt>{t("Protected files","Tệp được bảo vệ")}</dt><dd>{count(scanTime?report?.protected:undefined)}</dd></div>
        <div><dt>{t("Size of potential orphans","Dung lượng tệp nghi không còn tham chiếu")}</dt>
          <dd>{scanTime&&report?.candidateBytes!==undefined?formatBytes(report.candidateBytes):"—"}</dd></div>
        <div><dt>{t("Last completed storage scan","Lần quét kho hoàn tất gần nhất")}</dt>
          <dd>{timestamp(scanTime,report?t("No scan recorded","Chưa ghi nhận lượt quét"):"—")}</dd></div>
      </dl>
      {report&&<details className="storage-media-summary">
        <summary>{t("Inventory details","Chi tiết kho")}</summary>
        {scanTime&&<p>{t("Scan totals include files awaiting review and files with protection or an active retention window.",
          "Số liệu quét gồm tệp đang chờ rà soát, được bảo vệ hoặc còn trong thời hạn lưu giữ.")}</p>}
        <dl className="storage-overview-statlines">
          <div><dt>{t("Active upload leases","Lượt tải lên đang được bảo vệ")}</dt><dd>{count(report.activeUploads)}</dd></div>
          {scanTime&&<>
            <div><dt>{t("Protected orphan candidates at scan","Tệp thừa tiềm năng được bảo vệ khi quét")}</dt><dd>{count(report.protectedCandidates)}</dd></div>
            <div><dt>{t("Queued files checked at scan","Tệp hàng đợi đã kiểm tra khi quét")}</dt><dd>{count(report.checkedQueue)}</dd></div>
            <div><dt>{t("Broken indexed links at scan","Liên kết tệp bị hỏng khi quét")}</dt><dd>{count(report.broken)}</dd></div>
          </>}
        </dl>
      </details>}
    </div>
  </section>;
}

export function StorageAutomaticCleanup({policies,loading,disabled,workerReady,workerIssue,onRetry,onChange}:{
  policies?:CleanupPolicies; loading:boolean; disabled:boolean; workerReady:boolean; workerIssue:string;
  onRetry?:()=>void; onChange:(policy:CleanupPolicy,enabled:boolean)=>void;
}) {
  const {t,language}=useSite();
  const id=useId(),next=policies?.nextRunAt;
  // The job runs at a fixed minute, every hour or every few hours ("7 */6 * * *").
  const cron=policies?.schedule?.match(/^([0-5]?\d) \*(?:\/([1-9]\d?))? \* \* \*$/);
  const hours=Number(cron?.[2]??1),step=hours*3_600_000;
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    if(!next)return;
    const now=Date.now(),first=Date.parse(next);
    const delay=first>now?first-now:step-(now-first)%step;
    const timer=setTimeout(()=>setNow(Date.now()),delay+50);
    return ()=>clearTimeout(timer);
  },[next,now,step]);
  const first=next?Date.parse(next):0;
  const nextRun=next?new Date(first+Math.max(0,Math.floor((now-first)/step)+1)*step):null;
  const date=new Intl.DateTimeFormat(language==="vi"?"vi-VN":"en",{dateStyle:"medium",timeStyle:"short"});
  const labels={detached:t("Detached media & File Trash","Tệp đã gỡ và Thùng rác"),
    referenced:t("Referenced Unused","Tệp chưa sử dụng")};
  const scheduler=policies?.scheduleActive;
  const minute=cron?.[1].padStart(2,"0"),zone=policies?.timeZone??"";
  const scheduleLabel=!minute?[policies?.schedule,policies?.timeZone].filter(Boolean).join(" · "):
    hours===1?t(`Hourly at :${minute} ${zone}`,`Hằng giờ vào phút ${minute} ${zone}`):
      t(`Every ${hours} hours at :${minute} ${zone}`,`Mỗi ${hours} giờ vào phút ${minute} ${zone}`);
  const unavailable=policies?
    !policies.masterEnabled?t("Permanent removal is paused by the Home retention policy.","Chính sách lưu giữ Home đang tạm dừng xóa vĩnh viễn."):
      !scheduler?t("The cleanup schedule is inactive.","Lịch dọn tệp chưa hoạt động."):!workerReady?workerIssue:"":
    loading?t("Loading policy settings…","Đang tải chính sách…"):
      t("Policy settings unavailable. Check the database update and refresh inventory.","Chưa có dữ liệu chính sách. Kiểm tra bản cập nhật cơ sở dữ liệu và làm mới kho.");
  const nextExecution=nextRun&&<time dateTime={nextRun.toISOString()}>{date.format(nextRun)}</time>;
  return <section className="storage-control-section storage-cleanup-schedule" aria-labelledby={id} aria-busy={loading||undefined}>
    <div className="storage-control-heading">
      <h3 id={id}><Clock size={17} aria-hidden="true"/>{t("Scheduled automatic cleanup","Dọn tệp tự động theo lịch")}</h3>
      {scheduler&&<p>{scheduleLabel} · {t("Next execution (local time)","Lượt chạy tiếp theo (giờ địa phương)")} {nextExecution??"—"}</p>}
      {!scheduler&&scheduleLabel&&<p>{scheduleLabel} · {t("Inactive","Không hoạt động")}</p>}
      {unavailable&&<p id={`${id}-availability`} role="status">{unavailable}</p>}
      {onRetry&&<button type="button" className="text-link" disabled={disabled} onClick={onRetry}>
        {t("Retry worker check","Kiểm tra lại tác vụ dọn tệp")}
      </button>}
    </div>
    {(["detached","referenced"] as const).map(key=>{
      const policy=policies?.[key],enabled=policy?.enabled===true;
      const running=enabled&&scheduler&&policies?.masterEnabled&&workerReady;
      const state=!policy?t("Policy status unavailable","Chưa rõ trạng thái chính sách"):
        running?t("Automatic cleanup enabled","Đã bật dọn tệp tự động"):
          enabled?t("Enabled · scheduled removal unavailable","Đã bật · chưa thể xóa theo lịch"):
            key==="referenced"?t("Verification only · Preview mode","Chỉ xác minh · Chế độ xem trước"):
              t("Automatic deletion paused","Đã tạm dừng xóa tự động");
      return <div className="storage-cleanup-policy" key={key}>
        <div>
          <strong>{labels[key]}</strong>
          <p>{key==="detached"?t(`${policy?.retentionHours??48}-hour recovery period`,`Thời hạn khôi phục ${policy?.retentionHours??48} giờ`):
            t(`${policy?.retentionHours??96}-hour retention period`,`Thời hạn lưu giữ ${policy?.retentionHours??96} giờ`)}</p>
          <p id={`${id}-${key}`} data-enabled={!!running}>{state}</p>
        </div>
        <button type="button" role="switch" className="storage-cleanup-switch"
          aria-label={t(`Automatic cleanup for ${labels[key]}`,`Tự động dọn ${labels[key]}`)} aria-checked={enabled}
          aria-describedby={`${id}-${key}${unavailable?` ${id}-availability`:""}`}
          disabled={disabled||!policy||(!enabled&&!!unavailable)} onClick={()=>onChange(key,!enabled)}>
          <span aria-hidden="true"/>
        </button>
      </div>;
    })}
    <div className="storage-cleanup-policy">
      <div><strong>{t("Recovery Hold","Giữ để khôi phục")}</strong>
        <p>{t("Excluded from automatic cleanup until released.","Được miễn dọn tự động cho đến khi bỏ giữ.")}</p></div>
      <ShieldCheck size={20} aria-hidden="true"/>
    </div>
  </section>;
}

function FlowStep({icon:Icon,title,children}:{icon:typeof Clock;title:string;children:ReactNode}) {
  return <div className="storage-cleanup-step"><Icon size={19} aria-hidden="true"/><strong>{title}</strong><p>{children}</p></div>;
}

// Adapted from Magic UI Animated Beam: lines between the rows, with a light that CSS moves along them.
function CleanupBeam({path,step}:{path:"join"|"down"|"split"|"right"|"branch";step:number}) {
  return <span className="storage-cleanup-beam" data-path={path} style={{"--beam-step":step} as CSSProperties} aria-hidden="true">
    <i/><i className="storage-cleanup-beam__light"/>
  </span>;
}

export function StorageCleanupFlow() {
  const {t}=useSite();
  return <details className="storage-control-section storage-cleanup-flow" open>
    <summary><Workflow size={18} aria-hidden="true"/>{t("How cleanup works","Quy trình dọn tệp")}</summary>
    <ol>
      <li className="storage-cleanup-branches">
        <FlowStep icon={MousePointer} title={t("Manual cleanup","Dọn tệp thủ công")}>{t("Owner dashboard","Bảng điều khiển Chủ sở hữu")}</FlowStep>
        <FlowStep icon={Clock} title={t("Scheduled cleanup","Dọn tệp theo lịch")}>Supabase Cron</FlowStep>
      </li>
      <li><CleanupBeam path="join" step={0}/>
        <FlowStep icon={Zap} title={t("Shared cleanup worker","Tác vụ dọn tệp dùng chung")}><code>media-orphan-cleanup</code></FlowStep>
      </li>
      <li><CleanupBeam path="down" step={1}/>
        <FlowStep icon={FileCheck} title={t("Reference and dependency checks","Xác minh tham chiếu và phụ thuộc")}>
          {t("Saved links, drafts, uploads, revisions and holds","Liên kết đã lưu, bản nháp, lượt tải lên, phiên bản và chế độ giữ")}</FlowStep>
      </li>
      <li><CleanupBeam path="split" step={2}/><div className="storage-cleanup-branches">
        <FlowStep icon={ShieldCheck} title={t("Protected","Được bảo vệ")}>{t("Recovery Hold keeps the file in Storage.","Chế độ giữ bảo vệ tệp trong kho.")}</FlowStep>
        <FlowStep icon={Clock} title={t("Verified unused","Đã xác minh chưa sử dụng")}>
          {t("48-hour File Trash or 96-hour unused-file retention.","48 giờ trong Thùng rác hoặc 96 giờ lưu giữ tệp chưa sử dụng.")}</FlowStep>
      </div></li>
      <li><CleanupBeam path="right" step={3}/><CleanupBeam path="branch" step={3.4}/><div className="storage-cleanup-branches">
        <FlowStep icon={RotateCcw} title={t("Restored","Đã khôi phục")}>{t("Restore from File Trash before removal.","Khôi phục từ Thùng rác trước khi xóa.")}</FlowStep>
        <FlowStep icon={Trash2} title={t("Permanent deletion","Xóa vĩnh viễn")}>
          {t("Final live check before deletion through the Storage API.","Kiểm tra dữ liệu hiện tại lần cuối trước khi xóa qua Storage API.")}</FlowStep>
      </div></li>
      <li><CleanupBeam path="right" step={4}/>
        <FlowStep icon={ClipboardList} title={t("Cleanup receipts","Biên nhận dọn tệp")}>
          {t("Completed removals in Cleanup History. Execution records in Cleanup Runs.","Tệp đã xóa trong Lịch sử dọn tệp. Nhật ký thực thi trong Các lượt dọn tệp.")}</FlowStep>
      </li>
    </ol>
  </details>;
}
