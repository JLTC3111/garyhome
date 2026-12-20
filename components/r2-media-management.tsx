'use client';

import {useEffect,useState} from 'react';
import {ArchiveRestore,Database,RefreshCw} from 'lucide-react';
import {browserBackendConfig} from '@/lib/browser-client';
import {useSite} from './site-context';

type Inventory={
  buckets:{bucket:string;objects:number;bytes:number;missing:number;unreferenced:number}[];
  scans:{bucket:string;completedAt:string|null}[];
  recovery:{id:string;object_key:string;source_bucket:string;state:string;expires_at:string|null;trash_etag:string|null;registered:boolean;permanent_requested:boolean}[];
  recoveryCount:number;missingRegistered:number;missingItems:{bucket:string;key:string;listingId:string}[];review:{bucket:string;key:string;bytes:number}[];
};

export function R2MediaManagement({onRestored}:{onRestored:()=>void}){
  const {client,editorTask,t,language,staffRole,notice}=useSite();
  const config=browserBackendConfig(client)?.listingPhotoStorage;
  const enabled=staffRole==='owner'&&config?.configured&&!!config.lifecycle;
  const [open,setOpen]=useState(false),[data,setData]=useState<Inventory|null>(null),[offset,setOffset]=useState(0);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function call<T>(payload:Record<string,unknown>){
    return editorTask(async(db,signal)=>{
      const {data:session}=await db.auth.getSession();
      if(!session.session?.access_token)throw new Error('session_expired');
      const response=await fetch('/api/admin/r2-media',{method:'POST',signal,headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.session.access_token}`},body:JSON.stringify(payload)});
      if(!response.ok)throw new Error('r2_media_unavailable');
      return await response.json() as T;
    },58000);
  }
  async function refresh(page=offset){
    const result=await call<Inventory>({action:'overview',offset:page});setData(result);setOffset(page);
  }
  async function operation(action:'refresh'|'reconcile'|'restore',id?:string,page=offset){
    if(busy)return;
    setBusy(true);setError('');
    try{
      if(action==='reconcile')await call({action});
      if(action==='restore'){
        const result=await call<{restored:boolean;photoRecovery:boolean}>({action,id});
        if(result.restored){onRestored();notice(result.photoRecovery?t('R2 media restored. Recovered listing photos are available in gallery recovery.','Đã khôi phục tệp R2. Ảnh tin đăng có trong phần khôi phục bộ ảnh.'):t('R2 object restored to its source bucket.','Đã khôi phục tệp R2 về kho ban đầu.'));}
        else notice(t('R2 media restoration is queued.','Tệp R2 đang chờ khôi phục.'),'warning');
      }
      await refresh(page);
    }catch{setError(t('Couldn’t load or update R2 storage. Try again.','Không thể tải hoặc cập nhật kho R2. Hãy thử lại.'));}
    finally{setBusy(false);}
  }
  useEffect(()=>{if(open&&enabled&&!data&&!busy&&!error)void operation('refresh');},[open,enabled,data,busy,error]);
  if(!enabled)return null;
  const size=(bytes:number)=>new Intl.NumberFormat(language==='vi'?'vi-VN':'en',{maximumFractionDigits:2}).format(bytes/1024/1024)+' MiB';
  const date=(value:string|null|undefined)=>value?new Date(value).toLocaleString(language==='vi'?'vi-VN':'en'):'—';
  const stateLabel=(state:string)=>({queued:t('Queued','Đang chờ'),copied:t('Copied, awaiting removal','Đã sao chép, chờ xóa'),trashed:t('Scheduled for deletion','Chờ xóa vĩnh viễn'),restoring:t('Restoring','Đang khôi phục'),review:t('Needs review','Cần xem xét')}[state]||state);
  return <details className="admin-panel" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="editor-section-title"><Database size={18} aria-hidden="true"/> {t('R2 storage management','Quản lý kho R2')}</summary>
    <div className="admin-table-tools"><div className="form-info">{t('Published, draft and abandoned media inventory. The scheduled worker reconciles objects automatically.','Kiểm kê tệp đã xuất bản, bản nháp và tệp bỏ quên. Tác vụ định kỳ tự động đối soát tệp.')}</div>
      <button type="button" className="button button-outline button-small" disabled={busy} onClick={()=>void operation('refresh')}><RefreshCw size={14}/> {t('Refresh','Làm mới')}</button>
      <button type="button" className="button button-outline button-small" disabled={busy} onClick={()=>void operation('reconcile')}>{t('Run R2 reconciliation','Đối soát R2')}</button>
    </div>
    {busy&&<p role="status" className="form-info">{t('Checking storage…','Đang kiểm tra kho…')}</p>}
    {error&&<p role="alert" className="form-error">{error}</p>}
    {data&&<>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>{t('Bucket','Kho')}</th><th>{t('Objects','Tệp')}</th><th>{t('Storage','Dung lượng')}</th><th>{t('Unreferenced','Chưa tham chiếu')}</th><th>{t('Last completed scan','Lần kiểm tra hoàn tất')}</th></tr></thead><tbody>
        {[config.bucket,config.lifecycle!.draftBucket,config.lifecycle!.deletionBucket].map(bucket=>{const stats=data.buckets.find(row=>row.bucket===bucket);return <tr key={bucket}><td>{bucket}</td><td>{stats?.objects??0}</td><td>{size(stats?.bytes??0)}</td><td>{stats?.unreferenced??0}</td><td>{date(data.scans.find(row=>row.bucket===bucket)?.completedAt)}</td></tr>;})}
      </tbody></table></div>
      <p className="form-info">{t(`Missing registered media: ${data.missingRegistered}. Recovery queue: ${data.recoveryCount}.`,`Tệp đã đăng ký bị thiếu: ${data.missingRegistered}. Hàng đợi khôi phục: ${data.recoveryCount}.`)}</p>
      {data.recovery.length>0&&<><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>{t('File','Tệp')}</th><th>{t('Status','Trạng thái')}</th><th>{t('Deletion due','Hạn xóa')}</th><th>{t('Actions','Thao tác')}</th></tr></thead><tbody>{data.recovery.map(row=><tr key={row.id}><td title={row.object_key}>{row.object_key.split('/').at(-1)}<br/><small>{row.source_bucket}</small></td><td>{stateLabel(row.state)}</td><td>{date(row.expires_at)}</td><td>{!row.permanent_requested&&(row.state==='trashed'||row.state==='review'&&row.trash_etag)&&<button type="button" className="button button-outline button-small" disabled={busy} onClick={()=>void operation('restore',row.id)}><ArchiveRestore size={15}/> {t('Restore','Khôi phục')}</button>}</td></tr>)}</tbody></table></div>
        {data.recoveryCount>30&&<div className="admin-table-tools"><button type="button" className="button button-outline button-small" disabled={busy||offset===0} onClick={()=>void operation('refresh',undefined,Math.max(0,offset-30))}>{t('Previous','Trước')}</button><button type="button" className="button button-outline button-small" disabled={busy||offset+30>=data.recoveryCount} onClick={()=>void operation('refresh',undefined,offset+30)}>{t('Next','Tiếp')}</button></div>}</>}
      {data.missingItems?.length>0&&<details><summary>{t('Missing registered objects','Tệp đã đăng ký bị thiếu')}</summary><ul>{data.missingItems.map(row=><li key={`${row.bucket}/${row.key}`}>{row.bucket}/{row.key}</li>)}</ul></details>}
      {data.review.length>0&&<details><summary>{t('Unrecognized objects for review','Tệp chưa xác định cần xem xét')}</summary><ul>{data.review.map(row=><li key={`${row.bucket}/${row.key}`}>{row.bucket}/{row.key} · {size(row.bytes)}</li>)}</ul></details>}
    </>}
  </details>;
}
