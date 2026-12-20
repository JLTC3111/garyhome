'use client';

import {useEffect,useRef,useState} from 'react';
import {ArchiveRestore,ChevronDown,Database,ExternalLink,History,ListTree,Search,ShieldAlert,TriangleAlert} from 'lucide-react';
import {browserBackendConfig} from '@/lib/browser-client';
import {useSite} from './site-context';
import {StorageManualButton} from './storage-media-controls';
import {MediaActionButton,MediaDeleteButton,MediaSearchField} from './media-selection';

type Inventory={
  buckets:{bucket:string;objects:number;bytes:number;missing:number;unreferenced:number}[];
  scans:{bucket:string;completedAt:string|null;scanning:boolean;failedAt:string|null}[];
  recoveryCount:number;missingRegistered:number;
  schedule:{scheduleActive:boolean;schedule:string|null;timeZone:string|null;nextRunAt:string|null}|null;
};
type View='inventory'|'recovery'|'missing'|'review'|'history';
type Filter='all'|'published'|'drafts'|'deletion';
type CatalogueQuery={view:View;filter:Filter;query:string;offset:number};
type Row={
  bucket:string;key:string;bytes:number|null;original_filename:string|null;listing_id:string|null;
  listing_code:string|null;title_en:string|null;title_vi:string|null;status:string;timestamp:string|null;expires_at:string|null;
  recovery_id:string|null;can_restore:boolean;can_purge:boolean;can_preview:boolean;
};
type Page={total:number;items:Row[]};
const initialQuery:CatalogueQuery={view:'inventory',filter:'all',query:'',offset:0};
const pageSize=30;

export function R2MediaManagement({onRestored}:{onRestored:()=>void}){
  const {client,editorTask,t,language,staffRole,notice}=useSite();
  const config=browserBackendConfig(client)?.listingPhotoStorage;
  const enabled=staffRole==='owner'&&config?.configured&&!!config.lifecycle;
  const [open,setOpen]=useState(false),[data,setData]=useState<Inventory|null>(null);
  const [page,setPage]=useState<Page|null>(null),[selection,setSelection]=useState(initialQuery),[search,setSearch]=useState('');
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[feedback,setFeedback]=useState('');
  const [link,setLink]=useState<{row:string;url:string;inline:boolean}|null>(null);
  const lock=useRef(false);
  const number=new Intl.NumberFormat(language==='vi'?'vi-VN':'en');
  const size=(bytes:number|null)=>bytes===null?'—':bytes<1024?number.format(bytes)+' B':
    new Intl.NumberFormat(language==='vi'?'vi-VN':'en',{maximumFractionDigits:2}).format(bytes/(bytes<1024*1024?1024:1024*1024))+(bytes<1024*1024?' KiB':' MiB');
  const date=(value:string|null|undefined)=>value?new Date(value).toLocaleString(language==='vi'?'vi-VN':'en'):'—';
  const rowId=(row:Row)=>JSON.stringify([row.bucket,row.key,row.recovery_id,row.status,row.can_preview]);

  async function call<T>(payload:Record<string,unknown>){
    return editorTask(async(db,signal)=>{
      const {data:session}=await db.auth.getSession();
      if(!session.session?.access_token)throw new Error('session_expired');
      const response=await fetch('/api/admin/r2-media',{method:'POST',signal,headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.session.access_token}`},body:JSON.stringify(payload)});
      const result=await response.json() as {error?:string};
      if(!response.ok)throw new Error(result?.error==='r2_media_migration_required'?'r2_media_migration_required':'r2_media_unavailable');
      return result as T;
    },58000);
  }
  async function loadPage(next:CatalogueQuery){
    const result=await call<Page>({action:'page',...next});
    if(next.offset>0&&result.total<=next.offset){
      const offset=Math.max(0,Math.floor((result.total-1)/pageSize)*pageSize);
      const adjusted={...next,offset};
      setPage(await call<Page>({action:'page',...adjusted}));setSelection(adjusted);
    }else{setPage(result);setSelection(next);}
  }
  async function operation(action:'refresh'|'page'|'scan'|'reconcile'|'restore'|'purge'|'object_link',next=selection,row?:Row){
    if(lock.current)return;
    lock.current=true;setBusy(action);setError('');setFeedback('');setLink(null);
    try{
      if(action==='object_link'&&row){
        const result=await call<{url:string;inline:boolean}>({action,source:row.bucket,key:row.key});
        setLink({row:rowId(row),url:result.url,inline:result.inline});return;
      }
      if(action==='scan'||action==='reconcile'){
        const result=await call<{failures?:unknown[];scanFailures?:unknown[]}>({action});
        const failures=result.failures??result.scanFailures??[];
        setFeedback(failures.length?t('Some buckets could not be scanned. Check their status and retry.','Không thể kiểm tra một số kho. Hãy xem trạng thái và thử lại.'):
          t('Storage check processed. Recent scans are reused, and large inventories continue on subsequent scans.','Đã xử lý yêu cầu kiểm tra. Kết quả gần đây được sử dụng lại, kho lớn sẽ tiếp tục được kiểm tra trong các lần sau.'));
      }
      if(action==='restore'&&row?.recovery_id){
        const result=await call<{restored:boolean;photoRecovery:boolean}>({action,id:row.recovery_id});
        if(result.restored){onRestored();notice(result.photoRecovery?t('R2 media restored. Recovered listing photos are available in gallery recovery.','Đã khôi phục tệp R2. Ảnh tin đăng có trong phần khôi phục bộ ảnh.'):t('R2 object restored to its source bucket.','Đã khôi phục tệp R2 về kho ban đầu.'));}
        else notice(t('R2 media restoration is queued.','Tệp R2 đang chờ khôi phục.'),'warning');
      }
      if(action==='purge'&&row?.recovery_id){
        const result=await call<{removed:boolean}>({action,id:row.recovery_id,confirm:true});
        setFeedback(result.removed?t('Object permanently deleted.','Đã xóa tệp vĩnh viễn.'):t('Permanent deletion queued.','Đã đưa tệp vào hàng đợi xóa vĩnh viễn.'));
      }
      if(action!=='page'){
        const result=await call<Inventory>({action:'overview'});
        setData(result);
      }
      await loadPage(next);
    }catch(e){
      setError(e instanceof Error&&e.message==='r2_media_migration_required'?
        t('Apply the pending R2 media management migration to enable this interface.','Áp dụng bản cập nhật cơ sở dữ liệu quản lý R2 để sử dụng giao diện này.'):
        t('Couldn’t load or update R2 storage. Try again.','Không thể tải hoặc cập nhật kho R2. Hãy thử lại.'));
    }finally{lock.current=false;setBusy('');}
  }
  useEffect(()=>{if(open&&enabled&&!page&&!busy&&!error)void operation('refresh');},[open,enabled,page,busy,error]);
  if(!enabled)return null;
  const buckets=[
    {id:config.bucket,filter:'published' as const,title:t('Published media','Tệp đã xuất bản')},
    {id:config.lifecycle!.draftBucket,filter:'drafts' as const,title:t('Draft media','Tệp bản nháp')},
    {id:config.lifecycle!.deletionBucket,filter:'deletion' as const,title:t('Scheduled for deletion','Chờ xóa vĩnh viễn')}
  ];
  const views=[{id:'inventory' as const,label:t('All objects','Tất cả tệp'),icon:ListTree},
    {id:'recovery' as const,label:t('Recovery queue','Hàng đợi khôi phục'),icon:ArchiveRestore},
    {id:'missing' as const,label:t('Missing media','Tệp bị thiếu'),icon:TriangleAlert},
    {id:'review' as const,label:t('Needs review','Cần xem xét'),icon:ShieldAlert},
    {id:'history' as const,label:t('Removal history','Lịch sử xóa'),icon:History}];
  const statuses:Record<string,string>={queued:t('Queued','Đang chờ'),copied:t('Copied, awaiting removal','Đã sao chép, chờ xóa'),
    trashed:t('Scheduled for deletion','Chờ xóa vĩnh viễn'),trash:t('Scheduled for deletion','Chờ xóa vĩnh viễn'),
    restoring:t('Restoring','Đang khôi phục'),review:t('Needs review','Cần xem xét'),registered:t('Registered','Đã đăng ký'),
    draft:t('Private draft','Bản nháp riêng tư'),uploading:t('Uploading','Đang tải lên'),observed:t('Observed','Đã kiểm kê'),
    unreferenced:t('Unreferenced','Chưa tham chiếu'),missing:t('Missing','Bị thiếu'),retired:t('Retired','Đã ngừng sử dụng'),
    deleting:t('Deletion queued','Đang chờ xóa'),restored:t('Restored','Đã khôi phục'),purged:t('Permanently deleted','Đã xóa vĩnh viễn'),
    permanently_deleted:t('Permanently deleted','Đã xóa vĩnh viễn')};
  const complete=data&&buckets.every(bucket=>data.scans.some(scan=>scan.bucket===bucket.id&&scan.completedAt));
  const observed=data?.buckets.reduce((total,bucket)=>total+bucket.objects,0)??0;
  const bytes=data?.buckets.reduce((total,bucket)=>total+bucket.bytes,0)??0;
  const disabled=!!busy;
  function select(next:Partial<CatalogueQuery>){void operation('page',{...selection,...next,offset:0});}
  return <details className="admin-panel storage-media r2-media-management" open={open} onToggle={event=>{setOpen(event.currentTarget.open);if(!event.currentTarget.open)setLink(null);}}>
    <summary className="storage-media-heading"><Database size={22} aria-hidden="true"/><span>{t('R2 Storage & Media Management','Quản lý kho lưu trữ R2')}</span><ChevronDown size={20} aria-hidden="true"/></summary>
    <div className="storage-media-body" aria-busy={disabled||undefined}>
      <section className="storage-overview" aria-label={t('R2 storage overview','Tổng quan kho R2')}>
        <dl className="storage-overview-primary">
          <div><dt>{t('Observed objects','Tệp đã kiểm kê')}</dt><dd>{data?number.format(observed):'—'}</dd></div>
          <div><dt>{t('Observed storage','Dung lượng đã kiểm kê')}</dt><dd>{data?size(bytes):'—'}</dd></div>
          <div><dt>{t('Recovery queue','Hàng đợi khôi phục')}</dt><dd>{data?number.format(data.recoveryCount):'—'}</dd></div>
          <div><dt>{t('Missing registered media','Tệp đăng ký bị thiếu')}</dt><dd>{complete?number.format(data.missingRegistered):'—'}</dd></div>
        </dl>
        <div className="r2-bucket-cards">
          {buckets.map(bucket=>{
            const stats=data?.buckets.find(item=>item.bucket===bucket.id),scan=data?.scans.find(item=>item.bucket===bucket.id);
            return <section className="storage-control-section" key={bucket.id}>
              <header className="storage-control-heading"><h3>{bucket.title}</h3><small>{bucket.id}</small></header>
              <dl className="storage-overview-statlines">
                <div><dt>{t('Objects','Tệp')}</dt><dd>{stats||scan?.completedAt?number.format(stats?.objects??0):'—'}</dd></div>
                <div><dt>{t('Storage','Dung lượng')}</dt><dd>{stats||scan?.completedAt?size(stats?.bytes??0):'—'}</dd></div>
                <div><dt>{t('Unreferenced','Chưa tham chiếu')}</dt><dd>{stats||scan?.completedAt?number.format(stats?.unreferenced??0):'—'}</dd></div>
              </dl>
              <small>{t('Last completed scan','Lần kiểm tra hoàn tất')} · {date(scan?.completedAt)}</small>
              <span className="storage-file-status" data-file-status={scan?.failedAt?'awaiting':scan?.completedAt?'verified':'awaiting'}>
                {scan?.failedAt?t('Scan failed','Kiểm tra thất bại'):scan?.scanning?t('Scan in progress','Đang kiểm tra'):scan?.completedAt?t('Scan complete','Đã kiểm tra'):t('Not scanned yet','Chưa kiểm tra')}
              </span>
            </section>;
          })}
        </div>
        <section className="storage-control-section">
          <header className="storage-control-heading"><h3>{t('Automatic cleanup','Dọn dẹp tự động')}</h3></header>
          <dl className="storage-overview-statlines">
            <div><dt>{t('Abandoned media retention','Lưu giữ tệp bỏ quên')}</dt><dd>{t('7 days','7 ngày')}</dd></div>
            <div><dt>{t('Recovery window','Thời hạn khôi phục')}</dt><dd>{t('7 days','7 ngày')}</dd></div>
            <div><dt>{t('Scheduled worker','Tác vụ định kỳ')}</dt><dd>{data?.schedule?data.schedule.scheduleActive?t('Active','Đang hoạt động'):t('Inactive','Không hoạt động'):'—'}</dd></div>
            {data?.schedule?.nextRunAt&&<div><dt>{t('Next run','Lần chạy tiếp theo')}</dt><dd>{date(data.schedule.nextRunAt)}</dd></div>}
          </dl>
          <p>{t('Removing an R2 listing or its saved media permanently deletes the associated R2 objects. Abandoned files enter the recovery queue after the retention period.','Xóa tin đăng R2 hoặc tệp đã lưu sẽ xóa vĩnh viễn các tệp R2 liên quan. Tệp bỏ quên vào hàng đợi khôi phục sau thời hạn lưu giữ.')}</p>
          <div className="storage-manual-actions">
            <StorageManualButton action="refresh" label={t('Refresh report','Làm mới báo cáo')} shortLabel={t('Refresh','Làm mới')} help={t('Reload the saved inventory and recovery queue.','Tải lại kết quả kiểm kê và hàng đợi khôi phục.')} busy={busy==='refresh'} disabled={disabled} onClick={()=>operation('refresh')}/>
            <StorageManualButton action="scan" label={t('Scan R2 buckets','Kiểm tra kho R2')} shortLabel={t('Scan','Kiểm tra')} help={t('Inspect bucket objects without deleting files.','Kiểm kê tệp trong kho.')} busy={busy==='scan'} disabled={disabled} onClick={()=>operation('scan')}/>
            <StorageManualButton action="cleanup" label={t('Run R2 reconciliation','Đối soát R2')} shortLabel={t('Reconcile','Đối soát')} help={t('Hold to process abandoned media and expired recovery files.','Nhấn giữ để xử lý tệp bỏ quên và tệp hết hạn khôi phục.')} busy={busy==='reconcile'} disabled={disabled} onClick={()=>operation('reconcile')}/>
          </div>
        </section>
      </section>
      {busy&&<p role="status" className="storage-media-feedback">{t('Working on R2 storage…','Đang xử lý kho R2…')}</p>}
      {error&&<p role="alert" className="storage-media-feedback" data-tone="error">{error}</p>}
      {feedback&&<p role="status" className="storage-media-feedback">{feedback}</p>}
      <nav className="storage-media-actions storage-media-navigation" aria-label={t('R2 media views','Các chế độ xem tệp R2')}>
        {views.map(view=><MediaActionButton icon={view.icon} tone={selection.view===view.id?'primary':'secondary'} key={view.id} disabled={disabled} aria-pressed={selection.view===view.id} onClick={()=>select({view:view.id})}>{view.label}</MediaActionButton>)}
      </nav>
      <div className="storage-media-filters">
        {([{filter:'all' as const,title:t('All buckets','Tất cả kho')},...buckets]).map(bucket=><button type="button" className="storage-media-filter" key={bucket.filter} disabled={disabled} aria-pressed={selection.filter===bucket.filter} onClick={()=>select({filter:bucket.filter})}>{bucket.title}</button>)}
      </div>
      <form className="storage-media-search-form" onSubmit={event=>{event.preventDefault();select({query:search.trim()});}}>
        <MediaSearchField label={t('Search R2 media','Tìm tệp R2')} placeholder={t('Filename, key or listing…','Tên tệp, đường dẫn hoặc tin đăng…')} value={search} maxLength={200} disabled={disabled} onChange={setSearch} canClear={!!selection.query} onClear={()=>{setSearch('');select({query:''});}}/>
        <MediaActionButton icon={Search} type="submit" disabled={disabled}>{t('Search','Tìm kiếm')}</MediaActionButton>
      </form>
      {page&&<>
        <p className="storage-media-summary">{number.format(page.total)} {t('results','kết quả')}</p>
        {page.items.length===0?<p className="storage-media-empty">{t('No matching media objects.','Không có tệp phù hợp.')}</p>:
          <ul className="storage-media-rows">{page.items.map(row=>{
            const listing=(language==='vi'?row.title_vi:row.title_en)||row.title_en||row.title_vi;
            const key=rowId(row);
            return <li className="storage-file-row" key={key}>
              <div className="storage-file-info">
                <span className="storage-file-name">{row.original_filename||row.key.split('/').at(-1)}</span>
                {listing&&<small>{[row.listing_code,listing].filter(Boolean).join(' · ')}</small>}
                <small>{row.bucket} · {size(row.bytes)}</small>
                <span className="storage-file-status" data-file-status={row.status==='registered'||row.status==='restored'?'verified':row.status==='review'||row.status==='missing'?'awaiting':'released'}>{statuses[row.status]||row.status}</span>
                {row.expires_at&&<small>{t('Deletion due','Hạn xóa')} · {date(row.expires_at)}</small>}
                {row.timestamp&&<small>{date(row.timestamp)}</small>}
                <details className="storage-file-detail"><summary>{t('Object key','Đường dẫn tệp')}</summary><small>{row.key}</small></details>
              </div>
              <div className="storage-media-actions storage-file-actions">
                {row.can_preview&&<MediaActionButton icon={ExternalLink} disabled={disabled} onClick={()=>void operation('object_link',selection,row)}>{t('Inspect file','Kiểm tra tệp')}</MediaActionButton>}
                {row.can_restore&&<MediaActionButton icon={ArchiveRestore} tone="primary" disabled={disabled} onClick={()=>void operation('restore',selection,row)}>{t('Restore','Khôi phục')}</MediaActionButton>}
                {row.can_purge&&<MediaDeleteButton disabled={disabled} onHold={()=>operation('purge',selection,row)}>{t('Delete permanently','Xóa vĩnh viễn')}</MediaDeleteButton>}
                {link?.row===key&&<a className="button button-outline button-small" href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{link.inline?t('Open file (5 min)','Mở tệp (5 phút)'):t('Download (5 min)','Tải xuống (5 phút)')}</a>}
              </div>
            </li>;
          })}</ul>}
        {page.total>pageSize&&<div className="storage-media-actions storage-media-pagination">
          <button type="button" className="storage-media-filter" disabled={disabled||selection.offset===0} onClick={()=>void operation('page',{...selection,offset:Math.max(0,selection.offset-pageSize)})}>{t('Previous','Trước')}</button>
          <span>{number.format(selection.offset+1)}–{number.format(Math.min(selection.offset+pageSize,page.total))} / {number.format(page.total)}</span>
          <button type="button" className="storage-media-filter" disabled={disabled||selection.offset+pageSize>=page.total} onClick={()=>void operation('page',{...selection,offset:selection.offset+pageSize})}>{t('Next','Tiếp')}</button>
        </div>}
      </>}
    </div>
  </details>;
}
