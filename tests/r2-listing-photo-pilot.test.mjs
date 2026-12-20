import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { AwsClient } from 'aws4fetch';
import { createR2Adapter } from '../supabase/functions/_shared/storage/r2.mjs';
import vm from 'node:vm';
import ts from 'typescript';
import sharp from 'sharp';
import { PGlite } from '@electric-sql/pglite';
import * as storageModule from '../supabase/functions/_shared/storage/index.mjs';
import { cleanR2ListingMedia } from '../supabase/functions/_shared/storage/r2-listing-cleanup.mjs';
import * as photoFiles from '../lib/property-photo-files.ts';
import * as filenames from '../lib/image-filenames.ts';
import * as optimizer from '../lib/image-optimization.mjs';

const actor='10000000-0000-4000-8000-000000000001';
const other='10000000-0000-4000-8000-000000000002';
const listingId='20000000-0000-4000-8000-000000000001';
const otherListing='20000000-0000-4000-8000-000000000002';
const revision='30000000-0000-4000-8000-000000000001';
const bucket='garyhome-r2-staging', publicOrigin='https://pub-test.r2.dev';
const path=photoFiles.propertyPhotoStorageKey('room.png','png',revision,listingId);
const credentials={bucket,publicOrigin};
const migration=readFileSync(new URL('../supabase/migrations/20261219144559_home_r2_listing_photo_pilot.sql',import.meta.url),'utf8');

function serverModule(httpsRequest){
  const source=readFileSync(new URL('../lib/r2-listing-photo-server.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};
  const dependencies={
    'node:crypto':{createHash},'node:https':{request:httpsRequest},'aws4fetch':{AwsClient},'../supabase/functions/_shared/storage/r2.mjs':{createR2Adapter},
    '../supabase/functions/_shared/storage/index.mjs':storageModule,'./property-photo-files':photoFiles,
    './image-filenames':filenames,'./image-optimization.mjs':optimizer,
  };
  vm.runInNewContext(compiled,{exports,require:id=>{assert.ok(dependencies[id],id);return dependencies[id]},Response,ReadableStream,URL,Request,Headers,Uint8Array,Buffer});
  return exports;
}

test('isolated schema enforces verified listing ownership and keeps R2 checkpoints out of Supabase evidence',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`
    create schema private; create schema auth; create schema storage;
    create role anon; create role authenticated; create role service_role;
    create table public.properties(id uuid primary key,images text[] not null default '{}',video_url text,source_url text,status text not null default 'draft',
      updated_at timestamptz default now(),title_en text,title_vi text,listing_code text,image_filenames jsonb default '{}',image_metadata jsonb default '{}');
    create table private.home_listing_deletions(property_id uuid primary key);
    create table public.shared_media(doc jsonb);
    create function private.home_media_reference_documents() returns setof jsonb language sql stable as $$
      select to_jsonb(p) from public.properties p union all select doc from public.shared_media $$;
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.actor',true)::uuid $$;
    create function private.home_staff_role_for(actor uuid) returns text language sql stable as $$
      select case when actor='${actor}'::uuid then 'owner' when actor='${other}'::uuid then 'editor' end $$;
    create function private.is_editor() returns boolean language sql stable as $$ select private.home_staff_role_for(auth.uid()) is not null $$;
    create function private.home_media_scope_id(bucket text,name text) returns uuid language sql immutable as $$
      select case when bucket='property-media' and name ~ '^properties/listings/[0-9a-f-]{36}/' then split_part(name,'/',3)::uuid end $$;
    create function private.home_photo_key(text,text) returns text language sql immutable as $$ select null::text $$;
    create function private.home_media_edit_referenced(text,text) returns boolean language sql stable as $$ select false $$;
    create function private.home_media_document_evidence(doc jsonb) returns table(bucket text,name text) language sql immutable as $$
      select 'property-media',value #>> '{}' from jsonb_path_query(doc,'strict $.** ? (@.type() == "string")') value
      where value #>> '{}' like 'properties/listings/%' $$;
    create table storage.objects(bucket_id text,name text,owner_id uuid);
    create table private.home_media_items(bucket text,name text,source text,state text);
    create table private.home_media_edit_checkpoints(actor uuid,id uuid,revision bigint,checkpoint jsonb,links jsonb,primary key(actor,id));
  `);
  await db.exec(migration);
  const privilege=(await db.query("select has_function_privilege('authenticated','public.home_r2_listing_photo(uuid,text,jsonb)','EXECUTE') as client_execute")).rows[0];
  assert.equal(privilege.client_execute,false);
  const payload={listingId,path,bucket,publicOrigin,filename:'room.png',mime:'image/png',bytes:100,sha256:'a'.repeat(64)};
  const call=async(action,input=payload,who=actor)=>(await db.query('select public.home_r2_listing_photo($1::uuid,$2,$3::jsonb) as value',[who,action,JSON.stringify(input)])).rows[0].value;
  const reserved=await call('reserve');
  assert.equal(reserved.provider,'r2');assert.equal(reserved.state,'reserved');
  assert.equal(reserved.public_url,`${publicOrigin}/${path}`);
  await assert.rejects(db.query('insert into properties(id,images) values($1,array[$2]::text[])',[listingId,reserved.public_url]),error=>error.code==='PT409');
  await assert.rejects(call('lookup',payload,other),error=>error.code==='42501');
  await assert.rejects(call('reserve',{...payload,bytes:101}),error=>error.code==='PT409');
  await assert.rejects(call('ready',{...payload,sha256:'b'.repeat(64)}),error=>error.code==='PT409');
  const ready=await call('ready');assert.equal(ready.state,'ready');
  assert.equal((await call('reserve')).state,'ready');
  await db.query('insert into properties(id,images) values($1,array[$2]::text[])',[listingId,ready.public_url]);
  await assert.rejects(db.query('insert into properties(id,images) values($1,array[$2]::text[])',[otherListing,ready.public_url]),error=>error.code==='PT409');
  await assert.rejects(db.query('update properties set images=array[$1] where id=$2',[`${ready.public_url}?unknown=1`,listingId]),error=>error.code==='PT409');
  await db.query('insert into properties(id,images) values($1,array[$2]::text[])',[otherListing,'https://legacy.example/storage/v1/object/public/property-media/old.jpg']);

  await db.query("select set_config('test.actor',$1,false)",[actor]);
  const supabasePath=photoFiles.propertyPhotoStorageKey('old.png','png','30000000-0000-4000-8000-000000000002',listingId);
  const checkpoint={key:revision,listingId,title:'Fixture',savedAt:123,baseGallery:{images:[]},gallery:{images:[ready.public_url]},
    pending:[{provider:'r2',bucket,path,url:ready.public_url},{path:supabasePath,url:'https://legacy.example/old.png'}]};
  const checkpointResult=await db.query('select public.home_media_gallery_checkpoints($1::uuid,$2::jsonb,false) as value',[actor,JSON.stringify(checkpoint)]);
  assert.equal(checkpointResult.rows[0].value,'saved');
  const stored=(await db.query('select links,checkpoint from private.home_media_edit_checkpoints')).rows[0];
  assert.deepEqual(stored.links,[`property-media/${supabasePath}`]);
  assert.equal(stored.checkpoint.pending[0].provider,'r2');

  const deletionMigration=readFileSync(new URL('../supabase/migrations/20261220043142_home_r2_listing_photo_deletion.sql',import.meta.url),'utf8');
  await db.exec(deletionMigration);
  const targets=async(id=listingId,selectedBucket=bucket)=>(await db.query('select public.home_r2_cleanup_targets($1,$2,$3) as value',[selectedBucket,publicOrigin,id])).rows[0].value;
  const confirm=async(key)=>(await db.query('select public.home_r2_cleanup_confirm($1,$2,$3) as value',[bucket,publicOrigin,key])).rows[0].value;
  assert.equal((await db.query("select has_function_privilege('authenticated','public.home_r2_cleanup_targets(text,text,uuid)','EXECUTE') as allowed")).rows[0].allowed,false);
  assert.deepEqual(await targets(),{keys:[],pending:0});
  const movieKey=`properties/listings/${listingId}/${revision}/tour.mp4`,documentKey=`properties/listings/${listingId}/${revision}/floorplan.pdf`;
  const movieUrl=`${publicOrigin}/${movieKey}`,documentUrl=`${publicOrigin}/${documentKey}`;
  await db.query('update properties set video_url=$1,source_url=$2 where id=$3',[movieUrl,documentUrl,listingId]);
  await db.query('insert into shared_media values($1)',[JSON.stringify({photo:ready.public_url})]);
  await db.query("update properties set images='{}',video_url=null where id=$1",[listingId]);
  assert.deepEqual(await targets(),{keys:[movieKey],pending:2},'another reference protects the photo, and a detached video is eligible');
  await assert.rejects(call('reserve'),error=>error.code==='PT409');
  await assert.rejects(db.query('update properties set video_url=$1 where id=$2',[movieUrl,listingId]),error=>error.code==='PT409');
  await db.exec('delete from shared_media');
  assert.deepEqual(new Set((await targets()).keys),new Set([path,movieKey]));
  assert.deepEqual(await targets(listingId,'garyhome-r2-production'),{keys:[],pending:0});
  assert.equal(await confirm(path),true);assert.equal(await confirm(movieKey),true);
  assert.equal(await confirm(path),true,'settlement is idempotent');
  assert.deepEqual(await targets(),{keys:[],pending:0});
  // A verified upload removed before its first saved draft is still retired by the checkpoint.
  const draftId='20000000-0000-4000-8000-000000000003',draftPath=photoFiles.propertyPhotoStorageKey('room.png','png',revision,draftId);
  const draftPayload={...payload,listingId:draftId,path:draftPath};
  await call('reserve',draftPayload);const draftPhoto=await call('ready',draftPayload);
  await db.query('select public.home_media_gallery_checkpoints($1::uuid,$2::jsonb,false)',[actor,JSON.stringify({...checkpoint,key:'30000000-0000-4000-8000-000000000003',listingId:draftId,
    gallery:{images:[]},pending:[],removed:[{src:draftPhoto.public_url}]})]);
  await db.query("insert into properties(id,images) values($1,'{}')",[draftId]);
  assert.deepEqual(await targets(draftId),{keys:[draftPath],pending:1});
  // Listing deletion queues all its registered uploads and other managed references.
  const abandonedPath=photoFiles.propertyPhotoStorageKey('extra.png','png','30000000-0000-4000-8000-000000000004',listingId);
  await call('reserve',{...payload,path:abandonedPath,filename:'extra.png'});
  await db.query('insert into private.home_listing_deletions values($1)',[listingId]);
  await db.query('delete from properties where id=$1',[listingId]);
  assert.deepEqual(await targets(),{keys:[documentKey],pending:2},'in-flight reservations wait for their bounded write lease');
  await db.query("update private.home_r2_listing_photos set write_until=now()-interval '1 second' where object_key=$1",[abandonedPath]);
  assert.deepEqual(new Set((await targets()).keys),new Set([documentKey,abandonedPath]));
  await assert.rejects(call('reserve',{...payload,path:abandonedPath,filename:'extra.png'}),error=>error.code==='PT409');
  assert.equal((await db.query('select images from properties where id=$1',[otherListing])).rows[0].images[0],'https://legacy.example/storage/v1/object/public/property-media/old.jpg');

  // Upgrade the actual working deletion checkpoint with the three-bucket schema.
  await db.exec(readFileSync(new URL('../supabase/migrations/20261220071322_home_r2_media_lifecycle.sql',import.meta.url),'utf8'));
  const draftBucket=bucket+'-drafts',deletionBucket=bucket+'-deletion';
  const newId='20000000-0000-4000-8000-000000000004',newPath=photoFiles.propertyPhotoStorageKey('room.png','png',revision,newId);
  const newPayload={...payload,listingId:newId,path:newPath,draftBucket};
  const privateRow=await call('reserve',newPayload);assert.equal(privateRow.draft_bucket,draftBucket);
  const readyPrivate=await call('ready',newPayload);assert.equal(readyPrivate.public_verified_at,null);
  await db.query('insert into properties(id,images) values($1,array[$2]::text[])',[newId,readyPrivate.public_url]);
  const sql=async(name,params)=>(await db.query(`select public.home_r2_${name}(${params.map((_,i)=>'$'+(i+1)).join(',')}) as value`,params)).rows[0].value;
  assert.equal((await sql('preview_media',[actor,bucket,publicOrigin,[readyPrivate.public_url]]))[0].bucket,draftBucket);
  assert.equal((await sql('rename_source',[actor,bucket,publicOrigin,newId,readyPrivate.public_url])).object_key,newPath);
  assert.equal(await sql('rename_source',[other,bucket,publicOrigin,newId,readyPrivate.public_url]),null);
  await assert.rejects(db.query("update properties set status='published' where id=$1",[newId]),error=>error.code==='PT409');
  const promotion=await sql('prepare_publish',[actor,bucket,publicOrigin,newId,[readyPrivate.public_url]]);
  assert.equal(promotion.items.length,1);
  assert.equal(await sql('publish_verified',[bucket,newPath,promotion.token]),true);
  await db.query("update properties set status='published' where id=$1",[newId]);
  assert.equal((await sql('preview_media',[actor,bucket,publicOrigin,[readyPrivate.public_url]]))[0].bucket,bucket);
  // A deletion of a promoted photo must permanently remove both copies.
  await db.query("update properties set status='draft',images='{}' where id=$1",[newId]);
  await db.query("update private.home_r2_listing_photos set publish_until=now()-interval '1 second' where object_key=$1",[newPath]);
  const permanent=await targets(newId);
  assert.deepEqual(permanent.keys,[newPath]);assert.deepEqual(permanent.extras[newPath],[{bucket:draftBucket,key:newPath}]);
  assert.equal(await confirm(newPath),false,'legacy confirmation cannot lose track of the private copy');
  assert.equal(await sql('cleanup_extras_confirm',[bucket,publicOrigin,newPath,JSON.stringify(permanent.extras[newPath])]),true);
  assert.equal(await confirm(newPath),true);
  // Unfinished uploads are scheduled, not handed to the permanent-deletion path.
  const abandonedId='20000000-0000-4000-8000-000000000005',unusedPath=photoFiles.propertyPhotoStorageKey('room.png','png',revision,abandonedId);
  await call('reserve',{...payload,listingId:abandonedId,path:unusedPath,draftBucket});
  await call('ready',{...payload,listingId:abandonedId,path:unusedPath,draftBucket});
  await db.query("update private.home_r2_listing_photos set last_activity_at=now()-interval '8 days' where object_key=$1",[unusedPath]);
  assert.equal(await sql('schedule_abandoned',[bucket,publicOrigin,draftBucket,deletionBucket]),1);
  assert.equal((await targets(abandonedId)).pending,0);
  const [job]=await sql('recovery_claim',[bucket,publicOrigin,null]);assert.equal(job.object_key,unusedPath);
  assert.equal(await sql('recovery_allowed',[job.id,job.lease]),true);
  assert.equal(await sql('recovery_advance',[job.id,job.lease,'copied','"fixture"',100]),true);
  assert.equal(await sql('recovery_advance',[job.id,job.lease,'trashed',null,null]),true);
  const restoring=await sql('recovery_restore',[actor,bucket,job.id]);assert.equal(restoring.state,'restoring');
  const [restoreJob]=await sql('recovery_claim',[bucket,publicOrigin,job.id]);
  assert.equal(await sql('recovery_advance',[job.id,restoreJob.lease,'restored',null,null]),true);
  assert.equal(await sql('recovery_advance',[job.id,restoreJob.lease,'finish_restore',null,null]),true);
  assert.equal((await call('lookup',{...payload,listingId:abandonedId,path:unusedPath,draftBucket})).retired_at,null);
  const recovered=(await db.query('select checkpoint from private.home_media_edit_checkpoints where id=$1',[job.id])).rows[0].checkpoint;
  assert.equal(recovered.pending[0].path,unusedPath);
  // An inventory pass records all media, including unfamiliar formats.
  const scan=await sql('inventory_cursor',[bucket,draftBucket]);
  const unknownKey=`properties/listings/${newId}/${revision}/inspection.pdf`;
  assert.equal(await sql('inventory_page',[bucket,draftBucket,scan.cycle,null,null,JSON.stringify([{key:unknownKey,sizeBytes:100,etag:'"pdf"',modifiedAt:'2020-01-01T00:00:00Z'}])]),true);
  await db.query("update private.home_r2_inventory set observations=2,unreferenced_since=now()-interval '8 days' where object_key=$1",[unknownKey]);
  assert.equal(await sql('schedule_abandoned',[bucket,publicOrigin,draftBucket,deletionBucket]),1);
  const stranded=(await db.query('select * from private.home_r2_recovery where object_key=$1',[unknownKey])).rows[0];assert.equal(stranded.registered,false);
  await db.query('insert into shared_media values($1)',[JSON.stringify({ref:`${publicOrigin}/${unknownKey}`})]);
  const [strandedJob]=await sql('recovery_claim',[bucket,publicOrigin,stranded.id]);
  assert.equal(await sql('recovery_allowed',[stranded.id,strandedJob.lease]),false);
  assert.equal((await sql('media_overview',[actor,bucket,publicOrigin,0])).recoveryCount,1);

  // Upgrade the checkpoint again and exercise the actual audit SQL.
  await db.exec(readFileSync(new URL('../supabase/migrations/20261220075352_home_r2_media_management_audit.sql',import.meta.url),'utf8'));
  assert.equal(await sql('storage_scope',[bucket,publicOrigin,draftBucket,deletionBucket]),true);
  // Existing confirmed public/draft tombstones reopen if a physical copy reappears.
  const observed={key:newPath,sizeBytes:100,etag:'"fixture"',modifiedAt:'2020-01-01T00:00:00Z'};
  await db.query("update private.home_r2_inventory_scans set completed_at=now()-interval '31 minutes' where bucket=$1",[draftBucket]);
  const rescan=await sql('inventory_cursor',[bucket,draftBucket]);
  assert.equal(await sql('inventory_page',[bucket,draftBucket,rescan.cycle,null,null,JSON.stringify([observed])]),true);
  const reopened=await targets(newId);
  assert.deepEqual(reopened.keys,[newPath]);assert.deepEqual(reopened.extras[newPath],[{bucket:draftBucket,key:newPath}]);
  assert.equal(await confirm(newPath),false);
  assert.equal(await sql('cleanup_extras_confirm',[bucket,publicOrigin,newPath,JSON.stringify(reopened.extras[newPath])]),true);
  assert.equal(await confirm(newPath),true);

  // Generic listing-owned media must include the exact private scope even
  // when it was never inventoried in that bucket.
  const genericKey=`properties/listings/${newId}/${revision}/tour.mp4`;
  await db.query('update properties set video_url=$2 where id=$1',[newId,`${publicOrigin}/${genericKey}`]);
  await db.query('update properties set video_url=null where id=$1',[newId]);
  const generic=await targets(newId);
  assert.deepEqual(generic.extras[genericKey],[{bucket:draftBucket,key:genericKey}]);
  assert.equal(await confirm(genericKey),false);
  assert.equal(await sql('cleanup_extras_confirm',[bucket,publicOrigin,genericKey,JSON.stringify(generic.extras[genericKey])]),true);
  assert.equal(await confirm(genericKey),true);
  const items=await sql('media_page',[actor,bucket,publicOrigin,'history','all',genericKey,0]);
  assert.equal(items.total,1);assert.equal(items.items[0].key,genericKey);
  await assert.rejects(sql('media_page',[other,bucket,publicOrigin,'history','all','',0]),error=>error.code==='42501');
  assert.equal((await sql('media_page',[actor,bucket,publicOrigin,'history','all',genericKey,30])).items.length,0);
  assert.equal(await sql('object_locator',[actor,bucket,bucket,'unobserved-key']),null);
  // A rejected continuation restarts without discarding the last good scan.
  const previous=(await sql('inventory_status',[actor,bucket])).find(item=>item.bucket===draftBucket).completedAt;
  await db.query("update private.home_r2_inventory_scans set completed_at=now()-interval '31 minutes' where bucket=$1",[draftBucket]);
  const partial=await sql('inventory_cursor',[bucket,draftBucket]);
  await sql('inventory_page',[bucket,draftBucket,partial.cycle,null,'expired',JSON.stringify([])]);
  await sql('inventory_failure',[bucket,draftBucket,partial.cycle,'expired','invalid_response',true]);
  const failed=(await sql('inventory_status',[actor,bucket])).find(item=>item.bucket===draftBucket);
  assert.equal(failed.completedAt,previous);assert.ok(failed.failedAt);
  const restarted=await sql('inventory_cursor',[bucket,draftBucket]);assert.equal(restarted.cursor,null);assert.notEqual(restarted.cycle,partial.cycle);
  // An interrupted recovery with only its source still present remains recoverable.
  await sql('recovery_advance',[stranded.id,strandedJob.lease,'review',null,null]);
  const review=await sql('media_page',[actor,bucket,publicOrigin,'review','all','inspection.pdf',0]);
  assert.ok(review.items.some(item=>item.can_restore));
  assert.equal((await sql('recovery_restore',[actor,bucket,stranded.id])).state,'restoring');
  // A previously expired generic recovery never becomes an uncollectable orphan
  // if either its source or its verified trash object reappears.
  const expiredKey=`properties/listings/${newId}/${revision}/expired.bin`;
  const expired=(await db.query("insert into private.home_r2_recovery(bucket,public_origin,listing_id,object_key,source_bucket,deletion_bucket,registered,expected_bytes,expected_etag,state,finished_at) values($1,$2,$3,$4,$5,$6,false,100,$7,'purged',now()) returning id,trash_key",[bucket,publicOrigin,newId,expiredKey,draftBucket,deletionBucket,'"expired"'])).rows[0];
  await sql('inventory_page',[bucket,draftBucket,restarted.cycle,null,null,JSON.stringify([{...observed,key:expiredKey}])]);
  const trashScan=await sql('inventory_cursor',[bucket,deletionBucket]);
  await sql('inventory_page',[bucket,deletionBucket,trashScan.cycle,null,null,JSON.stringify([{...observed,key:expired.trash_key}])]);
  const expiredTargets=await targets(newId);
  assert.deepEqual(new Set(expiredTargets.extras[expiredKey].map(extra=>extra.bucket)),new Set([draftBucket,deletionBucket]));
  assert.equal(await confirm(expiredKey),false);
  assert.equal(await sql('cleanup_extras_confirm',[bucket,publicOrigin,expiredKey,JSON.stringify(expiredTargets.extras[expiredKey])]),true);
  assert.equal(await confirm(expiredKey),true);
  await assert.rejects(sql('recovery_purge',[other,bucket,stranded.id]),error=>error.code==='42501');
  assert.equal((await db.query("select has_function_privilege('authenticated','public.home_r2_media_page(uuid,text,text,text,text,text,integer)','EXECUTE') as allowed")).rows[0].allowed,false);
});

test('R2 cleanup deletes extension-independent keys and retries unconfirmed provider removal',async()=>{
  const movie=`properties/listings/${listingId}/${revision}/tour.mp4`,document=`properties/listings/${listingId}/${revision}/floorplan.pdf`;
  const pending=new Set([path,movie,document]),objects=new Set(pending),attempts=[];
  let fail=true;
  const storage={async remove(ref){assert.equal(ref.bucket,bucket);attempts.push(ref.key);
    if(ref.key===movie&&fail)return {acknowledged:false};
    objects.delete(ref.key);return {acknowledged:true};},
    async stat(ref){if(!objects.has(ref.key))throw new storageModule.StorageOperationError('not_found');return {ref};}};
  const rpc=async(action,args)=>{
    assert.equal(args.p_bucket,bucket);assert.equal(args.p_origin,publicOrigin);
    if(action==='targets')return {keys:[...pending],pending:pending.size};
    assert.equal(action,'confirm');pending.delete(args.p_key);return true;
  };
  const run=()=>cleanR2ListingMedia({storage,bucket,publicOrigin,listingId,rpc,signal:new AbortController().signal});
  assert.deepEqual(await run(),{removed:2,pending:1});assert.deepEqual([...pending],[movie]);
  fail=false;assert.deepEqual(await run(),{removed:1,pending:0});assert.equal(objects.size,0);
  assert.equal(attempts.filter(key=>key===movie).length,2);
});

test('listing R2 transport sends a signed fixed-length PUT and reads the exact bytes of a larger photo',async()=>{
  const bytes=Buffer.alloc(171660,0x9a),requests=[];
  let object;
  const request=(url,options,callback)=>{
    const outgoing=new EventEmitter();
    outgoing.end=body=>{
      requests.push({url,options,body});
      const response=new EventEmitter();response.statusCode=200;
      if(options.method==='PUT'){
        assert.equal(options.headers['content-length'],String(bytes.length));
        assert.match(options.headers.authorization,/SignedHeaders=[^,]*content-length;/);
        assert.equal(options.headers['if-none-match'],'*');
        assert.deepEqual(body,bytes);object=Buffer.from(body);
        response.headers={etag:'"fixture-etag"'};
      }else{
        assert.equal(body,undefined);
        response.headers={'content-length':String(object.length),'content-type':'image/webp',etag:'"fixture-etag"'};
      }
      response.destroy=error=>response.emit('error',error);
      callback(response);
      if(options.method==='GET'){
        response.emit('data',object.subarray(0,65536));
        response.emit('data',object.subarray(65536));
      }
      response.emit('end');
    };
    return outgoing;
  };
  const {createListingR2Storage}=serverModule(request);
  const signal=new AbortController().signal;
  const storage=createListingR2Storage({...credentials,accountId:'a'.repeat(32),accessKeyId:'fixture-access',secretAccessKey:'fixture-secret'},signal);
  const ref=storageModule.storageRef('r2',bucket,path);
  await storage.upload(ref,bytes,{contentType:'image/webp'});
  assert.equal((await storage.stat(ref)).sizeBytes,bytes.length);
  assert.deepEqual(Buffer.from(await new Response(await storage.download(ref,{signal})).arrayBuffer()),bytes);
  assert.deepEqual(requests.map(({options})=>options.method),['PUT','HEAD','GET']);
});

test('R2 uploads verify exact bytes and recover an acknowledged write without duplicating it',async()=>{
  const {saveR2ListingPhoto,recoverR2ListingPhoto}=serverModule();
  const bytes=await sharp({create:{width:8,height:8,channels:3,background:'#aabbcc'}}).png().toBuffer();
  let reserved=null,object=null,puts=0,failPut=true;
  const system={rpc(name,args){assert.equal(name,'home_r2_listing_photo');return {async abortSignal(){
    const p=args.p_payload;
    if(args.p_action==='reserve' && !reserved){reserved={provider:'r2',bucket:p.bucket,object_key:p.path,listing_id:p.listingId,upload_owner:args.p_actor,
      public_origin:p.publicOrigin,public_url:`${p.publicOrigin}/${p.path}`,original_filename:p.filename,mime_type:p.mime,bytes:p.bytes,sha256:p.sha256,state:'reserved'};}
    if(args.p_action==='reserve' && p.sha256!==reserved.sha256)return {data:null,error:{code:'PT409'}};
    if(args.p_action==='ready')reserved.state='ready';
    return {data:reserved,error:null};
  }}}};
  const storage={
    publicUrl:ref=>`${publicOrigin}/${ref.key}`,
    async upload(ref,data,options){puts++;assert.equal(ref.bucket,bucket);assert.equal(options.metadata.original_filename,'room.png');
      if(failPut)throw new storageModule.StorageOperationError('provider_error',411);
      object={bytes:Buffer.from(data),mime:options.contentType};throw new storageModule.StorageOperationError('provider_error');},
    async stat(){if(!object)throw new storageModule.StorageOperationError('not_found',404);return {sizeBytes:object.bytes.length,contentType:object.mime};},
    async download(){return new Response(object.bytes).body;},
  };
  const signal=new AbortController().signal;
  const upload=()=>saveR2ListingPhoto(system,storage,credentials,actor,listingId,path,'room.png','image/png',bytes,signal);
  await assert.rejects(upload(),{code:'provider_error',status:411});
  failPut=false;
  const result=await upload();
  assert.equal(result.url,`${publicOrigin}/${path}`);assert.equal(result.provider,'r2');assert.equal(reserved.state,'ready');
  assert.equal(reserved.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(await upload(),result);
  assert.equal(puts,2);
  assert.deepEqual(await recoverR2ListingPhoto(system,storage,credentials,actor,listingId,path,signal),result);
  object.bytes[object.bytes.length-1] ^= 1;
  await assert.rejects(recoverR2ListingPhoto(system,storage,credentials,actor,listingId,path,signal),{code:'upload_conflict'});
});


test('private draft upload preserves the canonical listing URL and verifies the exact draft object',async()=>{
  const {saveR2ListingPhoto,recoverR2ListingPhoto}=serverModule();
  const bytes=await sharp({create:{width:8,height:8,channels:3,background:'#bbaacc'}}).png().toBuffer();
  const draftBucket=bucket+'-drafts',configured={...credentials,lifecycle:{draftBucket,deletionBucket:bucket+'-deletion'}};
  let reserved=null,object=null;
  const system={rpc(name,args){return {async abortSignal(){
    assert.equal(name,'home_r2_listing_photo');const p=args.p_payload;
    if(args.p_action==='reserve'&&!reserved){assert.equal(p.draftBucket,draftBucket);reserved={provider:'r2',bucket:p.bucket,draft_bucket:p.draftBucket,object_key:p.path,listing_id:p.listingId,upload_owner:args.p_actor,
      public_origin:p.publicOrigin,public_url:`${p.publicOrigin}/${p.path}`,original_filename:p.filename,mime_type:p.mime,bytes:p.bytes,sha256:p.sha256,state:'reserved'};}
    if(args.p_action==='ready')reserved.state='ready';return {data:reserved,error:null};
  }}}};
  const storage={publicUrl:ref=>{assert.equal(ref.bucket,bucket);return `${publicOrigin}/${ref.key}`;},
    async upload(ref,data,options){assert.equal(ref.bucket,draftBucket);assert.equal(options.cacheSeconds,0);object=Buffer.from(data);},
    async stat(ref){assert.equal(ref.bucket,draftBucket);return {sizeBytes:object.length,contentType:'image/png'};},
    async download(ref){assert.equal(ref.bucket,draftBucket);return new Response(object).body;}};
  const signal=new AbortController().signal;
  const result=await saveR2ListingPhoto(system,storage,configured,actor,listingId,path,'room.png','image/png',bytes,signal);
  assert.equal(result.bucket,bucket);assert.equal(result.url,`${publicOrigin}/${path}`);assert.equal(reserved.state,'ready');
  assert.deepEqual(await recoverR2ListingPhoto(system,storage,configured,actor,listingId,path,signal),result);
});

test('R2 client retries one transient failure with the same reserved key and encoded bytes',async()=>{
  const compiled=ts.transpileModule(readFileSync(new URL('../lib/r2-listing-photo-client.ts',import.meta.url),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText;
  const body=new Blob(['fixture bytes'],{type:'image/png'});
  const plan={provider:'r2',bucket,path,url:`${publicOrigin}/${path}`,filename:'room.png',bytes:body.size,mime:body.type};
  const requests=[],progress=[];let failStatus=503,providerStatus;
  const dependencies={'./requests':{RequestTimeoutError:class extends Error{},async fetchWithDeadline(url,init){
    requests.push({url,init});
    if(failStatus) { const status=failStatus;failStatus=0;return Response.json({error:'r2_upload_unconfirmed',providerStatus},{status}); }
    return Response.json({photo:plan});
  }}};
  const exports={};vm.runInNewContext(compiled,{exports,require:id=>dependencies[id],Response,Date});
  const client={auth:{async getSession(){return {data:{session:{access_token:'fixture',user:{id:actor}}}};}}};
  const signal=new AbortController().signal;
  const upload=()=>exports.uploadR2ListingPhoto(client,body,listingId,plan,actor,signal,state=>progress.push(state));
  assert.equal(await upload(),plan.url);
  assert.equal(requests.length,2);
  assert.equal(requests[0].init.body,requests[1].init.body);
  assert.equal(requests[0].init.headers['X-Gary-Photo-Key'],requests[1].init.headers['X-Gary-Photo-Key']);
  assert.deepEqual(progress.map(state=>state.retrying),[false,true,false]);
  failStatus=400;
  await assert.rejects(upload(),{status:400});
  assert.equal(requests.length,3);
  failStatus=503;providerStatus=411;
  await assert.rejects(upload(),{status:503,providerStatus:411});
  assert.equal(requests.length,4);
});


test('R2 browser uploads report real transferred bytes and verification before completing',async()=>{
  const compiled=ts.transpileModule(readFileSync(new URL('../lib/r2-listing-photo-client.ts',import.meta.url),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText;
  const body=new Blob([new Uint8Array(100)],{type:'image/png'});
  const plan={provider:'r2',bucket,path,url:`${publicOrigin}/${path}`,filename:'room.png',bytes:body.size,mime:body.type};
  const requests=[],progress=[];
  class XHR {
    constructor(){this.upload={};this.headers={};requests.push(this);}
    open(method,url){this.method=method;this.url=url;}
    setRequestHeader(name,value){this.headers[name]=value;}
    send(value){this.body=value;}
    abort(){this.onabort();}
  }
  const dependencies={'./requests':{RequestTimeoutError:class extends Error{},fetchWithDeadline:()=>assert.fail('browser PUT should report XHR progress')}};
  const exports={};vm.runInNewContext(compiled,{exports,require:id=>dependencies[id],Response,Date,XMLHttpRequest:XHR});
  const client={auth:{async getSession(){return {data:{session:{access_token:'fixture',user:{id:actor}}}};}}};
  const controller=new AbortController();
  const pending=exports.uploadR2ListingPhoto(client,body,listingId,plan,actor,controller.signal,state=>progress.push(state));
  await new Promise(resolve=>setImmediate(resolve));
  const xhr=requests[0];assert.equal(xhr.body,body);assert.equal(xhr.method,'PUT');assert.equal(xhr.headers['X-Gary-Photo-Key'],path);
  xhr.upload.onprogress({loaded:35});
  assert.equal(progress.at(-1).percent,35);assert.equal(progress.at(-1).bytes,35);
  xhr.upload.onload();assert.equal(progress.at(-1).phase,'verifying');
  xhr.status=200;xhr.responseText=JSON.stringify({photo:plan});xhr.onload();
  assert.equal(await pending,plan.url);assert.equal(progress.at(-1).percent,100);
  const cancelled=new AbortController();
  const cancelledUpload=exports.uploadR2ListingPhoto(client,body,listingId,plan,actor,cancelled.signal,()=>{});
  await new Promise(resolve=>setImmediate(resolve));cancelled.abort();
  await assert.rejects(cancelledUpload,{name:'AbortError'});assert.equal(requests.length,2);
});
