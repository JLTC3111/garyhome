import { staffRequest, StaffRequestError } from '@/lib/staff-server';
import { staffAdminClient } from '@/lib/server';
import { r2ListingPhotoSettings } from '@/lib/r2-listing-photo-config';
import { previewR2Media, prepareR2Publication, renameR2DraftPhoto, r2LifecycleContext } from '@/lib/r2-media-lifecycle-server';
import { runR2Recovery, runR2Lifecycle, scanR2Inventory } from '@/supabase/functions/_shared/storage/r2-media-lifecycle.mjs';
import { storageRef } from '@/supabase/functions/_shared/storage/index.mjs';
import { readJsonBody, BodyReadError } from '@/lib/request-body';
import { request } from '@/lib/requests';

export const maxDuration=60;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});

export async function POST(req:Request){
  try {
    return await request(async deadline=>{
      const signal=AbortSignal.any([deadline,req.signal]);
      const {user,role}=await staffRequest(req,signal,'view');
      const credentials=r2ListingPhotoSettings()?.credentials,system=staffAdminClient();
      if(!credentials?.lifecycle||!system)return json({error:'r2_lifecycle_not_configured'},503);
      const raw=await readJsonBody(req,100000);
      if(!raw||typeof raw!=='object'||Array.isArray(raw))return json({error:'invalid_request'},400);
      const {action,listingId,urls,id,offset,source,filename,view,filter,query,key,confirm}=raw as Record<string,unknown>;
      if(action==='preview'||action==='publish'){
        if(!Array.isArray(urls)||urls.length>(action==='publish'?40:80)||!urls.every(url=>typeof url==='string'&&url.length<=2048))return json({error:'invalid_request'},400);
        if(action==='preview')return json({urls:await previewR2Media(system,credentials,user.id,urls,signal)});
        if(typeof listingId!=='string'||!uuid.test(listingId))return json({error:'invalid_request'},400);
        return json(await prepareR2Publication(system,credentials,user.id,listingId,urls,signal));
      }
      if(role!=='owner')return json({error:'forbidden'},403);
      if(action==='rename'&&typeof listingId==='string'&&uuid.test(listingId)&&typeof source==='string'&&source.length<=2048&&typeof filename==='string'&&filename.length<=512)
        return json({photo:await renameR2DraftPhoto(system,credentials,user.id,listingId,source,filename,signal)});
      const context=r2LifecycleContext(system,credentials,signal);
      const scope={p_bucket:credentials.bucket,p_origin:credentials.publicOrigin};
      const actor={p_actor:user.id,...scope};
      if(action==='overview'){
        const [overview,scans,schedule]=await Promise.all([
          context.rpc('media_overview',{...actor,p_offset:0}),
          context.rpc('inventory_status',{p_actor:user.id,p_bucket:credentials.bucket}),
          context.rpc('media_schedule',{p_actor:user.id})
        ]);
        return json({...overview,scans,schedule});
      }
      if(action==='page'&&typeof view==='string'&&['inventory','recovery','missing','review','history'].includes(view)&&
        typeof filter==='string'&&['all','published','drafts','deletion'].includes(filter)&&
        typeof query==='string'&&query.length<=200&&typeof offset==='number'&&Number.isSafeInteger(offset)&&offset>=0&&offset<=2147483617)
        return json(await context.rpc('media_page',{...actor,p_view:view,p_filter:filter,p_query:query,p_offset:offset}));
      if(action==='scan'||action==='reconcile'){
        await context.rpc('storage_scope',{...scope,p_draft:credentials.lifecycle.draftBucket,p_deletion:credentials.lifecycle.deletionBucket});
        return json(action==='scan'?await scanR2Inventory(context):await runR2Lifecycle(context));
      }
      if(action==='purge'&&confirm===true&&typeof id==='string'&&uuid.test(id)){
        await context.rpc('recovery_purge',{p_actor:user.id,p_bucket:credentials.bucket,p_id:id});
        const results=await runR2Recovery(context,id);
        return json({removed:results.some(item=>item.state==='purged')});
      }
      if(action==='object_link'&&typeof source==='string'&&[credentials.bucket,credentials.lifecycle.draftBucket,credentials.lifecycle.deletionBucket].includes(source)&&
        typeof key==='string'&&key.length>0&&key.length<=1024){
        const locator=await context.rpc('object_locator',{p_actor:user.id,p_bucket:credentials.bucket,p_source:source,p_key:key});
        if(locator?.bucket!==source||locator?.key!==key)return json({error:'r2_object_unavailable'},409);
        const ref=storageRef('r2',source,key);
        const info=await context.storage.stat(ref);
        const name=key.split('/').at(-1)||'media';
        // Serve unknown content as an attachment, including active HTML/SVG.
        const inline=['image/jpeg','image/png','image/webp','image/avif','video/mp4'].includes(info.contentType);
        const url=await context.storage.signDownload(ref,{expiresInSeconds:300,...(inline?{}:{downloadName:name})});
        return json({url,mime:info.contentType,filename:name,inline});
      }
      if(action==='restore'&&typeof id==='string'&&uuid.test(id)){
        const job=await context.rpc('recovery_restore',{p_actor:user.id,p_bucket:credentials.bucket,p_id:id});
        const results=await runR2Recovery(context,id);
        return json({restored:results.some(item=>item.state==='restored'),queued:!results.some(item=>item.state==='restored'),photoRecovery:job?.registered===true});
      }
      return json({error:'invalid_request'},400);
    },55000);
  }catch(error){
    if(error instanceof StaffRequestError)return json({error:error.status===401?'session_expired':'forbidden'},error.status);
    if(error instanceof BodyReadError)return json({error:'invalid_request'},400);
    const status=(error as {status?:number})?.status;
    return json({error:error instanceof Error&&error.message==='r2_media_migration_required'?'r2_media_migration_required':'r2_media_unavailable'},status===403||status===409?status:503);
  }
}
