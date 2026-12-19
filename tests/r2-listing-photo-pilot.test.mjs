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
    create table public.properties(id uuid primary key,images text[] not null default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.actor',true)::uuid $$;
    create function private.home_staff_role_for(actor uuid) returns text language sql stable as $$
      select case when actor in ('${actor}'::uuid,'${other}'::uuid) then 'editor' end $$;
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
