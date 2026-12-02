"use client";

import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {ChevronLeft,ChevronRight,FileCheck,RefreshCw,Search,Shield,Trash2} from "lucide-react";
import {mediaBatchSize} from "@/lib/home-media-trash";
import {MediaReviewFile,reviewFilename} from "./media-review-file";
import {MediaActionButton,MediaSearchField,MediaSelectionControls,useMediaSelection} from "./media-selection";
import {useSite} from "./site-context";

type ReviewRequest = <T>(payload:Record<string,unknown>)=>Promise<T>;
type Status = "unchecked"|"verified"|"attention";
type Filter = "all"|Status;
type Row = {
  bucket:string;key:string;filename?:string|null;mime?:string|null;objectId:string|null;version:string|null;etag:string|null;
  bytes:number|null;listingCode?:string|null;listingStatus?:string|null;reason:string;status:Status;
  checkable:boolean;checkedAt?:string|null;
};
type Page = {items:Row[];available:boolean;hasMore:boolean;counts?:Record<Filter,number>;scannedAt?:string|null;eligible?:number};
type LoadedPage = {key:string;requestId:string;search:string;data:Page};
type Progress = {kind:"check"|"trash";done:number;total:number};
type Evidence = {row:Row;backupSha256:string;evidenceRef:string};
const filters:Filter[]=["all","unchecked","verified","attention"];
const pageSize=30;
const manifestSize=1000;
const filePath=(row:Row)=>row.bucket+"/"+row.key;
const identity=(row:Row)=>({bucket:row.bucket,key:row.key,objectId:row.objectId,version:row.version,etag:row.etag,bytes:row.bytes});
const rowId=(row:Row)=>JSON.stringify(identity(row));
const hasIdentity=(row:Row)=>Boolean(row.objectId&&row.version&&row.etag&&row.bytes!==null);
const canCheck=(row:Row)=>row.checkable&&hasIdentity(row);
const canSelect=(row:Row)=>canCheck(row)&&row.status!=="attention";
const canTrash=(row:Row)=>canCheck(row)&&row.status==="verified";
const protectedReasons=new Set(["owner_hold","recovery_hold","file_trash_test","upload","rename","tracked","scope_retention"]);
const issueCode=(issue:unknown)=>issue instanceof Error?(issue.name==="RequestTimeoutError"?"inventory_timeout":issue.message):"unavailable";
const accountIssue=(issue:string)=>issue==="forbidden"||issue==="session_expired";
const readName=(row:Row)=>reviewFilename({path:row.key,filename:row.filename});

function validSelection(value:unknown):value is Row {
  if(!value||typeof value!=="object")return false;
  const row=value as Row;
  return (row.bucket==="property-media"||row.bucket==="listing-videos")&&typeof row.key==="string"&&typeof row.objectId==="string"&&
    typeof row.version==="string"&&typeof row.etag==="string"&&Number.isSafeInteger(row.bytes)&&(row.bytes??-1)>=0&&
    (row.status?row.checkable===true:row.reason==="potential"||row.reason==="verified");
}

// Older browser selections contain the same exact identity but have no check result.
function normalizeSelection(row:Row) {
  return row.status?row:{...row,status:"unchecked" as const,checkable:row.reason==="potential"||row.reason==="verified"};
}

export function StorageOrphanReview({id,request,disabled,onStaged,onWorkChange,scanAt,filterRequest}:{
  id?:string;request:ReviewRequest;disabled:boolean;onStaged:()=>void;onWorkChange?:(working:boolean)=>void;
  scanAt?:string|null; filterRequest?:{verified:true}|null;
}) {
  const {t,language,user}=useSite();
  const heading=useId(),checkHint=useId(),trashHint=useId(),evidenceHeading=useId();
  const [query,setQuery]=useState(""),[search,setSearch]=useState(""),[filter,setFilter]=useState<Filter>(filterRequest?"verified":"all");
  const [appliedFilterRequest,setAppliedFilterRequest]=useState(filterRequest);
  const [offset,setOffset]=useState(0),[revision,setRevision]=useState(0);
  const [loaded,setLoaded]=useState<LoadedPage|null>(null),[failedRead,setFailedRead]=useState<{requestId:string;code:string}|null>(null);
  const [issue,setIssue]=useState(""),[feedback,setFeedback]=useState("");
  const selection=useMediaSelection("gary-home:media:"+(user?.id??"")+":orphan-selection",rowId,validSelection);
  const [working,setWorking]=useState(false),[selecting,setSelecting]=useState(false),[progress,setProgress]=useState<Progress|null>(null);
  const [checkQueue,setCheckQueue]=useState<Row[]>([]),[trashRows,setTrashRows]=useState<Row[]>([]);
  const active=useRef(true),flight=useRef(false),evidenceRegion=useRef<HTMLElement>(null),title=useRef<HTMLHeadingElement>(null);
  if(filterRequest!==appliedFilterRequest){
    setAppliedFilterRequest(filterRequest);
    if(filterRequest){setFilter("verified");setOffset(0);}
  }
  const requestKey=JSON.stringify([search,filter,offset]);
  const requestId=JSON.stringify([requestKey,revision,scanAt]);
  const readError=failedRead?.requestId===requestId?failedRead.code:"";
  const loading=loaded?.requestId!==requestId&&!readError;
  const page=loaded?.key===requestKey?loaded.data:null;
  const counts=loaded?.search===search?loaded.data.counts:undefined;
  const block=disabled||working||loading||!!readError||!page?.available;
  const locale=language==="vi"?"vi-VN":"en";
  const number=new Intl.NumberFormat(locale);
  const size=new Intl.NumberFormat(locale,{style:"unit",unit:"megabyte",maximumFractionDigits:3});
  const date=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"});
  const formatBytes=(bytes:number)=>bytes>0&&bytes<1000?number.format(bytes)+" B":size.format(bytes/1_000_000);
  const labels:Record<Filter,string>={
    all:t("All files","Tất cả tệp"),unchecked:t("Unverified","Chưa xác minh"),
    verified:t("Verified unused","Đã xác minh chưa sử dụng"),attention:t("Ambiguous","Chưa rõ"),
  };
  const awaiting=t("Awaiting verification","Chờ xác minh");
  const needsAttention=t("Needs attention","Cần xem xét");

  function explanation(code:string) {
    switch(code){
      case "listing": case "scope_retention":return t("Managed by the listing media policy.","Được quản lý theo chính sách tệp tin đăng.");
      case "owner_hold":return t("An Owner placed this file on hold.","Chủ sở hữu đã giữ tệp này.");
      case "recovery_hold":return t("Protected by Recovery Hold.","Được giữ để khôi phục.");
      case "file_trash_test":return t("Protected File Trash test file.","Tệp thử Thùng rác đang được bảo vệ.");
      case "upload":return t("The file has an active upload.","Tệp đang được tải lên.");
      case "rename":return t("Protected by a rename record.","Được bảo vệ bởi hồ sơ đổi tên.");
      case "reference": case "filename_match":return t("A saved link or filename may refer to this file.","Một liên kết hoặc tên tệp đã lưu có thể tham chiếu đến tệp này.");
      case "tracked":return t("This file is already tracked by another media workflow.","Tệp đã được theo dõi trong quy trình quản lý tệp khác.");
      case "video_review":return t("This historical video requires a separate custody review.","Video cũ này cần kiểm tra nguồn riêng.");
      case "identity": case "manifest_changed":return t("File identity changed or is incomplete. Refresh or scan again.","Định danh tệp đã thay đổi hoặc chưa đủ. Hãy làm mới hoặc quét lại.");
      case "review":return t("An earlier review still needs resolution.","Lượt rà soát trước chưa được giải quyết.");
      case "evidence_required":return t("Usage check found no references. Moving to Trash requires a verified backup and independent custody evidence.","Kiểm tra không tìm thấy tham chiếu. Cần bản sao đã xác minh và bằng chứng nguồn độc lập để chuyển vào Thùng rác.");
      case "inventory_timeout":return t("The request timed out. Try again shortly.","Yêu cầu đã quá hạn. Vui lòng thử lại sau.");
      case "media_busy":return t("Media is being updated. Refresh before trying again.","Tệp đang được cập nhật. Hãy làm mới trước khi thử lại.");
      case "invalid_manifest":return t("Check the file identity and backup evidence.","Kiểm tra định danh tệp và bằng chứng sao lưu.");
      case "scan_required":return t("Run a storage scan to find files for review.","Hãy quét kho để tìm tệp cần rà soát.");
      case "orphan_review_setup":return t("The Orphan Review database update is required.","Cần cập nhật cơ sở dữ liệu cho mục Rà soát tệp thừa.");
      case "forbidden":return t("Only the protected Gary Home Owner can review these files.","Chỉ Chủ sở hữu Gary Home được bảo vệ mới có thể rà soát các tệp này.");
      case "session_expired":return t("Sign in again to continue.","Đăng nhập lại để tiếp tục.");
      case "potential":return t("Usage has not been checked for this file.","Chưa kiểm tra việc sử dụng tệp này.");
      default:return t("The request could not be confirmed. Refresh and try again.","Chưa xác nhận được yêu cầu. Hãy làm mới rồi thử lại.");
    }
  }

  useEffect(()=>{
    active.current=true;
    return ()=>{active.current=false;};
  },[]);
  useEffect(()=>{
    if(filterRequest)title.current?.focus();
  },[filterRequest]);
  useEffect(()=>{
    let current=true;
    void request<Page>({action:"orphan_page",offset,query:search,filter}).then(result=>{
      if(!current)return;
      if(!Array.isArray(result.items)||result.available&&!result.counts)throw new Error("orphan_review_setup");
      if(result.available&&offset>0&&!result.items.length){setOffset(0);return;}
      setFailedRead(null);
      setLoaded({key:requestKey,requestId,search,data:result});
      const visible=new Map(result.items.map(row=>[filePath(row),row]));
      selection.reconcile(saved=>{
        const live=visible.get(filePath(saved));
        return !live?saved:rowId(live)===rowId(saved)&&canSelect(live)?live:null;
      });
    }).catch(error=>{if(current)setFailedRead({requestId,code:issueCode(error)});});
    return ()=>{current=false;};
    // Selection updates target the current store for this account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[request,requestId,requestKey,offset,search,filter]);
  useEffect(()=>{
    if(trashRows.length)evidenceRegion.current?.focus();
  },[trashRows.length]);

  function start() {
    flight.current=true;setWorking(true);setIssue("");setFeedback("");
    onWorkChange?.(true);
  }

  function finish() {
    flight.current=false;
    if(!active.current)return;
    setWorking(false);setProgress(null);onWorkChange?.(false);
  }

  function reload() {setRevision(value=>value+1);}

  function removeSelection(row:Row) {
    const key=rowId(row);
    selection.remove([key]);
    setCheckQueue(previous=>previous.filter(item=>rowId(item)!==key));
  }

  async function selectAll() {
    if(block||flight.current||!selection.ready)return;
    start();setSelecting(true);
    try{
      const matching:Row[]=[];
      for(let at=0;active.current;at+=manifestSize){
        const result=await request<Page>({action:"orphan_manifest",query:search,filter,offset:at});
        if(!result.available)throw new Error("scan_required");
        if(!Array.isArray(result.items))throw new Error("orphan_review_setup");
        matching.push(...result.items.filter(canSelect));
        if(!result.hasMore||!result.items.length)break;
      }
      if(active.current)selection.add(matching);
    }catch(error){if(active.current)setIssue(issueCode(error));}
    finally{if(active.current)setSelecting(false);finish();}
  }

  function showCheck(row:Row,result:string,checkedAt:string) {
    const status:Status=result==="evidence_required"?"verified":"attention";
    const key=rowId(row);
    const updated={...row,status,reason:result,checkedAt,
      checkable:["evidence_required","reference","filename_match"].includes(result)};
    if(canSelect(updated))selection.reconcile(saved=>rowId(saved)===key?updated:saved);
    else removeSelection(row);
    setLoaded(previous=>previous?{...previous,data:{...previous.data,items:previous.data.items.map(item=>rowId(item)===key?updated:item)}}:previous);
  }

  async function checkUsage(rows:Row[],bulk=false) {
    if(block||flight.current||!rows.length)return;
    const batch=rows.slice(0,mediaBatchSize);
    start();setProgress({kind:"check",done:0,total:batch.length});
    let completed=0,attempted=0,firstIssue="";
    try{
      for(const row of batch){
        if(!active.current)break;
        attempted++;
        try{
          const result=await request<{result:string;checkedAt:string}>({action:"orphan_verify",...identity(row)});
          if(!active.current)break;
          if(!result.result||!result.checkedAt)throw new Error("orphan_review_setup");
          showCheck(row,result.result,result.checkedAt);
          completed++;
        }catch(error){
          firstIssue||=issueCode(error);
          if(!active.current)break;
          if(issueCode(error)==="manifest_changed")removeSelection(row);
          if(accountIssue(issueCode(error)))break;
        }
        setProgress({kind:"check",done:attempted,total:batch.length});
      }
      if(active.current){
        if(bulk)setCheckQueue(rows.slice(attempted));
        if(completed)setFeedback(t("Checked "+completed+" of "+attempted+" files.","Đã kiểm tra "+completed+"/"+attempted+" tệp."));
        if(firstIssue)setIssue(firstIssue);
        reload();
      }
    }finally{finish();}
  }

  async function placeHold(row:Row) {
    if(block||flight.current)return;
    if(!window.confirm(t("Place this file on hold to protect it from cleanup?","Đặt chế độ giữ để bảo vệ tệp này khỏi dọn dẹp?")))return;
    start();
    try{
      const result=await request<{held:boolean}>({action:"orphan_hold",...identity(row),confirm:true});
      if(!active.current)return;
      if(result.held!==true)throw new Error("unavailable");
      removeSelection(row);
      setFeedback(t("File protected. Review or release it under Total Files.","Đã bảo vệ tệp. Xem hoặc bỏ bảo vệ trong Tất cả tệp."));
      reload();onStaged();
    }catch(error){if(active.current)setIssue(issueCode(error));}
    finally{finish();}
  }

  function prepareTrash(rows:Row[]) {
    if(block||flight.current||trashRows.length)return;
    setTrashRows(rows.slice(0,mediaBatchSize));
    setIssue("");setFeedback("");
  }

  async function moveToTrash(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(block||flight.current||!trashRows.length)return;
    const fields=new FormData(event.currentTarget);
    const entries:Evidence[]=trashRows.map((row,index)=>({row,
      backupSha256:String(fields.get("sha-"+index)??"").trim().toLowerCase(),
      evidenceRef:String(fields.get("evidence-"+index)??"").trim(),
    }));
    if(entries.some(entry=>!/^[0-9a-f]{64}$/.test(entry.backupSha256)||entry.evidenceRef.length<3||entry.evidenceRef.length>240)){
      setIssue("invalid_manifest");return;
    }
    const count=entries.length;
    if(!window.confirm(t("Move "+count+" verified files to File Trash for 48 hours? Confirm the backup and custody evidence for each file.",
      "Chuyển "+count+" tệp đã xác minh vào Thùng rác trong 48 giờ? Hãy xác nhận bản sao và bằng chứng nguồn của từng tệp.")))return;
    start();setProgress({kind:"trash",done:0,total:count});
    let firstIssue="",attempted=0,moved=0;
    const settled=new Set<string>();
    try{
      for(const {row,...proof} of entries){
        if(!active.current)break;
        attempted++;
        try{
          const result=await request<{id:string;expiresAt:string}>({action:"orphan_enroll",...identity(row),...proof,confirm:true});
          if(!active.current)break;
          if(!result.id||!result.expiresAt)throw new Error("unavailable");
          moved++;settled.add(rowId(row));removeSelection(row);
        }catch(error){
          const code=issueCode(error);
          firstIssue||=code;
          if(!active.current)break;
          if(code==="manifest_changed"){settled.add(rowId(row));removeSelection(row);}
          if(accountIssue(code))break;
        }
        setProgress({kind:"trash",done:attempted,total:count});
      }
      if(active.current){
        setTrashRows(previous=>previous.filter(row=>!settled.has(rowId(row))));
        if(firstIssue)setIssue(firstIssue);
        if(moved){
          setFeedback(t("Moved "+moved+" files to Trash. The 48-hour restore window has started.","Đã chuyển "+moved+" tệp vào Thùng rác. Thời hạn khôi phục 48 giờ đã bắt đầu."));
          onStaged();
        }
        reload();
      }
    }finally{finish();}
  }

  const rows=page?.items??[];
  const pageEligible=rows.filter(canSelect);
  const selected=selection.rows.map(normalizeSelection).filter(canSelect);
  const trashEligible=selected.filter(canTrash);
  const selectedIds=new Set(selected.map(rowId));
  const remaining=checkQueue.filter(row=>selectedIds.has(rowId(row)));
  const blockedReason=!selection.ready?t("Loading saved selection…","Đang tải lựa chọn đã lưu…"):
    readError?explanation(readError):working||loading||disabled?t("Wait for the current request.","Hãy chờ yêu cầu hiện tại."):
      !page?.available?explanation("scan_required"):"";
  const noEligible=t("No eligible files match this view.","Không có tệp đủ điều kiện trong chế độ xem này.");
  const checkReason=blockedReason||(!selected.length?t("Select files to check usage.","Chọn tệp để kiểm tra việc sử dụng."):"");
  const trashReason=blockedReason||(trashRows.length?t("Finish or cancel the open evidence form.","Hoàn tất hoặc hủy biểu mẫu bằng chứng đang mở."):"")||(!trashEligible.length?t("Select at least one verified unused file.","Chọn ít nhất một tệp đã xác minh chưa sử dụng."):"");

  function submitSearch(value:string) {
    setSearch(value);setOffset(0);setIssue("");reload();
  }

  return <section id={id} className="storage-media-list storage-review-panel" aria-labelledby={heading} aria-busy={loading||working||undefined}>
    <header className="storage-review-heading">
      <h3 id={heading} ref={title} tabIndex={-1}>{t("Orphan Review","Rà soát tệp thừa")}</h3>
      <p>{t("Review historical files without confirmed references.","Rà soát các tệp cũ chưa có tham chiếu được xác nhận.")}</p>
    </header>
    <dl className="storage-review-stats">
      {filters.slice(1).map(status=><div key={status} data-tone={status}>
        <dt>{status==="unchecked"?awaiting:status==="attention"?needsAttention:labels[status]}</dt><dd>{counts?number.format(counts[status]):"—"}</dd>
      </div>)}
    </dl>
    <p className="storage-media-note">{t("Counts cover all pages for this search, based on the last scan and saved usage checks.",
      "Số lượng tính trên mọi trang của lượt tìm kiếm, dựa trên lần quét gần nhất và kết quả kiểm tra đã lưu.")}{page?.scannedAt&&<>
        {" "}{t("Last scan","Lần quét gần nhất")} <time dateTime={page.scannedAt}>{date.format(new Date(page.scannedAt))}</time>
      </>}</p>
    <form className="storage-media-search-form" role="search" aria-label={t("Search Orphan Review","Tìm tệp cần rà soát")}
      onSubmit={event=>{event.preventDefault();if(!working&&!disabled)submitSearch(query.trim());}}>
      <MediaSearchField label={t("Filename or listing code","Tên tệp hoặc mã tin đăng")}
        placeholder={t("Search by filename or listing code","Tìm theo tên tệp hoặc mã tin đăng")} value={query}
        maxLength={120} disabled={working||disabled} canClear={!!search} onChange={setQuery}
        onClear={()=>{setQuery("");if(search)submitSearch("");}}/>
      <MediaActionButton type="submit" icon={Search} disabled={working||disabled}>{t("Search","Tìm")}</MediaActionButton>
    </form>
    <div className="storage-media-filters storage-review-filters" role="group" aria-label={t("Filter Orphan Review","Lọc tệp cần rà soát")}>
      {filters.map(value=><button type="button" key={value} className="storage-media-filter" data-orphan-filter={value}
        aria-pressed={value===filter} disabled={working||disabled} onClick={()=>{setFilter(value);setOffset(0);setIssue("");}}>
        {labels[value]} <b>{counts?number.format(counts[value]):"—"}</b>
      </button>)}
    </div>
    <MediaSelectionControls count={selected.length} bytes={selected.reduce((sum,row)=>sum+(row.bytes??0),0)} unknownSizes={0}
      pageCount={pageEligible.length} pageSelected={pageEligible.filter(row=>selection.has(rowId(row))).length}
      formatBytes={formatBytes} allReason={blockedReason||(!page?.eligible?noEligible:"")}
      pageReason={blockedReason||(!pageEligible.length?t("No eligible files on this page.","Trang này không có tệp đủ điều kiện."):"")}
      clearReason={!selection.ready||working?blockedReason:!selection.rows.length?t("Selection is empty.","Chưa chọn tệp nào."):""}
      selectAll={()=>void selectAll()} selectPage={()=>selection.add(pageEligible)}
      clearPage={()=>selection.remove(pageEligible.map(rowId))} clear={()=>{selection.clear();setCheckQueue([]);}}>
      <div className="storage-media-actions">
        <MediaActionButton icon={FileCheck} tone="primary" pending={progress?.kind==="check"} disabled={!!checkReason}
          aria-describedby={checkReason?checkHint:undefined} onClick={()=>void checkUsage(remaining.length?remaining:selected,true)}>
          {remaining.length?t("Continue verification ("+number.format(remaining.length)+")","Xác minh tiếp ("+number.format(remaining.length)+")"):
            t("Verify selected","Xác minh tệp đã chọn")}
        </MediaActionButton>
        <MediaActionButton icon={Trash2} tone="warning" pending={progress?.kind==="trash"} disabled={!!trashReason}
          aria-describedby={trashHint} onClick={()=>prepareTrash(trashEligible)}>{t("Move verified files to Trash","Chuyển tệp đã xác minh vào Thùng rác")}</MediaActionButton>
      </div>
      {checkReason&&<small id={checkHint}>{checkReason}</small>}
      <small id={trashHint}>{trashReason||t(number.format(trashEligible.length)+" selected files can enter Trash with evidence.",
        number.format(trashEligible.length)+" tệp đã chọn có thể vào Thùng rác khi có bằng chứng.")}</small>
    </MediaSelectionControls>
    {loading&&<p role="status">{t("Loading review files…","Đang tải tệp cần rà soát…")}</p>}
    {selecting&&<p role="status">{t("Selecting eligible files across pages…","Đang chọn tệp đủ điều kiện trên mọi trang…")}</p>}
    {progress&&<p role="status" className="storage-media-note">{progress.kind==="check"?
      t("Checked "+progress.done+" of "+progress.total+" in this batch…","Đã kiểm tra "+progress.done+"/"+progress.total+" tệp trong đợt này…"):
      t("Processed "+progress.done+" of "+progress.total+" in this batch…","Đã xử lý "+progress.done+"/"+progress.total+" tệp trong đợt này…")}</p>}
    {feedback&&<p className="storage-media-feedback" data-tone="success" role="status">{feedback}</p>}
    {issue&&<p className="storage-media-feedback" data-tone="error" role="alert">{explanation(issue)}</p>}
    {readError&&<>
      <p className="storage-media-feedback" data-tone="error" role="alert">{explanation(readError)}</p>
      <MediaActionButton icon={RefreshCw} disabled={working||disabled} onClick={reload}>{t("Refresh this list","Làm mới danh sách này")}</MediaActionButton>
    </>}
    {trashRows.length>0&&<section className="storage-review-evidence" ref={evidenceRegion} tabIndex={-1} aria-labelledby={evidenceHeading}>
      <h4 id={evidenceHeading}>{t("Backup and custody evidence","Bằng chứng sao lưu và nguồn tệp")}</h4>
      <p>{t("Record a verified local backup checksum and an independent custody record for each file. Files stay recoverable in Trash for 48 hours.",
        "Ghi mã kiểm tra bản sao cục bộ đã xác minh và hồ sơ nguồn độc lập cho từng tệp. Có thể khôi phục tệp trong Thùng rác trong 48 giờ.")}</p>
      {trashEligible.length>trashRows.length&&<p>{t("This batch contains up to "+mediaBatchSize+" files. You can continue with the remaining selection afterward.",
        "Mỗi đợt có tối đa "+mediaBatchSize+" tệp. Bạn có thể tiếp tục với các tệp đã chọn còn lại sau đó.")}</p>}
      <form onSubmit={event=>void moveToTrash(event)}>
        {trashRows.map((row,index)=><fieldset key={rowId(row)} disabled={working||disabled}>
          <legend>{readName(row)}</legend>
          <label>{t("Backup SHA-256","SHA-256 bản sao")}<input name={"sha-"+index} required pattern="[0-9a-fA-F]{64}" maxLength={64}/></label>
          <label>{t("Custody evidence reference","Tham chiếu bằng chứng nguồn")}<input name={"evidence-"+index} required minLength={3} maxLength={240}/></label>
        </fieldset>)}
        <div className="storage-media-actions">
          <MediaActionButton type="submit" icon={Trash2} tone="warning" disabled={block}>{t("Confirm move to Trash","Xác nhận chuyển vào Thùng rác")}</MediaActionButton>
          <button type="button" className="text-link" disabled={working} onClick={()=>setTrashRows([])}>{t("Cancel","Hủy")}</button>
        </div>
      </form>
    </section>}
    {!loading&&page&&!page.available&&<p className="storage-media-empty">{explanation("scan_required")}</p>}
    {!loading&&page?.available&&!rows.length&&!readError&&<p className="storage-media-empty">{t("No review files match this view.","Không có tệp cần rà soát khớp chế độ xem này.")}</p>}
    {rows.length>0&&<ul className="storage-media-rows storage-review-rows">
      {rows.map(row=>{
        const key=rowId(row),checked=selection.has(key),checkable=canCheck(row),protectedFile=protectedReasons.has(row.reason);
        const ambiguous=row.reason==="reference"||row.reason==="filename_match";
        const status=protectedFile?t("Protected","Được bảo vệ"):ambiguous?t("Ambiguous reference","Tham chiếu chưa rõ"):
          row.status==="unchecked"?awaiting:row.status==="attention"?needsAttention:labels.verified;
        const name=readName(row);
        const hold=<MediaActionButton icon={Shield} disabled={block}
          aria-label={t("Place "+name+" on hold","Đặt chế độ giữ cho "+name)} onClick={()=>void placeHold(row)}>
          {t("Place on hold","Đặt chế độ giữ")}
        </MediaActionButton>;
        const check=<MediaActionButton icon={FileCheck} disabled={block} aria-label={t("Verify "+name,"Xác minh "+name)}
          onClick={()=>void checkUsage([row])}>{t("Verify","Xác minh")}</MediaActionButton>;
        return <MediaReviewFile key={key} file={{bucket:row.bucket,path:row.key,filename:row.filename,mime:row.mime,bytes:row.bytes,listingCode:row.listingCode}}
          status={{tone:protectedFile?"active":row.status,label:status}} checked={checked} inspect={row.status==="attention"&&!protectedFile}
          onSelect={value=>{if(value)selection.add([row]);else removeSelection(row);}}
          disabledReason={blockedReason||(!canSelect(row)?explanation(row.reason):"")}
          id={row.objectId} version={row.version} etag={row.etag}
          note={row.status==="attention"&&!ambiguous?explanation(row.reason):undefined}
          actions={row.status==="unchecked"&&checkable?check:canTrash(row)?
            <MediaActionButton icon={Trash2} tone="warning" disabled={block||trashRows.length>0}
              aria-label={t("Move to Trash · "+name,"Chuyển vào Thùng rác · "+name)}
              onClick={()=>prepareTrash([row])}>{t("Move to Trash","Chuyển vào Thùng rác")}</MediaActionButton>:null}
          details={<>
            <p>{explanation(row.reason)}</p>
            {row.checkedAt&&<p>{t("Last usage check","Kiểm tra sử dụng gần nhất")} <time dateTime={row.checkedAt}>{date.format(new Date(row.checkedAt))}</time></p>}
            <div className="storage-media-actions">{row.status!=="unchecked"&&checkable&&check}{!protectedFile&&hasIdentity(row)&&hold}</div>
          </>}/>
      })}
    </ul>}
    {page&&(offset>0||page.hasMore)&&<nav className="storage-media-actions storage-media-pagination" aria-label={t("Orphan Review pages","Trang rà soát tệp thừa")}>
      <MediaActionButton icon={ChevronLeft} disabled={block||offset===0} onClick={()=>setOffset(offset-pageSize)}>{t("Previous","Trước")}</MediaActionButton>
      <span>{t("Page","Trang")} {number.format(Math.floor(offset/pageSize)+1)}</span>
      <MediaActionButton icon={ChevronRight} disabled={block||!page.hasMore} onClick={()=>setOffset(offset+pageSize)}>{t("Next","Tiếp")}</MediaActionButton>
    </nav>}
  </section>;
}
