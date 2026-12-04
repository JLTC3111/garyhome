"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArchiveRestore, ChevronLeft, ChevronRight, Database, Eye, FileCheck2, FileClock, Files, FolderSearch,
  History, ListTree, LoaderCircle, LockKeyhole, LockKeyholeOpen, RefreshCw, Search, Shield, Trash2, type LucideIcon } from "lucide-react";
import { PROPERTY_IMAGE_ORIGIN } from "@/lib/property-photo-files";
import { observationCycle, observationFinished, verifyObservationCycle, type Observation, type ObservationStep } from "@/lib/home-media-observation";
import { cancelTrashRun, isTrashTarget, makeTrashRun, matchingTrashTargets, mediaRequestTimeoutMs, pendingTrashRequest, processTrashRun,
  readTrashRun, reconcilePausedTrashRun, restorePreviousTrashRun, sameTrashTarget, settlePausedTrashItem,
  trashRunIssueCode, trashRunTiming, trashRunTotals, trashRunUnfinished, type CleanupResult, type TrashOperationState, type TrashReceipt,
  type TrashRun, type TrashRunClock, type TrashTarget } from "@/lib/home-media-trash";
import type { ListingDeletion } from "@/lib/property-deletion-server";
import { useSite } from "./site-context";
import { StorageMediaPanel } from "./gallery-recovery-panel";
import { StorageOrphanReview } from "./storage-orphan-review";
import { MediaReviewFile } from "./media-review-file";
import { MediaActionButton, MediaDeleteButton, MediaSearchField, MediaSelectionControls, useMediaSelection } from "./media-selection";
import { HoldToRelease } from "./hold-to-confirm";
import { MediaRemovalProgress, MediaVerificationProgress } from "./media-removal-progress";
import { StorageAutomaticCleanup, StorageCleanupFlow, StorageManualButton, StorageOverview,
  type CleanupPolicies, type CleanupPolicy } from "./storage-media-controls";

export function listingDeletionRequest<T>(editorTask: ReturnType<typeof useSite>["editorTask"], payload: Record<string, unknown>) {
  return editorTask(async (db,signal)=>{
    const {data}=await db.auth.getSession();
    if (!data.session?.access_token) throw new Error("session_expired");
    const response=await fetch("/api/admin/property-deletions",{
      method:"POST",signal,headers:{"Content-Type":"application/json",Authorization:`Bearer ${data.session.access_token}`},
      body:JSON.stringify(payload),
    });
    const result=await response.json().catch(()=>null);
    if (!response.ok || !result) throw new Error(typeof result==="object" && result && "error" in result && typeof result.error==="string" ? result.error : "unavailable");
    return result as T;
  },50000);
}

export function listingDeletionMessage(error: unknown,t: ReturnType<typeof useSite>["t"]) {
  switch (error instanceof Error ? error.message : "") {
    case "media_busy": return t("A listing or upload is being updated. Try again shortly.","Tin đăng hoặc tệp đang được cập nhật. Vui lòng thử lại sau.");
    case "rename_pending": return t("Finish the pending photo rename before deleting this listing.","Hãy hoàn tất việc đổi tên ảnh đang chờ trước khi xóa tin đăng.");
    case "stale": case "conflict": case "manifest_changed":
      return t("This listing or its media changed. Refresh and review the current information before deleting.","Tin đăng hoặc tệp đã thay đổi. Làm mới và kiểm tra thông tin hiện tại trước khi xóa.");
    case "migration_required": return t("The listing cleanup database update is required.","Cần cập nhật cơ sở dữ liệu để dọn tệp của tin đăng.");
    case "forbidden": return t("An active Home Admin or Owner can permanently delete listings.","Cần quyền Quản trị viên hoặc Chủ sở hữu Gary Home đang hoạt động để xóa vĩnh viễn.");
    case "session_expired": return t("Sign in again to continue.","Đăng nhập lại để tiếp tục.");
    default: return t("The operation could not be confirmed. Refresh the listings and check media cleanup before trying again.","Chưa xác nhận được thao tác. Làm mới tin đăng và kiểm tra mục dọn tệp trước khi thử lại.");
  }
}

type MediaItem = {
  id:string; name:string; bucket:string; state:"trashed"|"deleting";
  expires_at:string|null; restore_mode:"listing"|"draft"|"rename"|"file"|"unavailable";
  bytes?:number|null; purge_block?:string|null; retry_after?:string|null;
};
type InventoryItem = {bucket:string; name:string; bytes:number|null; reason:string};
type RecoveryTarget = {bucket:string;name:string;objectId:string;version:string|null;heldAt:string;bytes:number|null};
type ReleasedTarget = RecoveryTarget & {releaseId:string;releasedAt:string};
type HoldCounts = {recovery:number;released:number};
type MediaFile = InventoryItem & {listing_code?:string|null; object_id?:string; object_version?:string|null; etag?:string|null;
  listing_title_en?:string|null; listing_title_vi?:string|null; saved_reference?:boolean;
  eligible_at?:string|null; legacy_expiry?:string|null; scheduled_eligible?:boolean; manual_target?:TrashTarget|null;
  status?:FileStatus; recovery_target?:RecoveryTarget|null; released_target?:ReleasedTarget|null};
type HoldChange = Pick<MediaFile,"bucket"|"name"> & Partial<MediaFile>;
type FileStatus = "verified"|"protected"|"awaiting"|"recovery"|"released"|"removing";
type FileFilter = "all"|FileStatus;
type FileCounts = Partial<Record<FileFilter,number>>;
type RemovedItem = {id:string; bucket:string; name:string; removed_at:string|null; source:string};
type MediaRun = {id:string; started_at:string; finished_at:string|null; attempted:number; removed:number; failed:number};
type MediaReport = {
  panelVersion?:number; objects:number; bytes:number; candidates?:number; candidateBytes?:number;
  protected?:number; protectedCandidates?:number; unreviewed?:number; checkedQueue?:number;
  readyToTrash?:number; readyBytes?:number; scheduledBytes?:number;
  broken?:number; activeUploads:number; abandoned:number; trashed:number; overdue:number;
  enabled:boolean; lastScanAt:string|null; checkedAt:string; newlyTrashed:number; automaticScheduled?:boolean;
  crossAppProtection?:boolean; inventoryCheckedAt?:string; nextExpiry?:string|null;
  earlyEligible?:number; retentionCounts?:FileCounts; retentionVerifiedAt?:string|null;holdCounts?:HoldCounts;
  cleanupPolicies?:CleanupPolicies;
};
type PageKind = "inventory_page"|"trash_page"|"removed_page"|"run_page"|"retention_page"|"recovery_hold_page";
type PageView = {kind:PageKind|null; offset:number; query:string; filter?:FileFilter};
type MediaPage = {items:(MediaFile|MediaItem|RemovedItem|MediaRun)[]; hasMore:boolean; available:boolean; automatic?:boolean; manualCount?:number;
  counts?:FileCounts;retentionCounts?:FileCounts;holdCounts?:HoldCounts};
type MediaAction = "overview"|"inventory_scan"|"trash"|"restore"|"run";
type PanelAction = MediaAction|PageKind|"purge"|"cancel_purge"|"check_receipt"|"recovery"|"cleanup_policy";
const mediaWrites=new Set<PanelAction>(["inventory_scan","trash","restore","run","purge","recovery","cleanup_policy"]);
const pageSize=30;
const trashId=(item:TrashTarget)=>item.id;
const unusedTarget=(item:unknown):item is TrashTarget=>isTrashTarget(item)&&item.source==="unused_listing";
const trashTarget=(item:unknown):item is TrashTarget=>isTrashTarget(item)&&item.source===undefined;
const isMediaFilePage=(page:PageKind|null)=>page==="inventory_page"||page==="retention_page";
const hasFileRows=(page:PageKind|null)=>isMediaFilePage(page)||page==="recovery_hold_page";
const recoveryId=(item:RecoveryTarget)=>JSON.stringify([item.objectId,item.version,item.heldAt]);
const releaseId=(item:ReleasedTarget)=>item.releaseId;
const isHoldFilter=(filter:FileFilter|undefined)=>filter==="recovery"||filter==="released";

function isRecoveryTarget(value:unknown):value is RecoveryTarget {
  if(!value||typeof value!=="object")return false;
  const row=value as RecoveryTarget;
  return (row.bucket==="property-media"||row.bucket==="listing-videos")&&typeof row.name==="string"&&
    typeof row.objectId==="string"&&typeof row.heldAt==="string"&&Number.isFinite(Date.parse(row.heldAt))&&
    (typeof row.version==="string"||row.version===null)&&(Number.isSafeInteger(row.bytes)||row.bytes===null);
}

function isReleasedTarget(value:unknown):value is ReleasedTarget {
  return isRecoveryTarget(value)&&typeof (value as ReleasedTarget).releaseId==="string"&&
    Number.isFinite(Date.parse((value as ReleasedTarget).releasedAt));
}

function fileStatus(row:MediaFile):FileStatus {
  if(row.status)return row.status;
  if(row.reason==="recovery_hold")return row.saved_reference?"protected":"recovery";
  if(row.reason==="removing")return "removing";
  if(unusedTarget(row.manual_target)||row.reason==="waiting"||row.reason==="eligible")return "verified";
  if(["awaiting_observation","listing","scope_retention","potential","unreviewed"].includes(row.reason))return "awaiting";
  return "protected";
}

function savedObservationCheckpoint(key:string) {
  try{
    const saved=JSON.parse(localStorage.getItem(key)??"null") as number|{cycle?:unknown;issue?:unknown}|null;
    const cycle=typeof saved==="number"?saved:saved?.cycle;
    const issue=typeof saved==="object"?saved?.issue:null;
    if(typeof cycle==="number"&&Number.isSafeInteger(cycle)&&cycle>0)return {cycle,issue:typeof issue==="string"?issue:null};
  }catch{/* The server still keeps the durable cursor. */}
  return null;
}

function observationIssueCode(issue:unknown) {
  if(issue instanceof Error){
    if(issue.name==="RequestTimeoutError")return "observation_timeout";
    if(["observation_failed","observation_setup","observation_timeout","observation_busy","session_expired","forbidden"].includes(issue.message))
      return issue.message;
  }
  return "observation_unavailable";
}

function MediaFilePreview({bucket,path,filename}:{bucket:string;path:string;filename:string}) {
  const {t}=useSite();
  const [open,setOpen]=useState(false),[failed,setFailed]=useState(false);
  const parts=path.split("/");
  if(!["property-media","listing-videos"].includes(bucket)||parts.some(part=>!part||part==="."||part===".."))return null;
  const url=`${PROPERTY_IMAGE_ORIGIN}/storage/v1/object/public/${bucket}/${parts.map(encodeURIComponent).join("/")}`;
  const label=t(`Preview ${filename}`,`Xem trước ${filename}`);
  return <details className="storage-file-detail" onToggle={event=>{setOpen(event.currentTarget.open);setFailed(false);}}>
    <summary aria-label={label}><Eye size={15} aria-hidden="true"/>{t("Preview file","Xem trước tệp")}</summary>
    {open&&(failed?<small role="status">{t("The preview couldn’t load.","Không tải được bản xem trước.")}</small>:
      bucket==="listing-videos"?<video src={url} controls playsInline preload="metadata" className="storage-file-preview"
        aria-label={label} onError={()=>setFailed(true)}/>:
        <img src={url} alt={filename} decoding="async" className="storage-file-preview" onError={()=>setFailed(true)}/>)}
  </details>;
}

function mediaRequest<T>(editorTask: ReturnType<typeof useSite>["editorTask"], payload:Record<string,unknown>, beforeSend?:()=>void) {
  return editorTask(async(db,signal)=>{
    const {data}=await db.auth.getSession();
    if(!data.session?.access_token)throw new Error("session_expired");
    signal.throwIfAborted();
    beforeSend?.();
    const response=await fetch("/api/admin/storage-media",{
      method:"POST",signal,headers:{"Content-Type":"application/json",Authorization:"Bearer "+data.session.access_token},
      body:JSON.stringify(payload),
    });
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result)throw new Error(typeof result==="object"&&result&&"error" in result&&typeof result.error==="string"?result.error:"unavailable");
    return result as T;
  },mediaRequestTimeoutMs);
}

function mediaMessage(issue:unknown,t:ReturnType<typeof useSite>["t"]) {
  const code=issue instanceof Error?(issue.name==="RequestTimeoutError"?"inventory_timeout":issue.message):"";
  switch(code){
    case "inventory_timeout": return t("The storage request timed out. Refresh inventory and the relevant list before retrying.","Yêu cầu kho lưu trữ đã quá hạn. Làm mới kho và danh sách liên quan trước khi thử lại.");
    case "observation_timeout": return t("The reference check timed out. Retry from the saved checkpoint.","Kiểm tra tham chiếu đã quá hạn. Hãy thử lại từ tiến độ đã lưu.");
    case "observation_setup": return t("The Home reference check requires the latest database migration.","Cần bản cập nhật cơ sở dữ liệu mới nhất để kiểm tra tham chiếu trên Home.");
    case "observation_unavailable": return t("Couldn’t load the reference check result. Retry to retrieve saved progress.","Không tải được kết quả kiểm tra tham chiếu. Hãy thử lại để lấy tiến độ đã lưu.");
    case "observation_busy": return t("Another media operation is in progress. Try the reference check again shortly.","Đang có thao tác khác trên tệp. Hãy thử kiểm tra tham chiếu lại sau giây lát.");
    case "observation_failed": return t("The reference check failed. Retry from the saved checkpoint.","Kiểm tra tham chiếu gặp lỗi. Hãy thử lại từ tiến độ đã lưu.");
    case "inventory_panel_upgrade": return t("Apply the Home media panel pagination migration to enable scans and separate file lists.","Áp dụng bản cập nhật phân trang kho Home để quét và mở các danh sách tệp riêng.");
    case "inventory_rpc_missing": return t("The Home inventory RPC is missing. Ask the operator to check the Home retention migrations.","Thiếu RPC kiểm kê Home. Nhờ người vận hành kiểm tra các bản cập nhật lưu giữ tệp Home.");
    case "scan_required": return t("Complete a storage scan before moving verified files to Trash.","Hoàn tất quét kho trước khi chuyển tệp đã xác minh vào Thùng rác.");
    case "scan_busy": return t("Another storage scan is in progress. Refresh the scan status shortly.","Một lượt quét kho đang chạy. Hãy làm mới trạng thái sau giây lát.");
    case "trash_candidate_changed": return t("The file was not moved. It may have changed or become protected. Scan again to check for eligible files.",
      "Chưa chuyển tệp. Tệp có thể đã thay đổi hoặc được bảo vệ. Hãy quét lại để tìm tệp đủ điều kiện.");
    case "restore_unavailable": return t("Restore is unavailable. Refresh File Trash to check the current file status.","Không thể khôi phục. Làm mới Thùng rác để kiểm tra trạng thái hiện tại.");
    case "restore_snapshot_missing": return t("The original listing details needed for restore are unavailable.","Thiếu dữ liệu của tin đăng gốc cần thiết để khôi phục.");
    case "restore_conflict": return t("The listing media changed. Review the current listing before restoring this file.","Tệp tin đăng đã thay đổi. Kiểm tra tin hiện tại trước khi khôi phục.");
    case "cleanup_disabled": return t("Permanent cleanup is paused.","Đang tạm dừng xóa vĩnh viễn.");
    case "cleanup_policy_setup": return t("Apply the automatic cleanup policy migration before changing these settings.","Áp dụng bản cập nhật chính sách dọn tự động trước khi đổi các thiết lập này.");
    case "cleanup_policy_unavailable": return t("The active cleanup schedule and permanent-removal policy are required to enable automatic deletion.","Cần lịch dọn đang hoạt động và chính sách cho phép xóa vĩnh viễn để bật xóa tự động.");
    case "cleanup_worker_busy": return t("Another cleanup run has the worker. Resume when it finishes.","Tác vụ đang chạy một lượt dọn khác. Hãy tiếp tục sau khi lượt đó hoàn tất.");
    case "cleanup_worker_missing": return t("The cleanup worker is missing. Ask the operator to deploy media-orphan-cleanup.","Thiếu tác vụ dọn tệp. Nhờ người vận hành triển khai media-orphan-cleanup.");
    case "cleanup_worker_unavailable": return t("The cleanup worker did not confirm its configuration. Ask the operator to check its deployment and credentials.","Tác vụ dọn tệp chưa xác nhận cấu hình. Nhờ người vận hành kiểm tra bản triển khai và thông tin xác thực.");
    case "cross_app_protection_required": return t("Apply the Home cross-application media protection migration before permanent removal.","Áp dụng bản cập nhật bảo vệ tệp giữa các ứng dụng trước khi xóa vĩnh viễn.");
    case "cross_app_protection_unconfirmed": return t("Couldn’t verify Jobs and Visa media protection. Refresh inventory before retrying.","Chưa xác minh được bảo vệ tệp Jobs và Visa. Làm mới kho trước khi thử lại.");
    case "trash_bulk_setup": return t("Apply the File Trash read migration to load eligible selections.","Áp dụng bản cập nhật đọc Thùng rác để tải tệp đủ điều kiện.");
    case "trash_checkpoint_invalid": return t("The saved cleanup checkpoint is unreadable. Check Cleanup History before starting another run.","Không đọc được tiến độ đã lưu. Kiểm tra Lịch sử dọn tệp trước khi chạy lại.");
    case "trash_checkpoint_storage": return t("The browser couldn’t save the cleanup checkpoint. Allow local storage to continue.","Trình duyệt chưa lưu được tiến độ. Hãy bật kho cục bộ để tiếp tục.");
    case "trash_run_active": return t("Another tab is running a storage operation. Try again when it finishes.","Thẻ khác đang thực hiện thao tác trên kho. Hãy thử lại sau khi hoàn tất.");
    case "trash_run_interrupted": return t("This run was interrupted. The last request will be checked before continuing or cancelling.","Lượt xóa bị gián đoạn. Yêu cầu cuối sẽ được kiểm tra trước khi tiếp tục hoặc hủy.");
    case "removal_unconfirmed": return t("The last request’s outcome is unknown. Resume or cancel to check its receipt again.","Chưa xác nhận kết quả yêu cầu cuối. Tiếp tục hoặc hủy để kiểm tra lại biên nhận.");
    case "purge_timeout": return t("The deletion request timed out. Resume or cancel to check its receipt before continuing.","Yêu cầu xóa đã quá hạn. Tiếp tục hoặc hủy để kiểm tra biên nhận trước khi làm tiếp.");
    case "removal_in_progress": return t("The worker is still resolving the last file. Try again after it finishes.","Tác vụ vẫn đang xử lý tệp cuối. Hãy thử lại sau khi hoàn tất.");
    case "removal_verification_wait": return t("The last request may still reach the worker. Try again in up to a minute.","Yêu cầu cuối vẫn có thể tới tác vụ. Hãy thử lại trong vòng một phút.");
    case "selection_changed": return t("The file or its retention record changed after selection.","Tệp hoặc hồ sơ lưu giữ đã thay đổi sau khi chọn.");
    case "restored": return t("The file was restored while the batch was paused.","Tệp đã được khôi phục khi lượt xóa tạm dừng.");
    case "already_removed": return t("The file was removed by another cleanup.","Tệp đã được xóa bởi một lượt dọn khác.");
    case "no_longer_eligible": return t("The file is out of File Trash or otherwise ineligible.","Tệp đã rời Thùng rác hoặc không còn đủ điều kiện.");
    case "protected": return t("The live dependency or identity check kept this file.","Kiểm tra tham chiếu hoặc định danh hiện tại đã giữ lại tệp này.");
    case "storage_failure": return t("Storage didn’t confirm removal. Check Cleanup History.","Kho chưa xác nhận đã xóa. Hãy kiểm tra Lịch sử dọn tệp.");
    case "identity_changed": return t("The Storage object changed or is missing.","Đối tượng trong kho đã thay đổi hoặc không còn.");
    case "expired": return t("The restore window ended. This file goes through expired cleanup.","Đã hết hạn khôi phục. Tệp này được xử lý qua dọn tệp hết hạn.");
    case "owner_hold": return t("An Owner hold protects this file.","Chủ sở hữu đang bảo vệ tệp này.");
    case "recovery_hold": return t("Protected for recovery.","Được giữ để khôi phục.");
    case "recovery_protected": return t("A live reference, upload, edit, or cleanup record prevented deletion. Review the hold and try again if the file is no longer needed.","Tham chiếu, lượt tải lên, phiên chỉnh sửa hoặc hồ sơ dọn tệp đang bảo vệ tệp này. Hãy kiểm tra lại trước khi thử xóa.");
    case "recovery_setup": return t("Apply the Home retention update to use these controls.","Áp dụng bản cập nhật lưu giữ Home để dùng các thao tác này.");
    case "recovery_worker_setup": return t("Update the cleanup worker to delete files on recovery hold.","Cập nhật tác vụ dọn tệp để xóa tệp đang giữ để khôi phục.");
    case "manifest_changed": return t("The selected Storage object or hold changed. Refresh the list before trying again.","Tệp trong kho hoặc trạng thái giữ đã thay đổi. Hãy làm mới danh sách trước khi thử lại.");
    case "file_trash_test": return t("Protected File Trash test file.","Tệp thử trong Thùng rác được bảo vệ.");
    case "editing_session": return t("A recoverable edit protects this file.","Tệp này còn trong phiên chỉnh sửa có thể khôi phục.");
    case "retention_setup": return t("Apply the Home media retention migration to open Total Files.","Áp dụng bản cập nhật lưu giữ tệp Home để mở mục Tất cả tệp.");
    case "retention_cleanup_setup": return t("Apply the unused-media removal migration to enable these controls.","Áp dụng bản cập nhật xóa tệp không sử dụng để bật các thao tác này.");
    case "inventory_controls_setup": return t("Apply the Home media inventory migration to verify and remove files here.","Áp dụng bản cập nhật kiểm kê tệp Home để xác minh và xóa tệp tại đây.");
    case "retention_worker_setup": return t("Update the cleanup worker to enable unused-media removal.","Cập nhật tác vụ dọn tệp để bật chức năng xóa tệp không sử dụng.");
    case "active_upload": return t("An upload lease still protects this file.","Quyền tải lên vẫn đang bảo vệ tệp này.");
    case "retry_wait": return t("The worker is waiting for its next retry window.","Tác vụ đang chờ đến thời điểm thử lại.");
    case "attempt_limit": return t("The cleanup retry limit was reached.","Đã đạt giới hạn thử lại khi dọn tệp.");
    case "missing_expiry": return t("The restore deadline is unavailable.","Không có hạn khôi phục.");
    case "media_busy": return t("A listing edit or cleanup holds a media lock. Try again after it finishes.","Một thao tác chỉnh tin hoặc dọn tệp đang giữ khóa. Hãy thử lại sau khi hoàn tất.");
    case "media_lock_deferred": return t("The file is still locked. Resume to retry it after the lock clears.","Tệp vẫn đang bị khóa. Hãy tiếp tục để thử lại sau khi khóa được gỡ.");
    case "session_expired": return t("Sign in again to verify the Owner session.","Đăng nhập lại để xác minh phiên Chủ sở hữu.");
    case "cleanup_unconfirmed": case "purge_unavailable": case "purge_unconfirmed": return t("Permanent removal could not be confirmed. Check File Trash and Cleanup History before retrying.","Chưa xác nhận xóa vĩnh viễn. Kiểm tra Thùng rác và Lịch sử dọn tệp trước khi thử lại.");
    case "backend_config": return t("Check the staff deployment’s Home Supabase URL and publishable key.","Kiểm tra URL Supabase và khóa công khai của Home trong bản triển khai nhân viên.");
    case "owner_check_unavailable": return t("Couldn’t verify Owner access. Sign in again or ask the operator to check the staff membership service.","Chưa xác minh được quyền Chủ sở hữu. Đăng nhập lại hoặc nhờ người vận hành kiểm tra dịch vụ phân quyền.");
    case "forbidden": return t("This panel requires the active Gary Home Owner.","Mục này yêu cầu tài khoản Chủ sở hữu Gary Home đang hoạt động.");
    case "inventory_unavailable": case "unavailable": return t("The Home inventory did not respond. Refresh the panel or ask the operator to check the Owner RPC.","Kho Home không phản hồi. Làm mới hoặc nhờ người vận hành kiểm tra RPC của Chủ sở hữu.");
    default:return listingDeletionMessage(issue,t);
  }
}

export function StorageMediaManagement({latest,onListingRestored,visible,recovery,unsavedCount=0}: {
  latest:ListingDeletion|null;onListingRestored:()=>void;visible:boolean;recovery?:ReactNode;unsavedCount?:number;
}) {
  const {editorTask,language,t,notice,user}=useSite();
  const [report,setReport]=useState<MediaReport|null>(null),[open,setOpen]=useState(false);
  const [overviewLoading,setOverviewLoading]=useState(false),[overviewError,setOverviewError]=useState("");
  const overviewRead=useRef(0);
  const [reviewOpen,setReviewOpen]=useState(false);
  const [reviewWorking,setReviewWorking]=useState(false);
  const [selected,setSelected]=useState<PageKind|null>(null),[page,setPage]=useState<MediaPage|null>(null),[offset,setOffset]=useState(0);
  const [pageLoading,setPageLoading]=useState(false);
  const pageView=useRef<PageView>({kind:null,offset:0,query:""}),pageRead=useRef(0);
  const [busy,setBusy]=useState<PanelAction|null>(null),[error,setError]=useState(""),[resultText,setResultText]=useState("");
  const [removalError,setRemovalError]=useState("");
  const [restoredHref,setRestoredHref]=useState("");
  const [worker,setWorker]=useState<{status:"checking"|"ready"|"unavailable";cronConfigured?:boolean;manualUnused?:boolean;manualRecovery?:boolean;issue?:unknown}|null>(null);
  const [workerAttempt,setWorkerAttempt]=useState(0);
  const ownerKey=`gary-home:media:${user?.id??""}`;
  const trashSelection=useMediaSelection(`${ownerKey}:trash-selection`,trashId,trashTarget);
  const unusedSelection=useMediaSelection(`${ownerKey}:unused-selection`,trashId,unusedTarget);
  const recoverySelection=useMediaSelection(`${ownerKey}:recovery-selection`,recoveryId,isRecoveryTarget);
  const releasedSelection=useMediaSelection(`${ownerKey}:released-selection`,releaseId,isReleasedTarget);
  const selectionFor=(source:TrashTarget["source"])=>source?unusedSelection:trashSelection;
  const checkpointKey=`${ownerKey}:trash-run`;
  const observationKey=`${ownerKey}:observation-cycle`;
  const [trashRun,setTrashRun]=useState<TrashRun|null>(null),[checkpointReady,setCheckpointReady]=useState(false);
  const [selectionRun,setSelectionRun]=useState<TrashRun|null>(null);
  const [checkpointIssue,setCheckpointIssue]=useState("");
  const [runClock,setRunClock]=useState<TrashRunClock|null>(null),[stopping,setStopping]=useState(false);
  const [trashFilter,setTrashFilter]=useState("");
  const [fileFilter,setFileFilter]=useState<FileFilter>("all");
  const [recoveryProgress,setRecoveryProgress]=useState<{done:number;total:number}|null>(null);
  const [retentionInput,setRetentionInput]=useState(""),[retentionQuery,setRetentionQuery]=useState("");
  const [pageError,setPageError]=useState("");
  const [observation,setObservation]=useState<Observation|null>(null),[observationError,setObservationError]=useState("");
  const [observationStatusError,setObservationStatusError]=useState("");
  const [observationLoading,setObservationLoading]=useState(true);
  const [observationTarget,setObservationTarget]=useState<number|null>(null),[observationPausing,setObservationPausing]=useState(false);
  const [checkingUnused,setCheckingUnused]=useState(false);
  const observationRead=useRef(0),observationPause=useRef<AbortController|null>(null);
  const [historyPreview,setHistoryPreview]=useState<MediaPage|null>(null);
  const active=useRef(false),stopRequested=useRef(false),purgePause=useRef<AbortController|null>(null);
  const [now,setNow]=useState(Date.now),[seen,setSeen]=useState(latest);
  const flight=useRef(false),id=useId();
  const locale=language==="vi"?"vi-VN":"en";
  const number=new Intl.NumberFormat(locale);
  const date=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"});
  const bytes=new Intl.NumberFormat(locale,{style:"unit",unit:"megabyte",maximumFractionDigits:2});
  const formatTime=(value:string|null)=>value&&Number.isFinite(Date.parse(value))?date.format(new Date(value)):"—";
  const formatBytes=(value:number)=>bytes.format(value/1_000_000);
  const upgraded=report?.panelVersion===2;
  const requestMedia=useCallback(<T,>(payload:Record<string,unknown>,beforeSend?:()=>void)=>mediaRequest<T>(editorTask,payload,beforeSend),[editorTask]);
  const observationRequest=useCallback(async(step?:ObservationStep|{cycle:number;paused:boolean})=>{
    const result=await requestMedia<Observation>(!step?{action:"observation_status"}:"paused" in step?
      {action:step.paused?"pause_observation":"resume_observation",cycle:step.cycle}:{action:"verify_unused",...step});
    if(!Number.isSafeInteger(result.cycle)||result.cycle<0)throw new Error("observation_setup");
    if(!["idle","running","paused","complete","failed","busy"].includes(result.status)||![result.checked,result.total,result.recorded,result.reset].every(Number.isSafeInteger))
      throw new Error("observation_unavailable");
    return result;
  },[requestMedia]);
  const readObservation=useCallback(async()=>{
    if(observationPause.current)return;
    const read=++observationRead.current;
    const current=()=>active.current&&read===observationRead.current;
    setObservationLoading(true);setObservationStatusError("");
    try {
      const result=await observationRequest();
      if(current()){
        const saved=savedObservationCheckpoint(observationKey);
        const pending=saved&&!observationFinished(saved.cycle,result)&&saved.cycle===observationCycle(result)?saved:null;
        if(saved&&!pending){
          try{localStorage.removeItem(observationKey);}catch{/* The completed cycle is already recorded on the server. */}
        }
        setObservationTarget(pending?.cycle??null);
        setObservation(result);setObservationError(pending?.issue??"");
      }
    }catch(issue){if(current())setObservationStatusError(observationIssueCode(issue));}
    finally{if(current())setObservationLoading(false);}
  },[observationKey,observationRequest]);

  useEffect(()=>{
    active.current=true;
    const hydrate=()=>{
      try{setTrashRun(readTrashRun(localStorage.getItem(checkpointKey)));setCheckpointIssue("");}
      catch(issue){setCheckpointIssue(issue instanceof Error&&issue.message==="trash_checkpoint_invalid"?issue.message:"trash_checkpoint_storage");}
      setRemovalError("");
      setCheckpointReady(true);
    };
    const changed=(event:StorageEvent)=>{if((event.key===checkpointKey||event.key===null)&&!flight.current)hydrate();};
    hydrate();window.addEventListener("storage",changed);
    return ()=>{active.current=false;stopRequested.current=true;observationPause.current?.abort();purgePause.current?.abort();window.removeEventListener("storage",changed);};
  },[checkpointKey]);

  useEffect(()=>{
    if(!open)return;
    let current=true;
    void requestMedia<{status:string;cronConfigured:boolean;manualUnused?:boolean;manualRecovery?:boolean}>({action:"worker_status"}).then(health=>{
      if(health.status!=="ok")throw new Error("cleanup_worker_unavailable");
      if(current)setWorker({status:"ready",cronConfigured:health.cronConfigured,manualUnused:health.manualUnused,manualRecovery:health.manualRecovery});
    }).catch(issue=>{if(current)setWorker({status:"unavailable",issue});});
    return ()=>{current=false;};
  },[open,requestMedia,workerAttempt]);

  useEffect(()=>{
    if(visible&&open)void readObservation();
  },[visible,open,readObservation]);

  useEffect(()=>{
    if(!visible||!open||!page?.items.length||(selected!=="trash_page"&&!isMediaFilePage(selected)))return;
    const expire=page.items.map(row=>Date.parse(("eligible_at" in row?row.eligible_at??row.legacy_expiry:
      "expires_at" in row?row.expires_at:null)||"")).filter(time=>time>Date.now());
    if(!expire.length)return;
    const timer=setTimeout(()=>setNow(Date.now()),Math.min(60_000,Math.max(1,Math.min(...expire)-Date.now()+1)));
    return ()=>clearTimeout(timer);
  },[visible,open,selected,page,now]);

  async function overview() {
    try {return await mediaRequest<MediaReport>(editorTask,{action:"overview"});}
    catch(issue){
      if(!(issue instanceof Error)||issue.message!=="inventory_panel_upgrade")throw issue;
      return mediaRequest<MediaReport>(editorTask,{action:"status"});
    }
  }
  function reportResult(fresh:MediaReport) {
    setReport(fresh);setSeen(latest);setNow(Date.now());
  }
  async function refreshOverview() {
    if(!active.current)return;
    const read=++overviewRead.current;
    const current=()=>active.current&&read===overviewRead.current;
    setOverviewLoading(true);setOverviewError("");
    try{
      const fresh=await overview();
      if(current())reportResult(fresh);
    }catch(issue){
      if(current())setOverviewError(mediaMessage(issue,t));
    }finally{
      if(current())setOverviewLoading(false);
    }
  }
  async function work(action:PanelAction,operation:()=>Promise<void>) {
    if(flight.current||mediaWrites.has(action)&&(observationPause.current||reviewWorking))return;
    flight.current=true;setBusy(action);setError("");
    const removal=action==="purge"||action==="cancel_purge"||action==="check_receipt";
    if(removal)setRemovalError("");
    try{
      if(active.current)await operation();
    }
    catch(issue){(removal?setRemovalError:setError)(mediaMessage(issue,t));}
    finally{
      if(action==="purge"){setRunClock(null);setStopping(false);setSelectionRun(null);}
      flight.current=false;setBusy(null);
    }
  }
  async function pageRequest(kind:PageKind,next:number,query=retentionQuery,filter?:FileFilter) {
    const result=await requestMedia<MediaPage>({action:kind,offset:next,...(hasFileRows(kind)?{query}:{}),
      ...(filter&&filter!=="all"?{filter}:{})});
    if(!Array.isArray(result.items)||typeof result.available!=="boolean"||typeof result.hasMore!=="boolean")
      throw new Error("inventory_unavailable");
    return result;
  }
  async function loadPage(kind:PageKind,next=0,query=retentionQuery,filter=kind===selected?fileFilter:kind==="recovery_hold_page"?"recovery":"all") {
    if(flight.current)return;
    setFileFilter(filter);
    if(kind!==selected||offset!==next||(hasFileRows(kind)&&(query!==retentionQuery||filter!==fileFilter)))
      setPage(kind==="removed_page"&&next===0?historyPreview:null);
    if(hasFileRows(kind))setRetentionQuery(query);
    setReviewOpen(false);setSelected(kind);setOffset(next);setPageError("");
    const serverFilter=kind==="recovery_hold_page"||page?.counts||pageView.current.filter!==undefined;
    const view={kind,offset:next,query,filter:serverFilter?filter:undefined};
    pageView.current=view;
    await refreshPage(view);
  }
  function openReview() {
    if(reviewOpen)return;
    pageView.current={kind:null,offset:0,query:retentionQuery};pageRead.current++;
    setPageLoading(false);setSelected(null);setReviewOpen(true);
  }
  function applyPage(kind:PageKind,fresh:MediaPage) {
    setPage(fresh);setPageError("");setNow(Date.now());
    if(!fresh.available)return;
    if(hasFileRows(kind)&&(fresh.manualCount!==undefined||fresh.holdCounts)){
      const visibleFiles=new Map((fresh.items as MediaFile[]).map(row=>[row.bucket+"/"+row.name,row]));
      if(fresh.manualCount!==undefined)unusedSelection.reconcile(saved=>{
        const row=visibleFiles.get(saved.bucket+"/"+saved.name);
        if(!row)return saved;
        const live=row.manual_target;
        if(!unusedTarget(live))return row.reason==="waiting"||row.reason==="eligible"?saved:null;
        if(!sameTrashTarget(saved,live))return null;
        return live.bytes===saved.bytes?saved:live;
      });
      recoverySelection.reconcile(saved=>{
        const row=visibleFiles.get(saved.bucket+"/"+saved.name);
        if(!row)return saved;
        const live=row.recovery_target;
        if(!isRecoveryTarget(live)||live.objectId!==saved.objectId||live.version!==saved.version||live.heldAt!==saved.heldAt)return null;
        return live.bytes===saved.bytes?saved:live;
      });
      if(fresh.manualCount===undefined)releasedSelection.reconcile(saved=>{
        const row=visibleFiles.get(saved.bucket+"/"+saved.name);
        if(!row)return saved;
        const live=row.released_target;
        return isReleasedTarget(live)&&live.releaseId===saved.releaseId?saved:null;
      });
    }
    if(kind!=="trash_page"||!trashSelection.rows.length)return;
    const rows=fresh.items as MediaItem[];
    const visibleIds=new Set(rows.map(row=>row.id));
    const live=rows.flatMap(row=>row.state==="trashed"&&!row.purge_block&&isTrashTarget(row)?[row]:[]);
    const matches=new Set(matchingTrashTargets(trashSelection.rows,live).map(row=>row.id));
    const stale=trashSelection.rows.filter(row=>Date.parse(row.expires_at)<=Date.now()||visibleIds.has(row.id)&&!matches.has(row.id));
    if(stale.length)trashSelection.remove(stale.map(row=>row.id));
  }
  async function refreshPage(view:PageView,resetEmpty=false) {
    if(!view.kind||!active.current)return;
    const {kind,offset,query,filter}=view, read=++pageRead.current;
    const current=()=>active.current&&pageView.current===view&&pageRead.current===read;
    setPageLoading(true);
    try{
      let fresh=await pageRequest(kind,offset,query,filter);
      if(!current())return;
      if(resetEmpty&&offset>0&&fresh.available&&!fresh.items.length){
        fresh=await pageRequest(kind,0,query,filter);
        if(!current())return;
        pageView.current={...view,offset:0};setOffset(0);
      }
      applyPage(kind,fresh);
    }catch(issue){if(current())setPageError(mediaMessage(issue,t));}
    finally{if(active.current&&pageRead.current===read)setPageLoading(false);}
  }
  async function refreshHistory() {
    const recent=await pageRequest("removed_page",0);
    if(active.current)setHistoryPreview(recent);
  }
  function refreshAfterChange(includeHistory=false) {
    if(!active.current)return;
    void refreshOverview();
    const view=pageView.current;
    void refreshPage(view,true);
    if(includeHistory&&(view.kind!=="removed_page"||view.offset!==0))
      void refreshHistory().catch(()=>{if(active.current)setHistoryPreview(null);});
  }
  async function verifyUnused() {
    if(flight.current||observationPause.current||reviewWorking||observationLoading)return;
    if(!observation||observationStatusError){await readObservation();return;}
    const prior=observation;
    const pause=new AbortController();
    observationPause.current=pause;
    setCheckingUnused(true);setObservationError("");
    try{
      async function verify() {
        if(!active.current||pause.signal.aborted)return;
        const cycle=observationTarget??observationCycle(prior);
        const remember=(issue?:string)=>{
          try{localStorage.setItem(observationKey,JSON.stringify(issue?{cycle,issue}:cycle));}
          catch{/* The server still keeps the durable cursor. */}
        };
        setObservationTarget(cycle);
        remember();
        let previous=prior;
        try{
          const result=await verifyObservationCycle(cycle,{signal:pause.signal,
            request:observationRequest,
            resume:cycle=>observationRequest({cycle,paused:false}),
            async publish(progress){
              const advanced=progress.cycle>previous.cycle||progress.checked>previous.checked||
                progress.status==="complete"&&previous.status!=="complete";
              previous=progress;
              if(!active.current)return;
              setObservation(progress);
              const view=pageView.current;
              if(advanced&&isMediaFilePage(view.kind))await refreshPage(view);
            }});
          if(result==="paused"&&active.current&&pause.signal.reason==="pause_reference_check"){
            previous=await observationRequest({cycle,paused:true});
            if(active.current)setObservation(previous);
          }
          if(observationFinished(cycle,previous)){
            if(savedObservationCheckpoint(observationKey)?.cycle===cycle){
              try{localStorage.removeItem(observationKey);}catch{/* Retrying the same cycle reads its completion. */}
            }
            if(active.current)setObservationTarget(null);
          }
        }catch(issue){
          remember(observationIssueCode(issue));
          throw issue;
        }
      }
      if(!navigator.locks)await verify();
      else await navigator.locks.request(checkpointKey,{ifAvailable:true},async lock=>{
        if(!lock)throw new Error("observation_busy");
        await verify();
      });
    }catch(issue){if(active.current)setObservationError(observationIssueCode(issue));}
    finally{
      observationPause.current=null;
      if(active.current){
        setCheckingUnused(false);setObservationPausing(false);void refreshOverview();
      }
    }
  }
  async function setCleanupPolicy(policy:CleanupPolicy,enabled:boolean) {
    if(flight.current||overviewLoading||checkingUnused||reviewWorking)return;
    if(enabled&&!window.confirm(policy==="detached"?
      t("Enable scheduled permanent deletion for detached media and File Trash after their 48-hour recovery period? Eligible files already past that period can be deleted on the next run.",
        "Bật lịch xóa vĩnh viễn tệp đã gỡ và tệp trong Thùng rác sau thời hạn khôi phục 48 giờ? Tệp đã quá hạn và đủ điều kiện có thể bị xóa ở lượt chạy tiếp theo."):
      t("Enable scheduled permanent deletion for Referenced Unused files after their 96-hour retention period? Eligible files already past that period can be deleted on the next run.",
        "Bật lịch xóa vĩnh viễn tệp chưa sử dụng sau thời hạn lưu giữ 96 giờ? Tệp đã quá hạn và đủ điều kiện có thể bị xóa ở lượt chạy tiếp theo.")))return;
    await work("cleanup_policy",async()=>{
      try{
        const policies=await requestMedia<CleanupPolicies>({action:"set_cleanup_policy",policy,enabled,confirm:enabled});
        setReport(previous=>previous?{...previous,cleanupPolicies:policies}:null);
      }catch(issue){void refreshOverview();throw issue;}
    });
  }
  async function releaseReviewHold(row:MediaFile) {
    if(flight.current||row.reason!=="owner_hold"||!row.object_id||!row.etag||row.bytes===null)return;
    if(!window.confirm(t("Release this protection? Verify the file again before moving it to Trash.",
      "Bỏ bảo vệ tệp này? Hãy xác minh lại trước khi chuyển vào Thùng rác.")))return;
    await work("recovery",async()=>{
      const result=await requestMedia<{held:boolean}>({action:"orphan_release",bucket:row.bucket,key:row.name,
        objectId:row.object_id,version:row.object_version??null,etag:row.etag,bytes:row.bytes,confirm:true});
      if(result.held!==false)throw new Error("inventory_unavailable");
      setResultText(t("File protection released.","Đã bỏ bảo vệ tệp."));
      refreshAfterChange();
    });
  }
  async function manage(action:MediaAction,item?:MediaItem) {
    if(flight.current)return;
    if(action==="overview"){
      refreshAfterChange();
      void readObservation();
      return;
    }
    if(observationPause.current||reviewWorking||action==="trash"&&!report?.readyToTrash)return;
    if(action==="run"&&!window.confirm(t("Run expiry cleanup? It can move eligible queued files to Trash and permanently delete files past their recovery or retention deadline.",
      "Chạy dọn tệp hết hạn? Thao tác có thể chuyển tệp đủ điều kiện trong hàng đợi vào Thùng rác và xóa vĩnh viễn tệp đã hết hạn khôi phục hoặc lưu giữ.")))return;
    if(action==="restore"&&item?.restore_mode==="draft"&&!window.confirm(t("Restore this file to a new draft of the deleted listing?","Khôi phục tệp vào bản nháp mới của tin đăng đã xóa?")))return;
    async function perform() {
      setResultText("");setRestoredHref("");
      let confirmed:string;
      if(action==="inventory_scan"||action==="trash"){
        const fresh=await mediaRequest<MediaReport>(editorTask,{action});
        if(action==="trash"&&!fresh.newlyTrashed){
          refreshAfterChange();
          throw new Error("trash_candidate_changed");
        }
        confirmed=action==="inventory_scan"?t("Storage scan saved. Review potential orphans in Orphan Review.","Đã lưu kết quả quét kho. Xem tệp nghi không còn tham chiếu trong mục Rà soát tệp thừa."):
          t("Moved the verified file to Trash.","Đã chuyển tệp đã xác minh vào Thùng rác.");
      }else if(action==="restore"){
        if(!item)throw new Error("restore_unavailable");
        if(savedPendingFile()?.id===item.id)throw new Error("removal_unconfirmed");
        const result=await mediaRequest<{id:string;restored:boolean;listingId:string|null}>(editorTask,{action,id:item.id});
        if(result.id!==item.id||!result.restored)throw new Error("restore_unavailable");
        try{
          const saved=readSavedRun();
          if(saved){
            const settled=settlePausedTrashItem(saved,item,"restored");
            if(settled!==saved)saveRun(settled);
          }
        }catch{/* Resume revalidates the live manifest if this browser cannot update its checkpoint. */}
        if(result.listingId)onListingRestored();
        trashSelection.remove([item.id]);
        setRestoredHref(PROPERTY_IMAGE_ORIGIN+"/storage/v1/object/public/"+item.bucket+"/"+item.name.split("/").map(encodeURIComponent).join("/"));
        confirmed=result.listingId?t("Listing media and metadata restored.","Đã khôi phục tệp và siêu dữ liệu của tin đăng."):
          t("File kept in Storage.","Đã giữ tệp trong kho lưu trữ.");
      }else{
        if(savedPendingFile())throw new Error("removal_unconfirmed");
        const result=await mediaRequest<CleanupResult>(editorTask,{action});
        if(result.status==="disabled")throw new Error("cleanup_disabled");
        if(result.status==="busy")throw new Error("media_busy");
        if(result.status!=="ok")throw new Error("cleanup_unconfirmed");
        confirmed=t(`Permanently deleted ${result.removed??0} of ${result.attempted??0} files attempted. ${result.overdue??0} still overdue.`,
          `Đã xóa vĩnh viễn ${result.removed??0}/${result.attempted??0} tệp đã xử lý. Còn ${result.overdue??0} tệp quá hạn.`);
      }
      setResultText(confirmed);notice(confirmed);
      refreshAfterChange(action==="run");
      if(action==="run"&&trashSelection.rows.length)await eligibleTargets();
    }
    await work(action,()=>withCheckpointLock(perform));
  }

  function readSavedRun() {return readTrashRun(localStorage.getItem(checkpointKey));}
  function savedPendingFile() {
    let run=trashRun;
    try{run=readSavedRun();}
    catch{/* Use the last known checkpoint when browser storage is unavailable. */}
    return pendingTrashRequest(run);
  }
  function saveRun(run:TrashRun) {
    try{localStorage.setItem(checkpointKey,JSON.stringify(run));}
    catch{throw new Error("trash_checkpoint_storage");}
    if(active.current)setTrashRun(run);
  }
  async function getReceipt(item:TrashTarget) {
    const receipt=await requestMedia<TrashReceipt>({action:item.source?"retention_receipt":"trash_receipt",id:item.id,expiresAt:item.expires_at});
    if(active.current && (receipt.status==="removed"||receipt.status==="already_removed")){
      selectionFor(item.source).remove([item.id]);
    }
    return receipt;
  }
  async function eligibleTargets(source?:TrashTarget["source"],query="") {
    const {items}=await requestMedia<{items:TrashTarget[]}>(source?{action:"retention_manifest",query}:{action:"trash_manifest"});
    if(!Array.isArray(items)||!items.every(source?unusedTarget:trashTarget))throw new Error("inventory_unavailable");
    if(active.current&&!query){
      const live=new Map(items.map(item=>[item.id,item]));
      selectionFor(source).reconcile(saved=>{
        const current=live.get(saved.id);
        if(!current||!sameTrashTarget(saved,current))return null;
        return saved.bytes===current.bytes?saved:current;
      });
    }
    return items;
  }
  async function withCheckpointLock(operation:()=>Promise<void>) {
    if(!navigator.locks){await operation();return;}
    await navigator.locks.request(checkpointKey,{ifAvailable:true},async lock=>{
      if(!lock)throw new Error("trash_run_active");
      await operation();
    });
  }
  async function continueRun(run:TrashRun,{revalidate=false,pausedRun}:{revalidate?:boolean;pausedRun?:TrashRun}={}) {
    const source=run.entries[0]?.source,selection=selectionFor(source);
    const initialTotals=trashRunTotals(run);
    const clock:TrashRunClock={startedAt:performance.now(),elapsedBefore:run.timing?.elapsedMs??0,
      measuredBefore:run.timing?.measuredFiles??0,processedBefore:initialTotals.removed+initialTotals.skipped+initialTotals.failed};
    const pause=new AbortController();
    purgePause.current=pause;
    stopRequested.current=false;setRunClock(clock);setStopping(false);setResultText("");setRestoredHref("");
    let latestRun=run;
    let saved=pausedRun;
    function saveProgress(next:TrashRun) {
      const totals=trashRunTotals(next);
      const timing=trashRunTiming(clock,totals.removed+totals.skipped+totals.failed,performance.now());
      const checkpoint={...next,timing};
      if(saved){
        // The runner sends one request at a time. Keep it in the existing
        // receipt journal while preserving the paused run's manifest and timing.
        const individualRequest=next.entries.find(file=>file.outcome==="sent");
        let updated=individualRequest===saved.individualRequest?saved:{...saved,individualRequest};
        if(individualRequest&&next.issue)updated={...updated,state:"paused",issue:next.issue,issueItemId:individualRequest.id};
        const confirmed:string[]=[];
        for(const [index,file] of next.entries.entries()){
          if(file.outcome==="removed"&&latestRun.entries[index].outcome!=="removed"){
            updated=settlePausedTrashItem(updated,file,"removed",file.bytes);
            confirmed.push(file.id);
          }
        }
        if(!trashRunUnfinished(updated)&&updated.state==="paused")updated={...updated,state:"completed",issue:undefined,issueItemId:undefined};
        if(updated!==saved){saveRun(updated);saved=updated;}
        if(active.current){
          if(confirmed.length)selection.remove(confirmed);
          setSelectionRun(checkpoint);
        }
      }else{
        saveRun(checkpoint);
        if(active.current){
          const confirmed=next.entries.flatMap((file,index)=>file.outcome==="removed"&&latestRun.entries[index].outcome!=="removed"?[file.id]:[]);
          if(confirmed.length)selection.remove(confirmed);
        }
      }
      latestRun=checkpoint;
    }
    try{
      await processTrashRun(run,{
        purge:(payload,beforeSend)=>requestMedia<CleanupResult>(payload,beforeSend),receipt:getReceipt,
        save:saveProgress,stopped:()=>stopRequested.current||!active.current,signal:pause.signal,
        afterBatch:next=>{if(trashRunUnfinished(next))void refreshOverview();},
        eligible:revalidate?()=>eligibleTargets(source):undefined,
      });
    }catch(issue){
      const code=issue instanceof Error&&issue.name==="RequestTimeoutError"?"inventory_timeout":trashRunIssueCode(issue instanceof Error?issue.message:undefined);
      const failed:TrashRun={...latestRun,state:"failed",issue:code};
      try{saveProgress(failed);}
      catch{if(active.current)(pausedRun?setSelectionRun:setTrashRun)(failed);}
    }finally{
      if(purgePause.current===pause)purgePause.current=null;
    }
    if(active.current){
      selection.remove(latestRun.entries.filter(item=>item.outcome!=="pending"&&item.outcome!=="sent").map(item=>item.id));
      if(pausedRun||run.returnTo){
        const removed=latestRun.entries.filter(item=>item.outcome==="removed");
        if(removed.length){
          const size=formatSelection(removed);
          const confirmed=t(`Permanently deleted ${removed.length} of ${run.entries.length} selected files (${size}).`,
            `Đã xóa vĩnh viễn ${removed.length}/${run.entries.length} tệp đã chọn (${size}).`);
          setResultText(confirmed);notice(confirmed);
        }
        const issue=latestRun.issue||latestRun.entries.find(item=>item.outcome==="failed"||item.outcome==="skipped")?.reason;
        if(issue&&issue!=="stopped"&&!pendingTrashRequest(saved??null))setError(mediaMessage(new Error(issue),t));
      }
      if(run.returnTo&&!trashRunUnfinished(latestRun))saveRun(restorePreviousTrashRun(latestRun));
      refreshAfterChange(true);
    }
  }
  async function purgeFiles(items:TrashTarget[]) {
    const source=items[0]?.source,selection=selectionFor(source);
    if(flight.current||!items.length||(source?unusedRemovalReason:manualRemovalReason))return;
    await work("purge",async()=>{
      await withCheckpointLock(async()=>{
        const existing=readSavedRun();
        if(pendingTrashRequest(existing)){setTrashRun(existing);throw new Error("removal_unconfirmed");}
        const pausedRun=existing&&trashRunUnfinished(existing)?existing:undefined;
        const single=items.length===1?await getReceipt(items[0]):null;
        const live=single?(single.status==="eligible"?[{...items[0],bytes:single.bytes??items[0].bytes}]:[]):
          await eligibleTargets(source);
        const eligible=matchingTrashTargets(items,live),byId=new Map(eligible.map(item=>[item.id,item]));
        const excluded=items.length-eligible.length;
        if(!active.current)return;
        selection.remove(items.filter(item=>!byId.has(item.id)).map(item=>item.id));
        if(!eligible.length){
          setRemovalError(single?mediaMessage(new Error(single.status==="eligible"?"selection_changed":single.status),t):
            t("The selected files are no longer eligible. Refresh the list.","Các tệp đã chọn không còn đủ điều kiện. Hãy làm mới danh sách."));
          refreshAfterChange();return;
        }
        const size=formatSelection(eligible);
        const confirmation=source?t(`Permanently delete ${eligible.length} verified unused files (${size})?`,
          `Xóa vĩnh viễn ${eligible.length} tệp không sử dụng đã xác minh (${size})?`):
          t(`Permanently delete ${eligible.length} selected files (${size}) before their restore windows end?`,
            `Xóa vĩnh viễn ${eligible.length} tệp đã chọn (${size}) trước khi hết hạn khôi phục?`);
        const skipped=excluded?t(` ${excluded} changed or ineligible files will be skipped.`,` Sẽ bỏ qua ${excluded} tệp thay đổi hoặc không đủ điều kiện.`):"";
        if(!window.confirm(confirmation+skipped))return;
        const run=makeTrashRun(items.map(item=>byId.get(item.id)??item));
        for(const item of run.entries)if(!byId.has(item.id)){item.outcome="skipped";item.reason="selection_changed";}
        if(pausedRun&&items.length>1)run.returnTo=pausedRun;
        await continueRun(run,{pausedRun:run.returnTo?undefined:pausedRun});
      });
    });
  }
  async function resumePurge() {
    if(flight.current||resumeReason)return;
    await work("purge",()=>withCheckpointLock(async()=>{
      const saved=readSavedRun();
      if(saved&&trashRunUnfinished(saved))await continueRun(saved,{revalidate:true});
      else setTrashRun(saved);
    }));
  }
  async function cancelPurge() {
    if(flight.current)return;
    await work("cancel_purge",()=>withCheckpointLock(async()=>{
      const saved=readSavedRun();
      if(!saved||!trashRunUnfinished(saved)){setTrashRun(saved);return;}
      const checkingReceipt=!!pendingTrashRequest(saved);
      const cancelled=await cancelTrashRun(saved,{receipt:getReceipt,save:saveRun});
      if(!active.current||cancelled.state!=="cancelled")return;
      selectionFor(cancelled.entries[0]?.source).remove(cancelled.entries.map(item=>item.id));
      if(cancelled.returnTo)saveRun(restorePreviousTrashRun(cancelled));
      if(checkingReceipt)refreshAfterChange(true);
    }));
  }
  async function checkPendingReceipt() {
    if(flight.current)return;
    await work("check_receipt",()=>withCheckpointLock(async()=>{
      const saved=readSavedRun();
      if(!saved||!pendingTrashRequest(saved)){setTrashRun(saved);return;}
      const reconciled=await reconcilePausedTrashRun(saved,{receipt:getReceipt,save:saveRun});
      if(active.current&&!pendingTrashRequest(reconciled)){
        selectionFor(reconciled.entries[0]?.source).remove(reconciled.entries.filter(item=>item.outcome==="removed").map(item=>item.id));
        if(reconciled.returnTo&&!trashRunUnfinished(reconciled))saveRun(restorePreviousTrashRun(reconciled));
        refreshAfterChange(true);
      }
    }));
  }
  async function selectAllTargets(source?:TrashTarget["source"]) {
    if(flight.current||(source?allUnusedReason:allSelectionReason))return;
    await work(source?"retention_page":"trash_page",async()=>{
      const all=await eligibleTargets(source,source?retentionQuery:"");
      if(active.current)selectionFor(source).add(all);
    });
  }

  async function selectAllRecovery() {
    if(flight.current||!recoverySelection.ready)return;
    await work(selected??"retention_page",async()=>{
      const recoveryItems=pageView.current.kind==="recovery_hold_page"
        ?(await requestMedia<{items:RecoveryTarget[]}>({action:"recovery_hold_manifest",query:retentionQuery,filter:"recovery"})).items
        :(await requestMedia<{recoveryItems:RecoveryTarget[]}>({action:"retention_manifest",query:retentionQuery})).recoveryItems;
      if(!Array.isArray(recoveryItems)||!recoveryItems.every(isRecoveryTarget))throw new Error("recovery_setup");
      if(active.current)recoverySelection.add(recoveryItems);
    });
  }

  async function selectAllReleased() {
    if(flight.current||!releasedSelection.ready)return;
    await work("retention_page",async()=>{
      const {items}=await requestMedia<{items:ReleasedTarget[]}>({action:"recovery_hold_manifest",query:retentionQuery,filter:"released"});
      if(!Array.isArray(items)||!items.every(isReleasedTarget))throw new Error("recovery_setup");
      if(active.current)releasedSelection.add(items);
    });
  }

  function refreshHoldChanges(changes:HoldChange[]) {
    void refreshOverview();
    const view=pageView.current;
    if(view.kind==="recovery_hold_page"){void refreshPage(view,true);return;}
    if(!isMediaFilePage(view.kind)||!changes.length)return;
    pageRead.current++;setPageLoading(false);
    const changed=new Map(changes.map(row=>[row.bucket+"/"+row.name,row]));
    setPage(previous=>{
      if(!previous?.counts)return previous;
      const counts={...previous.counts},retentionCounts={...previous.retentionCounts};
      const files=previous.items as MediaFile[];
      const items=files.flatMap(row=>{
        const change=changed.get(row.bucket+"/"+row.name);
        if(!change)return [row];
        const next={...row,...change,status:undefined};
        const oldStatus=fileStatus(row),status=fileStatus(next);
        const inPreview=view.kind!=="retention_page"||status!=="protected";
        counts[oldStatus]=Math.max(0,(counts[oldStatus]??0)-1);
        if(inPreview)counts[status]=(counts[status]??0)+1;
        else counts.all=Math.max(0,(counts.all??0)-1);
        if(oldStatus!=="protected")retentionCounts[oldStatus]=Math.max(0,(retentionCounts[oldStatus]??0)-1);
        if(status!=="protected")retentionCounts[status]=(retentionCounts[status]??0)+1;
        return inPreview&&(!view.filter||view.filter==="all"||view.filter===status)?[{...next,status}]:[];
      });
      const visibleChanges=files.filter(item=>changed.has(item.bucket+"/"+item.name)).length;
      return {...previous,items,counts,retentionCounts:visibleChanges===changed.size?retentionCounts:undefined,
        holdCounts:undefined,manualCount:counts.verified??0};
    });
  }

  async function reinstateHolds(items:ReleasedTarget[]) {
    if(flight.current||!active.current||!items.length)return;
    await work("recovery",async()=>{
      const changes:HoldChange[]=[];
      let issue:unknown;
      for(const item of items){
        if(!active.current)break;
        try{
          const result=await requestMedia<{status:string;target:RecoveryTarget}>({action:"reinstate_recovery",releaseId:item.releaseId});
          if(result.status!=="held"||!isRecoveryTarget(result.target))throw new Error("cleanup_unconfirmed");
          changes.push({bucket:item.bucket,name:item.name,reason:"recovery_hold",recovery_target:result.target,
            released_target:null,eligible_at:null,manual_target:null,scheduled_eligible:false});
          releasedSelection.remove([item.releaseId]);
          unusedSelection.reconcile(saved=>saved.bucket===item.bucket&&saved.name===item.name?null:saved);
        }catch(error){
          issue??=error;
          if(!(error instanceof Error)||error.message!=="manifest_changed")break;
          releasedSelection.remove([item.releaseId]);
        }
      }
      if(active.current){
        if(changes.length){
          const message=t(`Reinstated ${changes.length} recovery holds.`,`Đã giữ lại ${changes.length} tệp để khôi phục.`);
          setResultText(message);notice(message);
        }
        refreshHoldChanges(changes);
      }
      if(issue)throw issue;
    });
  }

  async function updateRecovery(items:RecoveryTarget[],remove:boolean) {
    if(flight.current||!items.length||(remove?recoveryDeleteReason:recoveryReason))return;
    const confirmation=remove?t(`Release the recovery hold and permanently delete ${items.length} selected files (${formatSelection(items)})? Each file will be checked again.`,
      `Bỏ giữ và xóa vĩnh viễn ${items.length} tệp đã chọn (${formatSelection(items)})? Từng tệp sẽ được kiểm tra lại.`):
      t(`Release ${items.length} selected recovery holds? Unused files will enter the 96-hour window after verification.`,
        `Bỏ giữ ${items.length} tệp đã chọn? Tệp chưa sử dụng sẽ bắt đầu thời hạn 96 giờ sau khi xác minh.`);
    if(!window.confirm(confirmation))return;
    await work("recovery",async()=>{
      async function update() {
        if(remove&&savedPendingFile())throw new Error("removal_unconfirmed");
        let done=0,changed=0,issue:unknown;
        const released:ReleasedTarget[]=[],changes:HoldChange[]=[];
        setResultText("");setRestoredHref("");setRecoveryProgress({done,total:items.length});
        try{
          for(const target of items){
            if(!active.current)break;
            try{
              const result=await requestMedia<CleanupResult & Partial<Pick<MediaFile,"reason"|"eligible_at"|"legacy_expiry"|"manual_target"|"saved_reference">> &
                {releaseId?:string;releasedAt?:string}>(
                {action:remove?"purge_recovery":"release_recovery",target,confirm:true});
              if(result.status==="disabled")throw new Error("cleanup_disabled");
              if(result.status==="busy")throw new Error("media_busy");
              if(remove?(result.status!=="ok"||result.removed!==1):result.status!=="released")
                throw new Error("cleanup_unconfirmed");
              changed++;
              if(active.current)recoverySelection.remove([recoveryId(target)]);
              if(!remove&&result.releaseId&&result.releasedAt){
                released.push({...target,releaseId:result.releaseId,releasedAt:result.releasedAt});
                changes.push({bucket:target.bucket,name:target.name,recovery_target:null,reason:result.reason??"awaiting_observation",
                  eligible_at:result.eligible_at,legacy_expiry:result.legacy_expiry,manual_target:result.manual_target,
                  saved_reference:result.saved_reference,scheduled_eligible:false});
              }
            }catch(error){
              issue??=error;
              if(!(error instanceof Error)||!["manifest_changed","recovery_protected","purge_unconfirmed"].includes(error.message))break;
              if(error.message==="manifest_changed"&&active.current)recoverySelection.remove([recoveryId(target)]);
            }finally{
              done++;
              if(active.current)setRecoveryProgress({done,total:items.length});
            }
          }
          if(active.current){
            if(changed){
              const message=remove?t(`Permanently deleted ${changed} of ${items.length} selected recovery files.`,`Đã xóa vĩnh viễn ${changed}/${items.length} tệp được giữ đã chọn.`):
                t(`Released ${changed} of ${items.length} selected recovery holds.`,`Đã bỏ giữ ${changed}/${items.length} tệp đã chọn.`);
              setResultText(message);
              if(released.length)notice(message,"success",{label:t("Undo","Hoàn tác"),run:()=>void reinstateHolds(released)});
            }
            if(remove||changed&&!released.length)refreshAfterChange(remove);
            else refreshHoldChanges(changes);
          }
          if(issue)throw issue;
        }finally{if(active.current)setRecoveryProgress(null);}
      }
      await (remove?withCheckpointLock(update):update());
    });
  }

  const paused=t("Permanent cleanup is disabled by the Home retention policy.","Chính sách lưu giữ Home đang tắt chức năng xóa vĩnh viễn.");
  const upgrade=t("Apply the Home media panel pagination migration first.","Áp dụng bản cập nhật phân trang kho Home trước.");
  const bulkActive=busy==="purge"||busy==="cancel_purge";
  const verifying=checkingUnused||reviewWorking;
  const panelWorking=!!busy||verifying;
  const unfinished=trashRunUnfinished(trashRun);
  const displayedRun=selectionRun??trashRun;
  const preparing=busy==="purge"&&!runClock;
  const processing=busy==="purge"&&(preparing||displayedRun?.state==="running");
  const pendingFile=pendingTrashRequest(trashRun);
  const removalState:TrashOperationState=processing?(stopping?"stopping":"running"):
    removalError&&!unfinished?"failed":displayedRun?.state??"idle";
  const removalDetailsId=`${id}-removal-details`;
  const observationIssue=observationStatusError||observationError||(observation?.status==="failed"?observation.error||"observation_failed":"");
  const progress=busy==="inventory_scan"?t("Scanning storage for potential orphans…","Đang quét kho để tìm tệp nghi không còn tham chiếu…"):
    busy==="run"?t("Checking and permanently deleting eligible expired files…","Đang kiểm tra và xóa vĩnh viễn tệp hết hạn đủ điều kiện…"):
    busy==="cleanup_policy"?t("Saving cleanup policy…","Đang lưu chính sách dọn tệp…"):
    busy==="recovery"&&recoveryProgress?t(`Checked ${recoveryProgress.done} of ${recoveryProgress.total} recovery holds…`,
      `Đã kiểm tra ${recoveryProgress.done}/${recoveryProgress.total} tệp đang giữ…`):
    busy?t("Checking storage…","Đang kiểm tra kho lưu trữ…"):"";
  const inventoryReason=busy?progress:report&&!upgraded?upgrade:"";
  const verificationReason=reviewWorking?t("Orphan Review is working…","Đang xử lý tệp cần rà soát…"):
    checkingUnused?t("A reference check is running…","Đang kiểm tra tham chiếu…"):"";
  const scanReason=inventoryReason||verificationReason;
  const referenceReason=scanReason||(observationLoading?t("Loading saved reference check progress…","Đang tải tiến độ kiểm tra tham chiếu đã lưu…"):"");
  const checkFileReferencesReason=referenceReason||(observationStatusError?t("Retry loading progress in the reference check panel.",
    "Tải lại tiến độ trong mục kiểm tra tham chiếu."):"");
  const trashReason=scanReason||(!report?.lastScanAt?t("Run a storage scan first.","Hãy quét kho trước."):
    !report.readyToTrash?t("The last scan has no file eligible for Trash. Check candidates in Orphan Review.",
      "Lần quét gần nhất chưa có tệp đủ điều kiện vào Thùng rác. Hãy kiểm tra các tệp cần rà soát."):"");
  const refreshReason=progress||verificationReason;
  const workerReason=worker?.status==="unavailable"?mediaMessage(worker.issue,t):worker?.status==="ready"?"":
    t("Checking cleanup worker availability…","Đang kiểm tra tác vụ dọn tệp…");
  const removalReason=inventoryReason||(report&&!report.enabled?paused:report&&!report.crossAppProtection?
    mediaMessage(new Error("cross_app_protection_required"),t):workerReason);
  const nextExpiry=report?.nextExpiry;
  const noExpired=t("No eligible files are due for expiry cleanup.","Chưa có tệp đủ điều kiện dọn khi hết hạn.");
  const pendingRequestReason=pendingFile?mediaMessage(new Error("removal_unconfirmed"),t):"";
  const runReason=scanReason||removalReason||pendingRequestReason||(!report?.overdue?(nextExpiry?`${noExpired} ${t("Next restore deadline", "Hạn khôi phục tiếp theo")} ${formatTime(nextExpiry)}.`:noExpired):"");
  const bulkSetup=report?.earlyEligible===undefined?mediaMessage(new Error("trash_bulk_setup"),t):"";
  const noEarly=t("No files are eligible for removal before expiry.","Chưa có tệp đủ điều kiện xóa trước hạn.");
  const checkpointReason=checkpointIssue?mediaMessage(new Error(checkpointIssue),t):!checkpointReady?
    t("Loading the saved cleanup checkpoint…","Đang tải tiến độ dọn đã lưu…"):"";
  const unusedSetup=worker?.status==="ready"&&!worker.manualUnused?mediaMessage(new Error("retention_worker_setup"),t):
    selected==="retention_page"&&page&&page.manualCount===undefined&&!page.holdCounts?mediaMessage(new Error("retention_cleanup_setup"),t):"";
  const inventoryControls=selected==="inventory_page"&&page&&page.manualCount===undefined?mediaMessage(new Error("inventory_controls_setup"),t):"";
  const resumeReason=verificationReason||removalReason||checkpointReason||(trashRun?.entries[0]?.source?unusedSetup:bulkSetup);
  const manualRemovalReason=verificationReason||removalReason||checkpointReason||bulkSetup||pendingRequestReason||(!report?.earlyEligible?noEarly:"");
  const unusedEligibilityReason=removalReason||checkpointReason||unusedSetup||inventoryControls||pendingRequestReason||
    (isMediaFilePage(selected)?pageError:"");
  const unusedRemovalReason=verificationReason||unusedEligibilityReason;
  const recoveryReason=scanReason||pageError;
  const recoveryDeleteReason=recoveryReason||removalReason||checkpointReason||pendingRequestReason||
    (worker?.status==="ready"&&!worker.manualRecovery?mediaMessage(new Error("recovery_worker_setup"),t):"");
  const bulkEntryReason=scanReason||removalReason||bulkSetup||(!report?.earlyEligible?noEarly:"");
  const controlReasons=[...new Set([refreshReason,scanReason,referenceReason,checkFileReferencesReason,trashReason,selected==="trash_page"?runReason:""]
    .filter(reason=>reason&&reason!==pendingRequestReason))];
  const controlHint=(reason:string)=>!reason?undefined:reason===pendingRequestReason?removalDetailsId:`${id}-operation-${controlReasons.indexOf(reason)}`;
  const eligibleCount=(count:number|undefined)=>count===undefined?"—":number.format(count);
  const tabs:[PageKind|"orphan_review",string,LucideIcon,string?][]=[
    ["inventory_page",t("Total Files","Tất cả tệp"),Files,t("Browse the complete media inventory.","Xem toàn bộ kho tệp.")],
    ["retention_page",t("Referenced Unused","Tệp chưa sử dụng"),FileCheck2,t("Review unused media under the 96-hour policy.","Rà soát tệp chưa sử dụng theo chính sách 96 giờ.")],
    ["orphan_review",t("Orphan Review","Rà soát tệp thừa"),FolderSearch],
    ["recovery_hold_page",t("Recovery Hold","Giữ để khôi phục"),LockKeyhole],
    ["trash_page",t("File Trash","Thùng rác tệp"),Trash2],
    ["removed_page",t("Cleanup History","Lịch sử dọn tệp"),History],["run_page",t("Cleanup Runs","Các lượt dọn tệp"),ListTree]];
  const mediaListId=`${id}-media-list`, mediaListHeadingId=`${mediaListId}-heading`;
  function reasonLabel(reason:string){
    switch(reason){
      case "reference":return t("Protected · saved reference","Được bảo vệ · có tham chiếu đã lưu");
      case "upload":return t("Protected · active upload","Được bảo vệ · đang tải lên");
      case "listing": case "scope_retention":return t("Listing folder · verification required","Thư mục tin đăng · cần xác minh");
      case "outside_listing_scope":return t("Outside the listing-scoped cleanup policy","Ngoài phạm vi dọn tệp theo tin đăng");
      case "owner_hold": case "recovery_hold": case "file_trash_test": case "editing_session":return mediaMessage(new Error(reason),t);
      case "active_upload":return t("Protected · active upload","Được bảo vệ · đang tải lên");
      case "filename_match":return t("Protected · saved filename could refer to this file","Được bảo vệ · tên đã lưu có thể trỏ tới tệp này");
      case "identity":return t("Protected · Storage identity needs verification","Được bảo vệ · cần xác minh định danh kho");
      case "legacy_lifecycle":return t("Existing cleanup or recovery record","Đã có hồ sơ dọn tệp hoặc khôi phục");
      case "awaiting_observation":return t("Awaiting first unused observation","Chờ lần đầu xác nhận chưa sử dụng");
      case "waiting":return t("Verified unused · 96-hour inactivity window","Đã xác minh chưa sử dụng · thời hạn 96 giờ");
      case "eligible":return t("96 hours of inactivity verified","Đã xác minh 96 giờ không sử dụng");
      case "removing":return t("Cleanup in progress","Đang dọn tệp");
      case "rename":return t("Protected · rename reservation","Được bảo vệ · giữ chỗ đổi tên");
      case "review":return t("Protected · requires review","Được bảo vệ · cần kiểm tra");
      case "verified":return t("Verified for Trash","Đã xác minh để vào Thùng rác");
      case "scheduled":return t("In Trash · awaiting removal","Trong Thùng rác · chờ xóa");
      default:return t("Potential orphan · unreviewed","Tệp có thể bị bỏ lại · chưa kiểm tra");
    }
  }
  function restoreReason(item:MediaItem){
    if(item.id===pendingFile?.id)return pendingRequestReason;
    if(item.state==="deleting")return t("Permanent removal is in progress.","Tệp đang được xóa vĩnh viễn.");
    if(!item.expires_at||!Number.isFinite(Date.parse(item.expires_at)))return t("The restore deadline is unavailable. Reload File Trash.","Không có hạn khôi phục. Hãy tải lại Thùng rác.");
    if(Date.parse(item.expires_at)<=now)return t("The 48-hour restore window ended.","Đã hết 48 giờ khôi phục.");
    if(item.restore_mode==="unavailable")return t("The original listing details needed for restore are unavailable.","Thiếu dữ liệu của tin đăng gốc cần thiết để khôi phục.");
    return "";
  }
  function purgeReason(item:MediaItem){
    if(item.state==="deleting")return t("Permanent removal is already in progress.","Tệp đang được xóa vĩnh viễn.");
    if(item.purge_block&&["owner_hold","recovery_hold","file_trash_test","editing_session"].includes(item.purge_block))return mediaMessage(new Error(item.purge_block),t);
    if(!item.expires_at||!Number.isFinite(Date.parse(item.expires_at)))return t("The restore deadline is unavailable. Reload File Trash.","Không có hạn khôi phục. Hãy tải lại Thùng rác.");
    if(!isTrashTarget(item))return t("Reload File Trash to get the file identity and size.","Tải lại Thùng rác để lấy định danh và dung lượng tệp.");
    if(Date.parse(item.expires_at)<=now)return t("The restore window ended. Use Run expired-file cleanup.","Đã hết hạn khôi phục. Hãy chạy Dọn tệp hết hạn.");
    if(item.purge_block==="active_upload")return t("An upload lease still protects this file.","Quyền tải lên vẫn đang bảo vệ tệp này.");
    if(item.purge_block==="attempt_limit")return t("The cleanup retry limit was reached. Review the file before retrying.","Đã đạt giới hạn thử lại. Kiểm tra tệp trước khi thử lại.");
    if(item.purge_block==="retry_wait"&&item.retry_after&&Date.parse(item.retry_after)>now)return t(
      `The next cleanup attempt is available after ${formatTime(item.retry_after)}.`,`Có thể thử dọn lại sau ${formatTime(item.retry_after)}.`);
    if(item.purge_block && item.purge_block!=="retry_wait")return mediaMessage(new Error(item.purge_block),t);
    return "";
  }
  const visibleTrash=selected==="trash_page"?(page?.items as MediaItem[]|undefined)?.filter(item=>
    (item.name.split("/").at(-1)??"").toLowerCase().includes(trashFilter.trim().toLowerCase()))??[]:[];
  const pageEligible:TrashTarget[]=visibleTrash.flatMap(item=>!purgeReason(item)&&isTrashTarget(item)?[item]:[]);
  const selectionReason=!trashSelection.ready?t("Loading saved selection…","Đang tải lựa chọn đã lưu…"):busy?progress:"";
  const allSelectionReason=selectionReason||bulkEntryReason;
  const pageSelectionReason=selectionReason||removalReason||bulkSetup||(!pageEligible.length?
    t("No eligible files on this page.","Trang này chưa có tệp đủ điều kiện."):"");
  const trashSelectionHint=pageEligible.length?t("Select eligible files to remove them permanently.","Chọn tệp đủ điều kiện để xóa vĩnh viễn."):
    t("No files on this page can be selected. Eligible files may be on other pages.","Không thể chọn tệp nào trên trang này. Tệp đủ điều kiện có thể ở trang khác.");
  const bulkReason=manualRemovalReason||selectionReason||(!trashSelection.rows.length?trashSelectionHint:"");
  const fileRows=hasFileRows(selected)?((page?.items as MediaFile[]|undefined)??[]).map(row=>({row,status:fileStatus(row)})):[];
  const pageCounts={all:fileRows.length,verified:0,protected:0,awaiting:0,recovery:0,released:0,removing:0};
  for(const {status} of fileRows){
    pageCounts[status]++;
    if(status==="recovery")pageCounts.protected++;
  }
  const fileCounts=page?.counts??pageCounts;
  const holdView=selected==="recovery_hold_page";
  const holdCounts=page?.holdCounts??(!retentionQuery?report?.holdCounts:undefined);
  const countForFilter=(filter:FileFilter)=>holdView&&isHoldFilter(filter)?
    holdCounts?.[filter as keyof HoldCounts]:fileCounts[filter]??0;
  const filteredFiles=page?.counts||holdView?fileRows:fileRows.filter(({status})=>fileFilter==="all"||fileFilter===status||fileFilter==="protected"&&status==="recovery");
  const fileStatusLabels:Record<FileFilter,string>={all:t("All files","Tất cả tệp"),verified:t("Verified unused","Đã xác minh chưa sử dụng"),
    protected:t("Protected","Được bảo vệ"),awaiting:t("Awaiting verification","Chờ xác minh"),
    recovery:holdView?t("Active Holds","Đang giữ"):t("Recovery holds","Tệp giữ để khôi phục"),released:t("Released Holds","Đã bỏ giữ"),
    removing:t("Cleanup in progress","Đang dọn tệp")};
  const fileFilters:FileFilter[]=holdView?["recovery","released"]:(Object.keys(fileStatusLabels) as FileFilter[]).filter(filter=>
    filter!=="released"&&(selected!=="retention_page"||filter!=="protected"&&filter!=="recovery")&&
    (filter!=="removing"||!!fileCounts.removing||fileFilter==="removing"));
  const statusIcons:Record<FileStatus,LucideIcon>={verified:FileCheck2,protected:Shield,awaiting:FileClock,
    recovery:LockKeyhole,released:LockKeyholeOpen,removing:FileClock};
  const viewAllowsSelection=fileFilter==="all"||fileFilter==="verified";
  const unusedPageEligible=filteredFiles.map(({row})=>row.manual_target).filter(unusedTarget);
  const recoveryPageTargets=filteredFiles.map(({row})=>row.recovery_target).filter(isRecoveryTarget);
  const releasedPageTargets=filteredFiles.map(({row})=>row.released_target).filter(isReleasedTarget);
  const recoverySelectionReason=recoveryReason||(!recoverySelection.ready?t("Loading saved selection…","Đang tải lựa chọn đã lưu…"):"");
  const releasedSelectionReason=recoveryReason||(!releasedSelection.ready?t("Loading saved selection…","Đang tải lựa chọn đã lưu…"):"");
  const noRecoverySelection=t("Select recovery holds to release.","Chọn tệp đang giữ để bỏ giữ.");
  const eligibleTotal=page?.manualCount;
  const noVerifiedFiles=page?.available&&eligibleTotal===0&&!pageError;
  const noVerifiedLabel=t("No verified unused files to remove","Không có tệp chưa sử dụng đã xác minh để xóa");
  const noVerifiedHint=retentionQuery?t("No verified unused files match this search.","Không có tệp chưa sử dụng đã xác minh khớp tìm kiếm."):noVerifiedLabel;
  const viewSelectionHint=fileFilter==="awaiting"?t("Check file references to find out which files can be selected.","Kiểm tra tham chiếu để biết có thể chọn những tệp nào."):
    fileFilter==="recovery"?t("Release a recovery hold before verifying the file as unused.","Bỏ giữ tệp trước khi xác minh tệp chưa sử dụng."):
      t("Protected files cannot be selected.","Không thể chọn tệp được bảo vệ.");
  const unusedSelectionReason=!unusedSelection.ready?t("Loading saved selection…","Đang tải lựa chọn đã lưu…"):busy?progress:"";
  const unusedViewReason=unusedSelectionReason||(!viewAllowsSelection?viewSelectionHint:unusedEligibilityReason);
  const allUnusedReason=unusedViewReason||(!eligibleTotal?noVerifiedHint:"");
  const unusedPageReason=unusedViewReason||(!unusedPageEligible.length?
    noVerifiedFiles?noVerifiedHint:t("No eligible files on this page.","Trang này chưa có tệp đủ điều kiện."):"");
  const unusedBulkReason=unusedRemovalReason||unusedSelectionReason||(!unusedSelection.rows.length?
    unusedPageReason||t("Select verified unused files to remove them.","Chọn các tệp chưa sử dụng đã xác minh để xóa."):"");
  function formatSelection(items:{bytes:number|null}[]) {
    const unknown=items.filter(item=>item.bytes===null).length;
    return formatBytes(items.reduce((sum,item)=>sum+(item.bytes??0),0))+(unknown?
      t(` plus ${unknown} unknown sizes`,` và ${unknown} tệp chưa rõ dung lượng`):"");
  }
  function countdown(expiry:string|null){
    const minutes=Math.ceil((Date.parse(expiry||"")-now)/60_000);
    if(!Number.isFinite(minutes)||minutes<=0)return t("Restore window ended","Đã hết thời hạn khôi phục");
    const hours=Math.floor(minutes/60),rest=minutes%60;
    return t(`${hours}h ${rest}m to restore`, `Còn ${hours} giờ ${rest} phút để khôi phục`);
  }
  function retentionTime(expiry:string){
    const minutes=Math.max(0,Math.ceil((Date.parse(expiry)-now)/60_000));
    const hours=Math.floor(minutes/60),rest=minutes%60;
    return t(`${hours}h ${rest}m remaining`, `Còn ${hours} giờ ${rest} phút`);
  }

  return <StorageMediaPanel count={unsavedCount} blocked={panelWorking} hidden={!visible} onToggle={event=>{
    if(event.target!==event.currentTarget)return;
    const isOpen=event.currentTarget.open;setOpen(isOpen);
    if(isOpen)setWorker({status:"checking"});
    if(visible&&isOpen&&!flight.current)refreshAfterChange();
  }}>
    <StorageOverview report={report} loading={overviewLoading} formatTime={formatTime} formatBytes={formatBytes}/>
    <StorageAutomaticCleanup policies={report?.cleanupPolicies} loading={overviewLoading} disabled={panelWorking||overviewLoading}
      workerReady={worker?.status==="ready"&&worker.cronConfigured===true}
      workerIssue={worker?.status==="ready"&&!worker.cronConfigured?
        t("The worker’s Cron credential is missing.","Tác vụ dọn tệp thiếu thông tin xác thực Cron."):workerReason}
      onRetry={worker?.status==="unavailable"?()=>{setWorker({status:"checking"});setWorkerAttempt(attempt=>attempt+1);}:undefined}
      onChange={(policy,enabled)=>void setCleanupPolicy(policy,enabled)}/>
    <section className="storage-control-section storage-manual" aria-labelledby={`${id}-manual`}>
      <div className="storage-control-heading">
        <h3 id={`${id}-manual`}>{t("Manual operations","Thao tác thủ công")}</h3>
        <p>{t("Scan results identify possible orphans. A reference check records unused files for retention. Hold for two seconds to confirm a move to Trash or permanent deletion.",
          "Kết quả quét cho biết các tệp nghi không còn tham chiếu. Kiểm tra tham chiếu ghi nhận tệp chưa sử dụng để lưu giữ. Nhấn giữ trong hai giây để xác nhận chuyển vào Thùng rác hoặc xóa vĩnh viễn.")}</p>
      </div>
      <div className="storage-manual-actions">
        <StorageManualButton action="refresh" label={t("Refresh storage statistics","Cập nhật thống kê kho lưu trữ")}
          shortLabel={t("Refresh stats","Cập nhật thống kê")}
          help={t("Refresh current file totals and storage size.","Cập nhật tổng số tệp và dung lượng kho hiện tại.")}
          busy={overviewLoading} disabled={panelWorking||overviewLoading} reasonId={controlHint(refreshReason)} onClick={()=>void manage("overview")}/>
        <StorageManualButton action="scan" label={t("Scan for potential orphans","Quét tìm tệp nghi không còn tham chiếu")}
          shortLabel={t("Scan storage","Quét kho")}
          help={t("Save an inventory snapshot and check the next queued file for Trash eligibility.",
            "Lưu kết quả kiểm kê và kiểm tra tệp tiếp theo trong hàng đợi có đủ điều kiện vào Thùng rác hay không.")}
          busy={busy==="inventory_scan"}
          disabled={!!scanReason} reasonId={controlHint(scanReason)} onClick={()=>void manage("inventory_scan")}/>
        <StorageManualButton action="verify" label={t("Check file references","Kiểm tra tham chiếu tệp")}
          shortLabel={t("Check references","Kiểm tra tham chiếu")}
          help={t("Check saved references and protections in batches. Continue a saved check when one is pending.",
            "Kiểm tra tham chiếu đã lưu và các biện pháp bảo vệ theo từng đợt. Tiếp tục lượt đã lưu nếu đang dở.")}
          busy={checkingUnused} disabled={!!checkFileReferencesReason} reasonId={controlHint(checkFileReferencesReason)} onClick={()=>void verifyUnused()}/>
        <StorageManualButton action="cleanup" label={t("Move verified orphans to Trash","Chuyển tệp thừa đã xác minh vào Thùng rác")}
          shortLabel={t("Move to Trash","Chuyển vào Thùng rác")}
          help={t("Hold to move the eligible file from the last scan. Its recorded restore deadline applies.",
            "Nhấn giữ để chuyển tệp đủ điều kiện từ lần quét gần nhất. Hạn khôi phục đã ghi vẫn áp dụng.")}
          busy={busy==="trash"}
          disabled={!!trashReason} reasonId={controlHint(trashReason)}
          onClick={()=>manage("trash")}/>
      </div>
    </section>
    <MediaVerificationProgress observation={observation} target={observationTarget} checking={checkingUnused}
      loading={observationLoading} issue={observationIssue?mediaMessage(new Error(observationIssue),t):""}
      statusUnavailable={!!observationStatusError} reasonId={controlHint(referenceReason)} pausing={observationPausing} formatTime={formatTime}
      onContinue={()=>void verifyUnused()}
      onPause={()=>{setObservationPausing(true);observationPause.current?.abort("pause_reference_check");}}/>
    {recovery}
    <MediaRemovalProgress run={removalError&&!unfinished?null:displayedRun} state={removalState} clock={processing?runClock:null}
        preparing={preparing&&!unfinished} visible={visible&&open}
        reconciling={busy==="check_receipt"||busy==="cancel_purge"&&removalState!=="cancelled"}
        refreshing={busy==="purge"&&!processing||busy==="cancel_purge"&&removalState==="cancelled"} actionsBusy={panelWorking}
        detailsId={removalDetailsId} resumeReason={bulkActive?"":reviewWorking?verificationReason:resumeReason} message={removalError} formatBytes={formatBytes}
        describeReason={code=>mediaMessage(new Error(code),t)} onStop={()=>{stopRequested.current=true;purgePause.current?.abort();setStopping(true);}}
        onResume={()=>void resumePurge()} onCancel={()=>void cancelPurge()} onCheckReceipt={()=>void checkPendingReceipt()}
        onChooseFiles={()=>void loadPage(displayedRun?.entries[0]?.source?"retention_page":"trash_page")}/>
    {report&&!upgraded&&<p role="status">{upgrade}</p>}
    {latest&&latest!==seen&&<p>{t("Refresh to see files from the most recent listing deletion.","Làm mới để xem tệp của tin vừa xóa.")}</p>}
      <nav className="storage-media-actions storage-media-navigation" aria-label={t("Media lists","Danh sách tệp")}>
        {tabs.map(([kind,label,Icon,help])=>{
          const isOrphan=kind==="orphan_review",pressed=isOrphan?reviewOpen:selected===kind;
          return <MediaActionButton key={kind} icon={Icon} tone={pressed?"primary":"secondary"}
            data-media-page={kind} title={help} aria-pressed={pressed} aria-controls={pressed?mediaListId:undefined}
            disabled={!!busy||reviewWorking||(checkingUnused&&(isOrphan||!isMediaFilePage(kind)))}
            onClick={()=>{if(isOrphan)openReview();else void loadPage(kind);}}><span>{label}</span></MediaActionButton>;
        })}
      </nav>
      {(controlReasons.length>0||progress)&&<div className="storage-media-notices">
        {controlReasons.map(reason=><p key={reason} id={controlHint(reason)} className="storage-media-note"
          role={reason===progress?"status":undefined}>{reason}</p>)}
        {progress&&!controlReasons.includes(progress)&&<p className="storage-media-note"
          role="status" id={`${id}-working`}>{progress}</p>}
      </div>}
      {resultText&&<p className="storage-media-feedback" data-tone="success" role="status">{resultText} {restoredHref&&<a className="text-link" href={restoredHref} target="_blank" rel="noopener noreferrer">{t("Open restored file","Mở tệp đã khôi phục")}</a>}</p>}
      {error&&<p className="storage-media-feedback" data-tone="error" role="alert">{error}</p>}
      {overviewError&&<p className="storage-media-feedback" data-tone="error" role="alert">{t("Inventory overview","Tổng quan kho")} · {overviewError}</p>}
      {reviewOpen&&<StorageOrphanReview id={mediaListId} request={requestMedia} disabled={!!busy||checkingUnused} onStaged={refreshAfterChange}
        onWorkChange={setReviewWorking} scanAt={report?.lastScanAt}/>}
      {selected&&<section className={holdView?"storage-media-list storage-review-panel":"storage-media-list"} id={mediaListId}
        aria-labelledby={mediaListHeadingId} aria-busy={pageLoading||busy===selected||holdView&&busy==="recovery"||undefined}>
        {holdView?<header className="storage-review-heading">
          <h3 id={mediaListHeadingId}>{t("Recovery Hold","Giữ để khôi phục")}</h3>
          <p>{t("Review protected files, release active holds, or reinstate released holds.",
            "Rà soát tệp được bảo vệ, bỏ giữ hoặc khôi phục chế độ giữ.")}</p>
        </header>:<h3 id={mediaListHeadingId}>{tabs.find(([kind])=>kind===selected)?.[1]}</h3>}
        {pageLoading&&!page&&<p role="status">{t("Loading files…","Đang tải tệp…")}</p>}
        {pageError&&<p className="storage-media-feedback" data-tone="error" role="alert">{pageError} {page?.items.length?t("Showing the last loaded files.","Đang hiển thị các tệp đã tải trước đó."):null}</p>}
        {hasFileRows(selected)&&<>
          {!inventoryControls&&<form className="storage-media-search-form" onSubmit={event=>{event.preventDefault();void loadPage(selected,0,retentionInput.trim());}}>
            <MediaSearchField label={t("Listing code, title or filename","Mã, tiêu đề tin đăng hoặc tên tệp")} placeholder={t("Listing code, title or filename","Mã, tiêu đề tin đăng hoặc tên tệp")}
              value={retentionInput} maxLength={120} disabled={!!busy}
              onChange={setRetentionInput} onClear={()=>{setRetentionInput("");void loadPage(selected,0,"");}}/>
            <MediaActionButton type="submit" icon={Search} disabled={!!busy}>{t("Search","Tìm")}</MediaActionButton>
          </form>}
          {(page?.available||holdView)&&<div className="storage-media-filters" role="group"
            aria-label={holdView?t("Filter Recovery Hold","Lọc tệp giữ để khôi phục"):t("File status","Trạng thái tệp")}>
            {!holdView&&<span>{page?.counts?t("All pages","Tất cả trang"):t("This page","Trang này")}</span>}
            {fileFilters.map(filter=><button type="button" key={filter} className="storage-media-filter"
              data-file-filter={filter} disabled={!!busy} aria-pressed={fileFilter===filter} onClick={()=>{
                if(page?.counts||holdView)void loadPage(selected,0,retentionQuery,filter);else setFileFilter(filter);
              }}>
              {fileStatusLabels[filter]} <b>{eligibleCount(countForFilter(filter))}</b>
            </button>)}
          </div>}
          {!holdView&&viewAllowsSelection&&!pageError&&eligibleTotal!==undefined&&eligibleTotal>unusedPageEligible.length&&<p className="storage-media-note">{t(
            `${number.format(eligibleTotal)} files eligible across all pages for this search.`,
            `${number.format(eligibleTotal)} tệp đủ điều kiện trên tất cả các trang của tìm kiếm này.`)}</p>}
          {page?.available&&!holdView&&(!page.counts||viewAllowsSelection||unusedSelection.rows.length>0)&&<MediaSelectionControls title={t("Referenced Unused", "Tệp chưa sử dụng")} count={unusedSelection.rows.length} bytes={unusedSelection.rows.reduce((sum,item)=>sum+(item.bytes??0),0)}
            unknownSizes={unusedSelection.rows.filter(item=>item.bytes===null).length} formatBytes={formatBytes}
            pageCount={unusedPageEligible.length} pageSelected={unusedPageEligible.filter(item=>unusedSelection.has(item.id)).length}
            allReason={allUnusedReason} pageReason={unusedPageReason} clearReason={unusedSelectionReason||(!unusedSelection.rows.length?t("Selection is empty.","Chưa chọn tệp nào."):"")}
            selectAll={()=>void selectAllTargets("unused_listing")} selectPage={()=>unusedSelection.add(unusedPageEligible)}
            clearPage={()=>unusedSelection.remove(unusedPageEligible.map(trashId))} clear={unusedSelection.clear}>
            <MediaDeleteButton disabled={!!unusedBulkReason}
              aria-describedby={unusedBulkReason?`${id}-unused-bulk`:undefined} hasWarning onHold={()=>purgeFiles(unusedSelection.rows)}>{t("Hold to delete selected","Giữ để xóa mục đã chọn")}</MediaDeleteButton>
            {unusedBulkReason&&<small id={`${id}-unused-bulk`} className={noVerifiedFiles&&viewAllowsSelection&&unusedBulkReason===noVerifiedHint?"sr-only":undefined}>{unusedBulkReason}</small>}
          </MediaSelectionControls>}
          {page?.available&&(page.counts||holdView)&&fileFilter!=="released"&&(fileFilter==="recovery"||recoverySelection.rows.length>0)&&
            <MediaSelectionControls title={t("Recovery Hold", "Giữ để khôi phục")} count={recoverySelection.rows.length}
              bytes={recoverySelection.rows.reduce((sum,item)=>sum+(item.bytes??0),0)}
              unknownSizes={recoverySelection.rows.filter(item=>item.bytes===null).length} formatBytes={formatBytes}
              pageCount={recoveryPageTargets.length} pageSelected={recoveryPageTargets.filter(item=>recoverySelection.has(recoveryId(item))).length}
              allReason={recoverySelectionReason||(!countForFilter("recovery")||fileFilter!=="all"&&fileFilter!=="recovery"?
                t("No recovery holds match this view.","Không có tệp đang giữ khớp chế độ xem này."):"")}
              pageReason={recoverySelectionReason||(!recoveryPageTargets.length?t("No recovery holds on this page.","Trang này không có tệp đang giữ."):"")}
              clearReason={recoverySelectionReason||(!recoverySelection.rows.length?noRecoverySelection:"")}
              selectAll={()=>void selectAllRecovery()} selectPage={()=>recoverySelection.add(recoveryPageTargets)}
              clearPage={()=>recoverySelection.remove(recoveryPageTargets.map(recoveryId))} clear={recoverySelection.clear}>
              <HoldToRelease className="storage-media-button" icon={LockKeyholeOpen} disabled={!!recoverySelectionReason||!recoverySelection.rows.length}
                hasWarning onHold={()=>updateRecovery(recoverySelection.rows,false)}/>
              <MediaDeleteButton disabled={!!recoveryDeleteReason||!recoverySelection.rows.length}
                aria-describedby={recoveryDeleteReason?`${id}-recovery-delete`:undefined}
                hasWarning onHold={()=>updateRecovery(recoverySelection.rows,true)}>{t("Hold to release & delete","Giữ để bỏ giữ và xóa")}</MediaDeleteButton>
              {(recoveryDeleteReason||!recoverySelection.rows.length)&&<small id={`${id}-recovery-delete`}>{recoveryDeleteReason||noRecoverySelection}</small>}
            </MediaSelectionControls>}
          {page?.available&&holdView&&fileFilter==="released"&&
            <MediaSelectionControls title={t("Released Hold", "Bỏ Khoá")} count={releasedSelection.rows.length}
              bytes={releasedSelection.rows.reduce((sum,item)=>sum+(item.bytes??0),0)}
              unknownSizes={releasedSelection.rows.filter(item=>item.bytes===null).length} formatBytes={formatBytes}
              pageCount={releasedPageTargets.length} pageSelected={releasedPageTargets.filter(item=>releasedSelection.has(releaseId(item))).length}
              allReason={releasedSelectionReason||(!countForFilter("released")?t("No released holds match this view.","Không có tệp đã bỏ giữ khớp chế độ xem."): "")}
              pageReason={releasedSelectionReason||(!releasedPageTargets.length?t("No released holds on this page.","Trang này không có tệp đã bỏ giữ."): "")}
              clearReason={releasedSelectionReason||(!releasedSelection.rows.length?t("Selection is empty.","Chưa chọn tệp nào."): "")}
              selectAll={()=>void selectAllReleased()} selectPage={()=>releasedSelection.add(releasedPageTargets)}
              clearPage={()=>releasedSelection.remove(releasedPageTargets.map(releaseId))} clear={releasedSelection.clear}>
              <MediaActionButton icon={LockKeyhole} tone="warning" disabled={!!releasedSelectionReason||!releasedSelection.rows.length}
                onClick={()=>void reinstateHolds(releasedSelection.rows)}>{t("Reinstate selected holds","Giữ lại mục đã chọn")}</MediaActionButton>
            </MediaSelectionControls>}
          {!holdView&&noVerifiedFiles&&viewAllowsSelection&&<p className="storage-media-empty" role="status"><FileCheck2 size={18} aria-hidden="true"/>
            <span><strong>{noVerifiedHint}</strong>
              {!retentionQuery&&(fileCounts.awaiting??0)>0&&<small>{t("Run a reference check for the files still awaiting review.","Chạy kiểm tra tham chiếu cho các tệp vẫn đang chờ xem xét.")}</small>}
            </span>
          </p>}
          {!pageError&&page?.available&&!filteredFiles.length&&!(noVerifiedFiles&&viewAllowsSelection)&&<p className="storage-media-empty">
            {holdView?(fileFilter==="released"?t("No released holds match this view.","Không có tệp đã bỏ giữ khớp chế độ xem này."):
              t("No active holds match this view.","Không có tệp đang giữ khớp chế độ xem này.")):
              t("No files match this view.","Không có tệp khớp chế độ xem này.")}
          </p>}
        </>}
        {selected==="trash_page"&&<>
          <div className="storage-media-actions">
            <MediaDeleteButton icon={busy==="run"?LoaderCircle:Trash2} aria-busy={busy==="run"||undefined} aria-describedby={controlHint(runReason)}
              disabled={!!runReason} hasWarning onHold={()=>manage("run")}>{t("Hold to delete expired files","Giữ để xóa tệp hết hạn")}</MediaDeleteButton>
          </div>
          <MediaSearchField label={t("Filter this page by filename","Lọc trang này theo tên tệp")}
            placeholder={t("Filter this page by filename","Lọc trang này theo tên tệp")} value={trashFilter} disabled={!!busy}
            onChange={setTrashFilter} onClear={()=>setTrashFilter("")}/>
          <MediaSelectionControls title={t("Trash", "Thùng rác")} count={trashSelection.rows.length} bytes={trashSelection.rows.reduce((sum,item)=>sum+(item.bytes??0),0)}
            unknownSizes={trashSelection.rows.filter(item=>item.bytes===null).length} formatBytes={formatBytes}
            pageCount={pageEligible.length} pageSelected={pageEligible.filter(item=>trashSelection.has(item.id)).length}
            allReason={allSelectionReason} pageReason={pageSelectionReason} clearReason={selectionReason||(!trashSelection.rows.length?t("Selection is empty.","Chưa chọn tệp nào."):"")}
            selectAll={()=>void selectAllTargets()} selectPage={()=>trashSelection.add(pageEligible)}
            clearPage={()=>trashSelection.remove(pageEligible.map(trashId))} clear={trashSelection.clear}>
            <MediaDeleteButton aria-describedby={bulkReason?`${id}-bulk`:undefined} disabled={!!bulkReason}
              hasWarning onHold={()=>purgeFiles(trashSelection.rows)}>{t("Hold to delete selected","Giữ để xóa mục đã chọn")}</MediaDeleteButton>
            {bulkReason&&<small id={`${id}-bulk`}>{bulkReason}</small>}
          </MediaSelectionControls>
          {!!page?.items.length&&!visibleTrash.length&&<p className="storage-media-empty">{t("No filenames on this page match the filter.","Không có tên tệp trên trang này khớp bộ lọc.")}</p>}
        </>}
        {(pageError||(!page&&!pageLoading))&&<MediaActionButton icon={RefreshCw} disabled={!!busy||pageLoading}
          onClick={()=>void loadPage(selected,offset)}>{t("Refresh this list","Làm mới danh sách này")}</MediaActionButton>}
        {!pageError&&page&&!page.available&&<p>{t("Run a storage scan to load this list.","Hãy quét kho để tải danh sách này.")}</p>}
        {!hasFileRows(selected)&&!pageError&&page?.available&&!page.items.length&&<p className="storage-media-empty">{selected==="trash_page"?t("No files in Trash.","Thùng rác chưa có tệp."):
          selected==="run_page"?t("No cleanup runs recorded.","Chưa ghi nhận lượt dọn tệp."):t("No records on this page.","Trang này không có mục nào.")}</p>}
        {page?.available&&<ul className={holdView?"storage-media-rows storage-review-rows":"storage-media-rows"}>
          {filteredFiles.map(({row,status},index)=>{
            const target=unusedTarget(row.manual_target)?row.manual_target:null;
            const recovery=isRecoveryTarget(row.recovery_target)?row.recovery_target:null;
            const released=isReleasedTarget(row.released_target)?row.released_target:null;
            const checked=released?releasedSelection.has(releaseId(released)):recovery?recoverySelection.has(recoveryId(recovery)):!!target&&unusedSelection.has(target.id);
            const name=row.name.split("/").at(-1)||row.name;
            const title=language==="vi"?row.listing_title_vi||row.listing_title_en:row.listing_title_en||row.listing_title_vi;
            const listing=[row.listing_code,title].filter(Boolean).join(" · ");
            const protection=row.reason==="legacy_lifecycle"&&row.legacy_expiry?
              t("Managed by the File Trash lifecycle","Đang theo quy trình Thùng rác tệp"):reasonLabel(row.reason);
            const removalBlock=recovery?recoveryDeleteReason||(row.saved_reference?reasonLabel("reference"):""):
              target?unusedRemovalReason:inventoryControls||protection;
            const pickReason=released?releasedSelectionReason:recovery?recoverySelectionReason:
              unusedSelectionReason||(checked?"":target?unusedEligibilityReason:removalBlock);
            const hint=`${id}-${row.object_id??index}-file`;
            const removalHint=removalBlock&&removalBlock!==protection?`${hint}-block`:hint;
            if(holdView){
              const item=released??recovery;
              const action=released?<MediaActionButton icon={LockKeyhole} tone="warning" disabled={!!releasedSelectionReason}
                aria-label={t("Reinstate hold for "+name,"Giữ lại "+name)} onClick={()=>void reinstateHolds([released])}>
                {t("Reinstate hold","Giữ lại")}
              </MediaActionButton>:recovery?<HoldToRelease className="storage-media-button" icon={LockKeyholeOpen} disabled={!!recoveryReason}
                iconLabel={t(`Hold to release · ${name}`,`Giữ để bỏ giữ · ${name}`)}
                hasWarning onHold={()=>updateRecovery([recovery],false)}/>:null;
              return <MediaReviewFile key={row.bucket+"/"+row.name} file={{bucket:row.bucket,path:row.name,bytes:row.bytes,listingCode:row.listing_code}}
                status={released?{tone:"released",label:t("Released hold","Đã bỏ giữ")}:{tone:"active",label:t("Active hold","Đang giữ")}}
                id={row.object_id} version={row.object_version??item?.version} checked={checked}
                disabledReason={item?pickReason:t("The current hold identity is unavailable.","Không xác định được tệp đang giữ.")}
                onSelect={value=>{
                  if(released){if(value)releasedSelection.add([released]);else releasedSelection.remove([releaseId(released)]);}
                  else if(recovery){if(value)recoverySelection.add([recovery]);else recoverySelection.remove([recoveryId(recovery)]);}
                }}
                note={released?formatTime(released.releasedAt):recovery?formatTime(recovery.heldAt):undefined} actions={action}
                details={<>
                  <p>{protection}</p>
                  {row.eligible_at&&<p>{t("Eligible from","Đủ điều kiện từ")} {formatTime(row.eligible_at)}</p>}
                  {row.legacy_expiry&&<p>{t("File Trash deadline","Hạn Thùng rác")} {formatTime(row.legacy_expiry)}</p>}
                  {recovery&&<>
                    {removalBlock&&<p id={hint}>{removalBlock}</p>}
                    <MediaDeleteButton disabled={!!removalBlock}
                      aria-describedby={removalBlock?hint:undefined}
                      iconLabel={t("Release hold and permanently delete "+name,"Bỏ giữ và xóa vĩnh viễn "+name)}
                      hasWarning onHold={()=>updateRecovery([recovery],true)}>{t("Hold to release & delete","Giữ để bỏ giữ và xóa")}</MediaDeleteButton>
                  </>}
                </>}/>
            }
            const StatusIcon=statusIcons[status];
            return <li key={row.bucket+"/"+row.name} className="storage-file-row" data-file-status={status} data-selected={checked} data-selectable={!pickReason}>
              <div className="storage-file-info"><strong className="storage-file-name">{name}</strong>
                {listing?<small>{listing}</small>:row.saved_reference!==undefined&&<small>{t("No associated saved listing","Chưa có tin đăng đã lưu liên quan")}</small>}
                <small className="storage-file-meta">{row.bucket} · {row.bytes===null?"—":formatBytes(row.bytes)}</small>
                <span className="storage-file-status" data-file-status={status}><StatusIcon size={14} aria-hidden="true"/>{status==="recovery"?
                  t("Recovery hold","Giữ để khôi phục"):
                  status==="released"?t("Released hold","Đã bỏ giữ"):fileStatusLabels[status]}</span>
                <small id={hint}>{protection}</small>
                {released&&<small>{t("Released","Đã bỏ giữ")} {formatTime(released.releasedAt)}</small>}
                {!released&&removalBlock&&removalBlock!==protection&&<small id={`${hint}-block`}>{removalBlock}</small>}
                {row.eligible_at&&row.reason!=="removing"&&<small className="storage-retention-countdown">{retentionTime(row.eligible_at)} · {t("Eligible from","Đủ điều kiện từ")} {formatTime(row.eligible_at)}</small>}
                {row.legacy_expiry&&<small>{countdown(row.legacy_expiry)} · {formatTime(row.legacy_expiry)}</small>}
                {row.scheduled_eligible&&<small>{t("Eligible for scheduled cleanup","Đủ điều kiện dọn theo lịch")}</small>}
                <div className="storage-file-tools">
                  <MediaFilePreview key={row.object_id+":"+row.object_version} bucket={row.bucket} path={row.name} filename={name}/>
                  <details className="storage-file-detail"><summary><Database size={15} aria-hidden="true"/>{t("File details","Chi tiết tệp")}</summary>
                    <small>{[row.name,row.object_id,row.object_version].filter(Boolean).join(" · ")}</small>
                    <small>{row.saved_reference===true?t("Exact saved reference found","Có tham chiếu chính xác đã lưu"):
                      row.saved_reference===false?t("Exact saved references · none","Tham chiếu chính xác đã lưu · không có"):
                        t("Saved reference status unverified","Chưa xác minh tham chiếu đã lưu")}</small>
                  </details>
                </div>
              </div>
              <div className="storage-media-actions storage-file-actions">
                <label className="storage-file-select"><input type="checkbox" checked={checked} disabled={!!pickReason}
                  aria-describedby={released||recovery?hint:removalHint}
                  aria-label={t(`Select ${name}`,`Chọn ${name}`)} onChange={event=>{if(released){
                    if(event.target.checked)releasedSelection.add([released]);else releasedSelection.remove([releaseId(released)]);
                  }else if(recovery){
                    if(event.target.checked)recoverySelection.add([recovery]);else recoverySelection.remove([recoveryId(recovery)]);
                  }else if(target){
                    if(event.target.checked)unusedSelection.add([target]);else unusedSelection.remove([target.id]);
                  }}}/>{pickReason?t("Unavailable","Không thể chọn"):t("Select","Chọn")}</label>
                {released?<MediaActionButton icon={LockKeyhole} tone="warning" disabled={!!releasedSelectionReason}
                  aria-label={t(`Reinstate hold for ${name}`,`Giữ lại ${name}`)}
                  onClick={()=>void reinstateHolds([released])}>{t("Reinstate hold","Giữ lại")}</MediaActionButton>:
                  recovery?<><HoldToRelease className="storage-media-button" icon={LockKeyholeOpen} disabled={!!recoveryReason}
                  iconLabel={t(`Hold to release · ${name}`,`Giữ để bỏ giữ · ${name}`)}
                  hasWarning onHold={()=>updateRecovery([recovery],false)}/>
                  <MediaDeleteButton disabled={!!removalBlock} aria-describedby={removalHint}
                    iconLabel={t(`Release hold and permanently delete ${name}`,`Bỏ giữ và xóa vĩnh viễn ${name}`)}
                    hasWarning onHold={()=>updateRecovery([recovery],true)}>{t("Hold to release & delete","Giữ để bỏ giữ và xóa")}</MediaDeleteButton>
                </>:row.reason==="owner_hold"&&row.object_id&&row.etag&&row.bytes!==null?
                  <HoldToRelease className="storage-media-button" icon={LockKeyholeOpen} disabled={panelWorking}
                    hasWarning onHold={()=>releaseReviewHold(row)}/>:
                  <MediaDeleteButton
                  iconLabel={t(`Permanently delete ${name}`,`Xóa vĩnh viễn ${name}`)} disabled={!!removalBlock} aria-describedby={removalHint}
                  hasWarning onHold={()=>{if(target)return purgeFiles([target]);}}>{t("Hold to delete","Giữ để xóa")}</MediaDeleteButton>}
              </div>
            </li>;
          })}
          {selected==="removed_page"&&(page.items as RemovedItem[]).map(row=><li key={row.id}>
            <div><strong className="storage-file-name">{row.name.split("/").at(-1)}</strong><small className="storage-file-meta">{row.bucket} · {row.source==="rename"?t("Photo retirement","Ảnh đã ngừng sử dụng"):t("Permanent removal","Đã xóa vĩnh viễn")}</small></div>
            <span>{formatTime(row.removed_at)}</span>
          </li>)}
          {selected==="run_page"&&(page.items as MediaRun[]).map(row=><li key={row.id}>
            <div>
              <time dateTime={row.started_at}>{formatTime(row.started_at)}</time>
              <details className="storage-file-detail">
                <summary>{t("Run details","Chi tiết lượt chạy")}</summary>
                <small>{row.id}</small>
                {row.finished_at&&<small>{t("Finished","Đã kết thúc")} <time dateTime={row.finished_at}>{formatTime(row.finished_at)}</time></small>}
              </details>
            </div>
            <span>{row.finished_at?t(`${row.removed} removed · ${row.failed} failed · ${row.attempted} attempted`,`${row.removed} đã xóa · ${row.failed} lỗi · ${row.attempted} đã xử lý`):
              t("Awaiting confirmation","Đang chờ xác nhận")}</span>
          </li>)}
          {selected==="trash_page"&&visibleTrash.map(item=>{
            const reason=busy?progress:verificationReason||restoreReason(item),hint=`${id}-${item.id}`,earlyReason=purgeReason(item),earlyHint=`${hint}-early`;
            const name=item.name.split("/").at(-1),checked=trashSelection.has(item.id);
            const pickReason=selectionReason||(checked?"":removalReason||bulkSetup||earlyReason);
            const deleteReason=manualRemovalReason||earlyReason;
            const restoreHint=busy?(controlReasons.includes(progress)?controlHint(progress):`${id}-working`):
              item.id===pendingFile?.id?removalDetailsId:hint;
            const deleteHint=manualRemovalReason?(manualRemovalReason===pendingRequestReason?removalDetailsId:`${id}-bulk`):
              deleteReason===reason?restoreHint:earlyHint;
            const held=item.purge_block&&["owner_hold","recovery_hold","file_trash_test","editing_session"].includes(item.purge_block);
            return <li key={item.id} className="storage-file-row" data-selected={checked} data-selectable={!pickReason}>
              <div className="storage-file-info"><strong className="storage-file-name">{name}</strong>
                <small className="storage-file-meta">{item.bucket} · {item.bytes==null?"—":formatBytes(item.bytes)}</small>
                <small>{countdown(item.expires_at)} · {formatTime(item.expires_at)}</small>
                {reason&&restoreHint===hint&&<small id={hint}>{reason}</small>}
                {earlyReason&&earlyReason!==reason&&(!manualRemovalReason||held)&&<small id={earlyHint}>{earlyReason}</small>}
              </div>
              <div className="storage-media-actions storage-file-actions">
                <label className="storage-file-select">
                  <input type="checkbox" checked={checked} disabled={!!pickReason} aria-label={t(`Select ${name}`,`Chọn ${name}`)}
                    aria-describedby={pickReason&&pickReason===earlyReason?(earlyReason===reason?restoreHint:earlyHint):undefined}
                    onChange={event=>{if(!event.target.checked)trashSelection.remove([item.id]);else if(isTrashTarget(item))trashSelection.add([item]);}}/>
                  {pickReason?t("Unavailable","Không thể chọn"):t("Select","Chọn")}
                </label>
                <span tabIndex={reason?0:undefined} aria-describedby={reason?restoreHint:undefined}>
                  <MediaActionButton icon={ArchiveRestore} disabled={!!reason}
                    aria-describedby={reason?restoreHint:undefined} onClick={()=>void manage("restore",item)}>{item.restore_mode==="file"?t("Keep file","Giữ tệp"):t("Restore","Khôi phục")}</MediaActionButton>
                </span>
                <span tabIndex={deleteReason?0:undefined} aria-describedby={deleteReason?deleteHint:undefined}>
                  <MediaDeleteButton disabled={!!deleteReason}
                    hasWarning onHold={()=>{if(isTrashTarget(item))return purgeFiles([item]);}}>{t("Hold to delete","Giữ để xóa")}</MediaDeleteButton>
                </span>
              </div>
            </li>;
          })}
        </ul>}
        {page&&(offset>0||page.hasMore)&&<nav className="storage-media-actions storage-media-pagination" aria-label={t("Pages for this list","Các trang của danh sách này")}>
          <MediaActionButton icon={ChevronLeft} disabled={!!busy||offset===0} onClick={()=>void loadPage(selected,offset-pageSize)}>{t("Previous","Trước")}</MediaActionButton>
          <span>{t("Page","Trang")} {Math.floor(offset/pageSize)+1}</span>
          <MediaActionButton icon={ChevronRight} disabled={!!busy||!page.hasMore} onClick={()=>void loadPage(selected,offset+pageSize)}>{t("Next","Tiếp")}</MediaActionButton>
        </nav>}
      </section>}
    <StorageCleanupFlow/>
  </StorageMediaPanel>;
}
