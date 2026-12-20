import { StorageOperationError, storageRef } from './index.mjs';
import { removeVerified } from './r2-listing-cleanup.mjs';

const missing = error => error instanceof StorageOperationError && error.code === 'not_found';
const conflict = error => error instanceof StorageOperationError && error.code === 'conflict';
const mismatch = () => Object.assign(new StorageOperationError('invalid_response'),{identityMismatch:true});
const ref = (bucket,key) => storageRef('r2',bucket,key);
const asHex = bytes => Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');

async function statOrMissing(storage,object) {
  try {return await storage.stat(object);}
  catch(error) {if(missing(error))return null;throw error;}
}

async function verify(storage,object,expected,signal) {
  const info=await statOrMissing(storage,object);
  if(!info)return null;
  if(expected.bytes!=null&&info.sizeBytes!==expected.bytes||expected.mime&&info.contentType!==expected.mime||
      expected.etag&&info.etag!==expected.etag)throw mismatch();
  if(expected.sha256){
    // Registered listing photos are bounded by the existing upload limit.
    if(info.sizeBytes>500000)throw mismatch();
    const bytes=await new Response(await storage.download(object,{signal})).arrayBuffer();
    if(bytes.byteLength!==info.sizeBytes||asHex(await crypto.subtle.digest('SHA-256',bytes))!==expected.sha256)throw mismatch();
  }
  return info;
}

// Copy with immutable destination keys. On a lost response, accept the copy
// only after a fresh authenticated verification of the exact expected bytes.
export async function verifiedR2Copy(storage,source,destination,expected,signal,options={}) {
  signal.throwIfAborted();
  const sourceInfo=await verify(storage,source,expected,signal);
  if(!sourceInfo)throw new StorageOperationError('not_found');
  const derived={bytes:sourceInfo.sizeBytes,mime:sourceInfo.contentType,...(expected.sha256?{sha256:expected.sha256}:{etag:sourceInfo.etag})};
  const existing=await verify(storage,destination,derived,signal);
  if(existing)return existing;
  let receipt;
  try {receipt=await storage.copy(source,destination,{sourceEtag:sourceInfo.etag,...options});}
  catch(error) {if(!conflict(error)&&error.code!=='provider_error'&&error.code!=='invalid_response')throw error;}
  const actual=await verify(storage,destination,{...derived,...(!expected.sha256&&receipt?.etag?{etag:receipt.etag}:{})},signal);
  if(!actual)throw new StorageOperationError('provider_error');
  return actual;
}

const expectedPhoto = p => ({bytes:p.bytes,mime:p.mime_type,sha256:p.sha256});
const expectedRecovery = r => ({bytes:r.expected_bytes,mime:r.mime_type,sha256:r.expected_sha256,etag:r.expected_sha256?undefined:r.expected_etag});
const expectedTrash = r => ({bytes:r.trash_bytes,etag:r.trash_etag,sha256:r.expected_sha256});

async function copyTasks(context) {
  const {storage,bucket,publicOrigin,lifecycle,rpc,signal}=context;
  const items=await rpc('copy_tasks',{p_bucket:bucket,p_origin:publicOrigin,p_draft:lifecycle.draftBucket});
  let removed=0;
  for(const p of items){
    if(signal.aborted)break;
    let ok=false;
    try {
      const source=ref(p.kind==='draft'?p.draft_bucket:bucket,p.object_key);
      const retained=ref(p.kind==='draft'?bucket:p.draft_bucket,p.object_key);
      // Never remove the only verified copy of a media object.
      if(await verify(storage,retained,expectedPhoto(p),signal))ok=await removeVerified(storage,source);
      if(ok)removed++;
    }catch{/* Keep original and retry later. */}
    await rpc('copy_settle',{p_bucket:bucket,p_key:p.object_key,p_token:p.publish_token,p_kind:p.kind,p_ok:ok});
  }
  return removed;
}

async function recoveryJob(context,item) {
  const {storage,rpc,signal}=context;
  const args={p_id:item.id,p_lease:item.lease};
  const advance=(action,extras={})=>rpc('recovery_advance',{...args,p_action:action,...extras});
  const allowed=()=>rpc('recovery_allowed',args);
  const source=ref(item.source_bucket,item.object_key),trash=ref(item.deletion_bucket,item.trash_key),publicCopy=ref(item.bucket,item.object_key);
  const extraPublic=item.registered&&item.source_bucket!==item.bucket;
  let state=item.state;
  try {
    signal.throwIfAborted();
    if(state==='queued'||state==='copied'){
      if(!await allowed()){await advance('review');return 'review';}
      if(state==='queued'){
        const expected=expectedRecovery(item);
        let from=source;
        let sourceInfo=await verify(storage,source,expected,signal);
        if(!sourceInfo&&extraPublic){from=publicCopy;sourceInfo=await verify(storage,publicCopy,expected,signal);}
        let copy;
        if(sourceInfo)copy=await verifiedR2Copy(storage,from,trash,expected,signal);
        else {
          copy=await verify(storage,trash,expected,signal);
          if(!copy)return await allowed()&&await advance('purged')?'purged':'pending';
          if(!expected.sha256&&!expected.etag){await advance('review');return 'review';}
        }
        if(!await advance('copied',{p_etag:copy.etag,p_bytes:copy.sizeBytes}))return 'pending';
        item={...item,trash_etag:copy.etag,trash_bytes:copy.sizeBytes};state='copied';
      }
      if(!await verify(storage,trash,expectedTrash(item),signal)||!await allowed()){await advance('review');return 'review';}
      const sourceInfo=await verify(storage,source,expectedRecovery(item),signal);
      if(sourceInfo&&!await removeVerified(storage,source))return 'pending';
      if(extraPublic){
        const publicInfo=await verify(storage,publicCopy,expectedRecovery(item),signal);
        if(publicInfo&&!await removeVerified(storage,publicCopy))return 'pending';
      }
      return await advance('trashed')?'trashed':'pending';
    }
    if(state==='trashed'){
      const retained=await verify(storage,trash,expectedTrash(item),signal);
      if(!await allowed()){await advance('review');return 'review';}
      return (!retained||await removeVerified(storage,trash))&&await advance('purged')?'purged':'pending';
    }
    if(state==='restoring'){
      // Review may have interrupted a move before creating any trash copy. An
      // intact source (including an acknowledged-loss restore) can be released
      // after checking its original immutable identity.
      const retained=await verify(storage,source,expectedRecovery(item),signal);
      const verified=retained??(item.trash_etag?await verifiedR2Copy(storage,trash,source,expectedTrash(item),signal):null);
      if(!verified){await advance('review');return 'review';}
      if(!await advance('restored'))return 'pending';
      state='restored';
    }
    if(state==='restored'){
      const retained=await verify(storage,source,{bytes:item.trash_bytes??item.expected_bytes,mime:item.mime_type,sha256:item.expected_sha256,etag:item.expected_sha256?undefined:item.trash_etag??item.expected_etag},signal);
      if(!retained)return 'pending';
      const redundant=await verify(storage,trash,item.trash_etag?expectedTrash(item):{bytes:retained.sizeBytes,sha256:item.expected_sha256,etag:item.expected_sha256?undefined:retained.etag},signal);
      return (!redundant||await removeVerified(storage,trash))&&await advance('finish_restore')?'restored':'pending';
    }
    return 'pending';
  }catch(error){
    // Identity mismatches are held for review. Transport errors remain queued.
    if(error?.identityMismatch&&state!=='restored'){
      await advance('review').catch(()=>false);return 'review';
    }
    return 'pending';
  }finally{await advance('release').catch(()=>false);}
}

export async function runR2Recovery(context,id=null){
  const {bucket,publicOrigin,rpc,signal}=context;
  const jobs=await rpc('recovery_claim',{p_bucket:bucket,p_origin:publicOrigin,p_id:id});
  const results=[];
  for(const item of jobs){if(signal.aborted)break;results.push({id:item.id,state:await recoveryJob(context,item)});}
  return results;
}

export async function scanR2Inventory(context){
  const {storage,bucket,lifecycle,rpc,signal}=context;
  if(!storage.list)return {observed:0,failures:[]};
  let observed=0;const failures=[];
  for(const source of [bucket,lifecycle.draftBucket,lifecycle.deletionBucket]){
    if(signal.aborted)break;
    let cursor;
    try {
      cursor=await rpc('inventory_cursor',{p_bucket:bucket,p_source:source});
      for(let page=0;cursor&&page<4&&!signal.aborted;page++){
        const result=await storage.list(source,{cursor:cursor.cursor??undefined,limit:100});
        const accepted=await rpc('inventory_page',{p_bucket:bucket,p_source:source,p_cycle:cursor.cycle,p_cursor:cursor.cursor,p_next:result.cursor,p_items:result.items});
        if(!accepted)break;
        observed+=result.items.length;
        cursor=result.cursor?{cycle:cursor.cycle,cursor:result.cursor}:null;
      }
    }catch(error){
      const reason=error instanceof StorageOperationError?error.code:'inventory_unavailable';
      failures.push({bucket:source,reason});
      if(cursor)await rpc('inventory_failure',{p_bucket:bucket,p_source:source,p_cycle:cursor.cycle,p_cursor:cursor.cursor,
        p_reason:reason,p_reset:!!cursor.cursor&&error instanceof StorageOperationError&&error.status===400}).catch(()=>null);
    }
  }
  return {observed,failures};
}

export async function runR2Lifecycle(context){
  const {bucket,publicOrigin,lifecycle,rpc,signal}=context;
  if(!lifecycle||signal.aborted)return undefined;
  // Prioritize durable deletion/recovery work. Inventory can continue next run.
  const recovered=await runR2Recovery(context);
  const redundant=signal.aborted?0:await copyTasks(context);
  const scan=signal.aborted?{observed:0,failures:[]}:await scanR2Inventory(context);
  const scheduled=signal.aborted?0:await rpc('schedule_abandoned',{p_bucket:bucket,p_origin:publicOrigin,p_draft:lifecycle.draftBucket,p_deletion:lifecycle.deletionBucket});
  const newWork=signal.aborted?[]:await runR2Recovery(context);
  return {recovery:[...recovered,...newWork],redundant,observed:scan.observed,scanFailures:scan.failures,scheduled};
}
