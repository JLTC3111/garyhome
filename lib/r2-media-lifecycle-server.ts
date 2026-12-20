import {randomUUID} from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createListingR2Storage, physicalPhotoBucket, verifyBytes, type PhotoRecord } from './r2-listing-photo-server';
import type { R2ListingPhotoCredentials } from './r2-listing-photo-config';
import { storageRef } from '../supabase/functions/_shared/storage/index.mjs';
import { verifiedR2Copy, type R2LifecycleContext } from '../supabase/functions/_shared/storage/r2-media-lifecycle.mjs';
import { PROPERTY_IMAGE_CACHE_SECONDS,propertyPhotoExtension,propertyPhotoFilename,propertyPhotoStorageKey } from './property-photo-files';

export function r2MediaRpc(system:SupabaseClient,signal:AbortSignal) {
  return async(action:string,args:Record<string,unknown>)=>{
    const {data,error}=await system.rpc(`home_r2_${action}`,args).abortSignal(signal);
    if(error)throw Object.assign(new Error(['PGRST202','42883'].includes(error.code)?'r2_media_migration_required':'r2_media_unavailable'),{status:error.code==='42501'?403:error.code==='PT409'?409:503});
    return data;
  };
}

export function r2LifecycleContext(system:SupabaseClient,credentials:R2ListingPhotoCredentials,signal:AbortSignal):R2LifecycleContext {
  if(!credentials.lifecycle)throw new Error('r2_lifecycle_not_configured');
  return {storage:createListingR2Storage(credentials,signal),bucket:credentials.bucket,publicOrigin:credentials.publicOrigin,
    lifecycle:credentials.lifecycle,rpc:r2MediaRpc(system,signal),signal};
}

export async function prepareR2Publication(system:SupabaseClient,credentials:R2ListingPhotoCredentials,actor:string,listingId:string,urls:string[],signal:AbortSignal) {
  const {storage,bucket,publicOrigin,rpc}=r2LifecycleContext(system,credentials,signal);
  const result=await rpc('prepare_publish',{p_actor:actor,p_bucket:bucket,p_origin:publicOrigin,p_listing:listingId,p_urls:urls});
  if(!result||!Array.isArray(result.items)||typeof result.token!=='string')throw new Error('r2_publish_unconfirmed');
  try {
    for(let offset=0;offset<result.items.length;offset+=4){
      signal.throwIfAborted();
      const batch=result.items.slice(offset,offset+4) as PhotoRecord[];
      // Wait for all in-flight copies, even if one fails, before releasing the lease.
      const settled=await Promise.allSettled(batch.map(async photo=>{
        if(photo.bucket!==bucket||photo.listing_id!==listingId||(photo.draft_bucket&&photo.draft_bucket!==credentials.lifecycle?.draftBucket)||photo.public_origin!==publicOrigin)throw new Error('r2_publish_unconfirmed');
        const source=storageRef('r2',physicalPhotoBucket(photo),photo.object_key),destination=storageRef('r2',bucket,photo.object_key);
        if(photo.publish_token!==result.token){
          const info=await storage.stat(destination);
          if(info.sizeBytes!==photo.bytes||info.contentType!==photo.mime_type)throw new Error('r2_publish_unconfirmed');
          return;
        }
        if(source.bucket===destination.bucket)await verifyBytes(storage,photo,signal,bucket);
        else await verifiedR2Copy(storage,source,destination,{bytes:photo.bytes,mime:photo.mime_type,sha256:photo.sha256},signal,
          {publish:{contentType:photo.mime_type,cacheSeconds:Number(PROPERTY_IMAGE_CACHE_SECONDS),metadata:{original_filename:photo.original_filename}}});
        if(await rpc('publish_verified',{p_bucket:bucket,p_key:photo.object_key,p_token:result.token})!==true)throw new Error('r2_publish_unconfirmed');
      }));
      const failed=settled.find(item=>item.status==='rejected');
      if(failed)throw failed.reason;
    }
  }finally{
    // The database retains the write window even after releasing the token.
    await r2MediaRpc(system,AbortSignal.timeout(2000))('publish_release',{p_bucket:bucket,p_token:result.token}).catch(()=>null);
  }
  return {prepared:result.items.length};
}

export async function previewR2Media(system:SupabaseClient,credentials:R2ListingPhotoCredentials,actor:string,urls:string[],signal:AbortSignal) {
  const {storage,bucket,publicOrigin,rpc,lifecycle}=r2LifecycleContext(system,credentials,signal);
  const rows=await rpc('preview_media',{p_actor:actor,p_bucket:bucket,p_origin:publicOrigin,p_urls:urls});
  if(!Array.isArray(rows))throw new Error('r2_preview_unavailable');
  const entries=await Promise.all(rows.map(async row=>{
    if(!urls.includes(row.url)||![bucket,lifecycle.draftBucket].includes(row.bucket)||!row.key)throw new Error('r2_preview_unavailable');
    const ref=storageRef('r2',row.bucket,row.key);
    return [row.url,row.bucket===bucket?storage.publicUrl(ref):await storage.signDownload(ref,{expiresInSeconds:600})];
  }));
  return Object.fromEntries(entries) as Record<string,string>;
}

export async function renameR2DraftPhoto(system:SupabaseClient,credentials:R2ListingPhotoCredentials,actor:string,listingId:string,url:string,filename:string,signal:AbortSignal){
  const {storage,bucket,publicOrigin,rpc,lifecycle}=r2LifecycleContext(system,credentials,signal);
  const original=await rpc('rename_source',{p_actor:actor,p_bucket:bucket,p_origin:publicOrigin,p_listing:listingId,p_url:url}) as PhotoRecord|null;
  if(!original||original.listing_id!==listingId||original.bucket!==bucket||original.public_url!==url)throw Object.assign(new Error('r2_rename_unavailable'),{status:403});
  const extension=propertyPhotoExtension(original.object_key);
  if(!extension||!propertyPhotoFilename(filename,extension,true))throw Object.assign(new Error('r2_invalid_filename'),{status:409});
  const path=propertyPhotoStorageKey(filename,extension,randomUUID(),listingId);
  const payload={listingId,bucket,path,publicOrigin,draftBucket:lifecycle.draftBucket,filename:original.original_filename,
    mime:original.mime_type,bytes:original.bytes,sha256:original.sha256};
  const reserved=await rpc('listing_photo',{p_actor:actor,p_action:'reserve',p_payload:payload}) as PhotoRecord|null;
  if(!reserved||reserved.object_key!==path||reserved.draft_bucket!==lifecycle.draftBucket||reserved.sha256!==original.sha256)throw new Error('r2_rename_unavailable');
  await verifiedR2Copy(storage,storageRef('r2',physicalPhotoBucket(original),original.object_key),storageRef('r2',lifecycle.draftBucket,path),
    {bytes:original.bytes,mime:original.mime_type,sha256:original.sha256},signal,
    {publish:{contentType:original.mime_type,cacheSeconds:0,metadata:{original_filename:original.original_filename}}});
  const ready=await rpc('listing_photo',{p_actor:actor,p_action:'ready',p_payload:payload}) as PhotoRecord|null;
  if(!ready||ready.state!=='ready'||ready.public_url!==`${publicOrigin}/${path}`)throw new Error('r2_rename_unavailable');
  return {provider:'r2' as const,bucket,path,url:ready.public_url,filename:ready.original_filename,bytes:ready.bytes,mime:ready.mime_type};
}
