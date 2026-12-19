import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {setImmediate as nextTurn} from 'node:timers/promises';
import ts from 'typescript';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const jpeg=new Uint8Array([0xff,0xd8,0xff,0xe0,0,0,0,0]);
const png=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
const webp=new Uint8Array([82,73,70,70,12,0,0,0,87,69,66,80,86,80,56,32]);
function avif(brand='avif',compatible='mif1'){
 const bytes=new Uint8Array(24);new DataView(bytes.buffer).setUint32(0,24);
 bytes.set(new TextEncoder().encode('ftyp'+brand),4);bytes.set(new TextEncoder().encode(compatible),16);return bytes;
}

function harness(t,{session=true,configured=true,transport,encode,r2Config,r2Transport}={}){
 const calls=[],encodes=[],r2Uploads=[],cache=new Map();
 const db={};
 function load(file){
  if(cache.has(file))return cache.get(file).exports;
  const loaded={exports:{}};cache.set(file,loaded);
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  function dependency(id){
   if(id==='./image-optimization.mjs')return {propertyPhoto:{maxBytes:500000},imageOptimizationErrorText:()=>'',optimizeImage:async(file,profile,options)=>{
    encodes.push({file,profile,options});if(encode)return encode(file);
    const {propertyImageFormat}=load(path.join(root,'lib/property-photo-files.ts'));
    const format=propertyImageFormat(new Uint8Array(await file.arrayBuffer()),file.size);
    return {...format,body:file.slice(0,file.size,format.contentType)};
   }};
   if(id==='./browser-client'&&r2Config)return {browserBackendConfig:()=>({listingPhotoStorage:r2Config})};
   if(id==='./r2-listing-photo-client'&&r2Config)return {uploadR2ListingPhoto:async (client,body,listingId,plan)=>{
    r2Uploads.push({client,body,listingId,plan});
    return r2Transport? r2Transport(plan):plan.url;
   }};
   if(id==='./listing-file-upload')return {uploadListingFile:async input=>{
    if(!configured)throw new Error('Connect Supabase before uploading.');
    if(!session)throw new Error('Your sign-in expired. Reconnect and try uploading again.');
    calls.push(input);if(transport)return transport(input);
    return 'https://unit-test.invalid/storage/v1/object/public/'+input.bucket+'/'+input.path;
   }};
   if(id.startsWith('.'))return load(path.resolve(path.dirname(file),id.endsWith('.ts')?id:id+'.ts'));
   return require(id);
  }
  vm.runInThisContext('(function(exports,require,module){'+source+'\n})',{filename:file})(loaded.exports,dependency,loaded);
  return loaded.exports;
 }
 return {...load(path.join(root,'lib/property-image-upload.ts')),db,calls,encodes,r2Uploads};
}

test('image bytes determine type when renamed JPEG files have empty, nonstandard or misleading MIME labels',async t=>{
 const h=harness(t);
 for(const mime of ['', 'image/jpg','application/octet-stream','image/png']){
  const file=new File([jpeg],'3-bedroom-apartment-tay-ho-*-*-*.jpg',{type:mime});
  const prepared=await h.preparePropertyImage(file);
  assert.equal(prepared.contentType,'image/jpeg');assert.equal(prepared.extension,'jpg');assert.equal(prepared.body.type,'image/jpeg');
  assert.deepEqual(new Uint8Array(await prepared.body.arrayBuffer()),jpeg);
 }
 for(const [bytes,type,extension] of [[png,'image/png','png'],[webp,'image/webp','webp'],[avif(),'image/avif','avif'],[avif('mif1','avif'),'image/avif','avif']]){
  const prepared=await h.preparePropertyImage(new File([bytes],'renamed.JPG',{type:'application/octet-stream'}));
  assert.equal(prepared.contentType,type);assert.equal(prepared.extension,extension);
 }
});

test('empty, oversized and unsupported image contents are rejected before a storage request',async t=>{
 const h=harness(t);
 await assert.rejects(h.preparePropertyImage(new File([],'empty.jpg',{type:'image/jpeg'})),/not empty/);
 await assert.rejects(h.preparePropertyImage({size:32*1024*1024+1,slice(){throw new Error('must not read oversized file');}}),/32 MB or smaller/);
 for(const body of ['<svg>not a JPEG</svg>',avif('heic')])await assert.rejects(h.uploadPropertyImage(h.db,new File([body],'fake.jpg',{type:'image/jpeg'})),/not a supported image/);
 assert.equal(h.calls.length,0);
});

test('image uploads use resumable transport with random keys, normalized MIME and exact original filenames',async t=>{
 const h=harness(t),names=['3-bedroom-apartment-tay-ho-*-*-*.jpg','Căn hộ 3 phòng ngủ (lake view).JPG','same-name.jpg','same-name.jpg'];
 for(const name of names){
  const url=await h.uploadPropertyImage(h.db,new File([jpeg],name,{type:''}));
  assert.match(url,/^https:\/\/unit-test\.invalid\/storage\/v1\/object\/public\/property-media\/properties\/[\da-f-]{36}\/[a-z0-9-]+\.jpg$/);
 }
 assert.equal(new Set(h.calls.map(call=>call.path)).size,names.length);
 for(const [index,call] of h.calls.entries()){
  assert.match(call.path,/^properties\/[\da-f-]{36}\/[a-z0-9-]+\.jpg$/);assert.equal(call.bucket,'property-media');
  assert.equal(call.file.type,'image/jpeg');assert.equal(call.contentType,'image/jpeg');
  assert.equal(call.originalFilename,names[index]);assert.equal(call.resumeKey.name,names[index]);
 }
 const retryFile=new File([jpeg],'retry.JPG');await h.uploadPropertyImage(h.db,retryFile);await h.uploadPropertyImage(h.db,retryFile);
 assert.notEqual(h.calls.at(-1).path,h.calls.at(-2).path,'a completed file can be uploaded again to a fresh destination');
});

test('missing authentication is explained before uploading',async t=>{
 const h=harness(t,{session:false});
 await assert.rejects(h.uploadPropertyImage(h.db,new File([jpeg],'home.jpg')),/sign-in expired/);assert.equal(h.calls.length,0);
});

test('listing uploads reserve a per-listing path and retry the same key',async t=>{
 const listingId='11111111-1111-4111-8111-111111111111';
 let first=true;
 const h=harness(t,{transport:async input=>{
  if(first){first=false;throw new Error('Failed to fetch');}
  return input.path;
 }});
 h.db.storage={from:bucket=>({info:async()=>({data:null}),getPublicUrl:path=>({data:{publicUrl:`https://unit-test.invalid/storage/v1/object/public/${bucket}/${path}`}})})};
 const file=new File([jpeg],'Living room.jpg.jpg');
 const planned=[];
 await assert.rejects(h.uploadPropertyImage(h.db,file,undefined,{listingId,onPlanned:photo=>{
  assert.equal(h.calls.length,0,'the gallery checkpoint precedes the transfer');planned.push(photo);
 }}),/connection failed/);
 const url=await h.uploadPropertyImage(h.db,file,undefined,{listingId});
 assert.match(url,new RegExp('^properties/listings/'+listingId+'/[a-f0-9-]{36}/living-room\\.jpg$'));
 assert.equal(h.calls[0].path,h.calls[1].path);
 assert.deepEqual(planned,[{path:h.calls[0].path,url:`https://unit-test.invalid/storage/v1/object/public/property-media/${h.calls[0].path}`,
  filename:'Living room.jpg.jpg',bytes:jpeg.length,mime:'image/jpeg'}]);
 assert.equal(h.calls[0].file,h.calls[1].file);
 assert.equal(h.encodes.length,1);
 assert.equal(h.encodes[0].options.inputMax,32*1024*1024);
});

test('staging listing uploads checkpoint R2 destinations and retry the same object',async t=>{
 const listingId='11111111-1111-4111-8111-111111111111';
 const r2Config={provider:'r2',configured:true,bucket:'garyhome-r2-staging',publicOrigin:'https://photos.example.invalid'};
 let first=true;
 const h=harness(t,{r2Config,r2Transport:plan=>{
  if(first){first=false;throw new Error('upload interrupted');}
  return plan.url;
 }});
 const file=new File([jpeg],'Living room.jpg'),planned=[];
 const options={listingId,onPlanned:photo=>{assert.equal(h.r2Uploads.length,planned.length);planned.push(photo);}};
 await assert.rejects(h.uploadPropertyImage(h.db,file,undefined,options),/upload interrupted/);
 const url=await h.uploadPropertyImage(h.db,file,undefined,options);
 assert.deepEqual(planned[0],planned[1]);
 assert.equal(planned[0].provider,'r2');assert.equal(planned[0].bucket,r2Config.bucket);
 assert.equal(url,r2Config.publicOrigin+'/'+planned[0].path);
 assert.match(planned[0].path,new RegExp('^properties/listings/'+listingId+'/[a-f0-9-]{36}/living-room\\.jpg$'));
 assert.equal(h.encodes.length,1);assert.equal(h.calls.length,0);assert.equal(h.r2Uploads.length,2);
 await h.uploadPropertyImage(h.db,new File([jpeg],'other.jpg'));
 assert.equal(h.calls.length,1);assert.equal(h.r2Uploads.length,2);
});

test('incomplete staging configuration rejects listing upload without a fallback',async t=>{
 const h=harness(t,{r2Config:{provider:'r2',configured:false}});
 await assert.rejects(h.uploadPropertyImage(h.db,new File([jpeg],'home.jpg'),undefined,{listingId:'11111111-1111-4111-8111-111111111111'}),{code:'r2_not_configured'});
 assert.equal(h.calls.length,0);assert.equal(h.encodes.length,0);assert.equal(h.r2Uploads.length,0);
});

test('listing upload reservation failures preserve actionable localized reasons',async t=>{
 const leaseError=Object.assign(new Error('The upload could not be reserved.'),{name:'ListingUploadLeaseError',code:'PT409',status:409});
 const h=harness(t,{transport:()=>{throw leaseError;}});
 await assert.rejects(h.uploadPropertyImage(h.db,new File([jpeg],'Exposure.jpg')),error=>error===leaseError);
 assert.match(h.imageUploadError(leaseError),/Check the gallery recovery/);
 assert.match(h.imageUploadError(leaseError,'vi'),/Kiểm tra bộ ảnh khôi phục/);
 const missing=Object.assign(new Error('The upload could not be reserved.'),{name:'ListingUploadLeaseError',code:'PGRST202',status:409});
 assert.match(h.imageUploadError(missing),/Home media migration/);
});

test('encoded bytes, extension, and original filename travel together',async t=>{
 const file=new File([jpeg],'Living Room.jpg');
 const h=harness(t,{encode:()=>({body:new Blob([webp],{type:'image/webp'}),extension:'webp',contentType:'image/webp'})});
 const url=await h.uploadPropertyImage(h.db,file,undefined,{expectedUserId:'actor'});
 assert.match(url,/living-room\.webp$/);
 assert.equal(h.calls[0].originalFilename,'Living Room.jpg');
 assert.equal(h.calls[0].contentType,'image/webp');
 assert.equal(h.calls[0].expectedUserId,'actor');
 assert.equal(h.calls[0].file.type,'image/webp');
});

test('image uploads forward cancellation and progress to the resumable transport',async t=>{
 let started;const requestStarted=new Promise(resolve=>started=resolve),progress=[];
 const h=harness(t,{transport:input=>{input.onProgress({phase:'uploading',percent:40});started();return new Promise((_,reject)=>input.signal.addEventListener('abort',()=>reject(input.signal.reason),{once:true}));}});
 const controller=new AbortController(),upload=h.uploadPropertyImage(h.db,new File([jpeg],'home.jpg'),controller.signal,{onProgress:value=>progress.push(value)});
 await requestStarted;controller.abort();await assert.rejects(upload,/interrupted/);
 assert.equal(h.calls[0].signal.aborted,true);assert.deepEqual(progress,[{phase:'optimizing'},{phase:'preparing'},{phase:'uploading',percent:40}]);
 await nextTurn();
});

test('cancellation during optimization stops before planning or transport',async t=>{
 let release,started;
 const optimizing=new Promise(resolve=>started=resolve);
 const h=harness(t,{encode:file=>new Promise(resolve=>{
  release=()=>resolve({body:file,extension:'jpg',contentType:'image/jpeg'});
  started();
 })});
 const controller=new AbortController(),progress=[];
 const pending=h.uploadPropertyImage(h.db,new File([jpeg],'camera.jpg'),controller.signal,{
  onProgress:state=>progress.push(state.phase),onPlanned:()=>assert.fail('upload was cancelled')
 });
 await optimizing;
 controller.abort();release();
 await assert.rejects(pending,{name:'AbortError'});
 assert.deepEqual(progress,['optimizing']);
 assert.equal(h.calls.length,0);
});

test('upload errors distinguish permissions, authentication, size, type and connection timeouts',t=>{
 const h=harness(t);
 assert.match(h.imageUploadError({code:'r2_upload_unconfirmed',providerStatus:411}),/HTTP 411/);
 for(const [error,pattern] of [
  [{status:413},/Storage rejected the optimized photo size/],[{code:'InvalidMimeType'},/not a supported image/],
  [{statusCode:'401'},/sign-in expired/],[{status:403},/permission to upload/],[{code:'42501'},/permission to upload/],
  [{name:'RequestTimeoutError',message:'The request timed out. It may have reached the server.'},/image upload timed out/],
  [new TypeError('Failed to fetch'),/connection failed/],[{name:'AbortError'},/interrupted/],[{},/Couldn’t upload this image/],
 ]){
  const message=h.imageUploadError(error);assert.match(message,pattern);assert.equal(h.imageUploadError(new Error(message)),message);
 }
});

test('retry reuses a completed object when the first upload acknowledgement was lost',async t=>{
 const h=harness(t,{transport:()=>{throw new Error('Failed to fetch');}});
 const listingId='11111111-1111-4111-8111-111111111111';
 h.db.storage={from:bucket=>({
  getPublicUrl:name=>({data:{publicUrl:'https://unit-test.invalid/'+bucket+'/'+name}}),
  info:async name=>({data:{name,bucketId:bucket,size:jpeg.length,contentType:'image/jpeg'}})
 })};
 const file=new File([jpeg],'Room.jpg');
 await assert.rejects(h.uploadPropertyImage(h.db,file,undefined,{listingId}),/connection failed/);
 const path=h.calls[0].path;
 assert.equal(await h.uploadPropertyImage(h.db,file,undefined,{listingId}),'https://unit-test.invalid/property-media/'+path);
 assert.equal(h.calls.length,1);
});
