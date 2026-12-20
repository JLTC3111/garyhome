import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifiedR2Copy,runR2Recovery,runR2Lifecycle} from '../supabase/functions/_shared/storage/r2-media-lifecycle.mjs';
import {cleanR2ListingMedia} from '../supabase/functions/_shared/storage/r2-listing-cleanup.mjs';
import {createStorage,storageRef,StorageOperationError} from '../supabase/functions/_shared/storage/index.mjs';
import {createR2Adapter} from '../supabase/functions/_shared/storage/r2.mjs';
import {AwsClient} from 'aws4fetch';

const bucket='garyhome-r2-staging',draft=bucket+'-drafts',deletion=bucket+'-deletion',publicOrigin='https://fixture.r2.dev';
const lifecycle={draftBucket:draft,deletionBucket:deletion};
const listingId='20000000-0000-4000-8000-000000000001',key=`properties/listings/${listingId}/30000000-0000-4000-8000-000000000001/room.png`;
const trashKey='abandoned/fixture/'+key,bytes=new Uint8Array([1,2,3,4]),hash=createHash('sha256').update(bytes).digest('hex');
const locator=(bucket,key)=>storageRef('r2',bucket,key),identity=r=>r.bucket+'/'+r.key;
const expected={bytes:bytes.length,mime:'image/png',sha256:hash};
function memoryStorage(){
 const objects=new Map(),calls=[];
 const put=(r,body=bytes)=>objects.set(identity(r),{body:new Uint8Array(body),etag:'"'+createHash('md5').update(body).digest('hex')+'"',contentType:'image/png',sizeBytes:body.length});
 const get=r=>{const value=objects.get(identity(r));if(!value)throw new StorageOperationError('not_found');return value;};
 const storage={async stat(r){calls.push(['stat',identity(r)]);return get(r);},async download(r){return new Response(get(r).body).body;},
  async copy(source,dest,options){calls.push(['copy',identity(source),identity(dest)]);const from=get(source);assert.equal(options.sourceEtag,from.etag);if(objects.has(identity(dest)))throw new StorageOperationError('conflict');put(dest,from.body);return {ref:dest,etag:get(dest).etag};},
  async remove(r){calls.push(['remove',identity(r)]);objects.delete(identity(r));return {ref:r,acknowledged:true};},
  async list(bucket,{cursor}){calls.push(['list',bucket,cursor]);return {items:[],cursor:null};}};
 return {objects,put,storage,calls};
}

test('cross-bucket copies verify bytes and never remove the source after a lost acknowledgement or conflict',async()=>{
 const {storage,objects,put}=memoryStorage(),source=locator(draft,key),destination=locator(bucket,key),signal=new AbortController().signal;
 put(source);const copy=storage.copy;storage.copy=async(...args)=>{await copy(...args);throw new StorageOperationError('provider_error');};
 assert.equal((await verifiedR2Copy(storage,source,destination,expected,signal)).sizeBytes,bytes.length);
 assert.ok(objects.has(identity(source)));assert.ok(objects.has(identity(destination)));
 // A retry uses the existing byte-verified destination; a conflicting object is held.
 await verifiedR2Copy(storage,source,destination,expected,signal);
 put(destination,new Uint8Array([9,9,9,9]));
 await assert.rejects(verifiedR2Copy(storage,source,destination,expected,signal),{code:'invalid_response'});
 assert.ok(objects.has(identity(source)));
});

test('abandoned media follows copy, verified removal, restoration and expiry, while explicit deletion removes every copy immediately',async()=>{
 const {storage,objects,put}=memoryStorage(),source=locator(draft,key),trash=locator(deletion,trashKey),pub=locator(bucket,key);
 put(source);put(pub);
 let job={id:'fixture',lease:'lease',state:'queued',bucket,public_origin:publicOrigin,listing_id:listingId,object_key:key,source_bucket:draft,deletion_bucket:deletion,trash_key:trashKey,
   registered:true,expected_bytes:bytes.length,expected_sha256:hash,mime_type:'image/png'};
 let allowed=true,failRemove=true;const originalRemove=storage.remove;
 storage.remove=async r=>{if(failRemove&&identity(r)===identity(source))return {acknowledged:false};return originalRemove(r);};
 const rpc=async(action,payload)=>{
  if(action==='recovery_claim')return ['queued','copied','restoring','trashed','restored'].includes(job.state)?[{...job}]:[];
  if(action==='recovery_allowed')return allowed;
  assert.equal(action,'recovery_advance');
  switch(payload.p_action){case 'copied':job={...job,state:'copied',trash_etag:payload.p_etag,trash_bytes:payload.p_bytes};break;
    case 'trashed':job.state='trashed';break;case 'restored':job.state='restored';break;case 'finish_restore':job.state='done';break;
    case 'purged':job.state='purged';break;case 'review':job.state='review';break;case 'release':break;default:assert.fail(payload.p_action);}
  return true;
 };
 const context={storage,bucket,publicOrigin,lifecycle,rpc,signal:new AbortController().signal};
 assert.equal((await runR2Recovery(context))[0].state,'pending');
 assert.equal(job.state,'copied');assert.ok(objects.has(identity(trash)));assert.ok(objects.has(identity(source)));
 failRemove=false;assert.equal((await runR2Recovery(context))[0].state,'trashed');
 assert.ok(!objects.has(identity(source)));assert.ok(!objects.has(identity(pub)));assert.ok(objects.has(identity(trash)));
 job.state='restoring';assert.equal((await runR2Recovery(context))[0].state,'restored');
 assert.ok(objects.has(identity(source)));assert.ok(!objects.has(identity(trash)));
 job.state='queued';assert.equal((await runR2Recovery(context))[0].state,'trashed');
 assert.equal((await runR2Recovery(context))[0].state,'purged');assert.ok(!objects.has(identity(trash)));
 // Previously deployed deletion behavior: public copy plus every private copy,
 // with no move into recovery and no additional retention period.
 put(source);put(pub);put(trash);const events=[];
 const removal=await cleanR2ListingMedia({...context,listingId,rpc:async(action,args)=>{
   events.push(action);
   if(action==='targets')return {keys:[key],pending:1,extras:{[key]:[{bucket:draft,key},{bucket:deletion,key:trashKey}]}};
   if(action==='extras_confirm')assert.ok(!objects.has(identity(source))&&!objects.has(identity(trash)));
   return true;
 }});
 assert.deepEqual(removal,{removed:1,pending:0});assert.equal(objects.size,0);
 assert.deepEqual(events,['targets','extras_confirm','confirm']);
});

test('inventory scans all three configured buckets and continues persisted pagination',async()=>{
 const {storage,calls}=memoryStorage(),pages=[],cursorCalls=[];
 storage.list=async(source,options)=>{calls.push(['list',source,options.cursor]);return {items:[{key,sizeBytes:4,etag:'"etag"',modifiedAt:'2020-01-01T00:00:00Z'}],cursor:null};};
 const result=await runR2Lifecycle({storage,bucket,publicOrigin,lifecycle,signal:new AbortController().signal,rpc:async(action,args)=>{
  if(action==='recovery_claim'||action==='copy_tasks')return [];
  if(action==='inventory_cursor'){cursorCalls.push(args.p_source);return {cycle:'fixture',cursor:args.p_source===draft?'next-page':null};}
  if(action==='inventory_page'){pages.push(args);return true;}
  if(action==='schedule_abandoned')return 1;
  assert.fail(action);
 }});
 assert.deepEqual(cursorCalls,[bucket,draft,deletion]);assert.equal(result.observed,3);assert.equal(result.scheduled,1);
 assert.equal(pages[1].p_cursor,'next-page');assert.equal(pages[1].p_items[0].key,key);
});

test('signed R2 adapter scopes both copy endpoints and parses object inventory pages for any extension',async()=>{
 const requests=[],signer=new AwsClient({accessKeyId:'fixture',secretAccessKey:'fixture',region:'auto',service:'s3',retries:0});
 const adapter=createR2Adapter({accountId:'a'.repeat(32),signer,publicOrigins:{[bucket]:publicOrigin},fetcher:async request=>{
  requests.push(request);
  if(request.method==='PUT')return new Response('<CopyObjectResult><ETag>"fixture"</ETag></CopyObjectResult>',{status:200});
  return new Response(`<ListBucketResult><EncodingType>url</EncodingType><IsTruncated>true</IsTruncated><NextContinuationToken>x&amp;y</NextContinuationToken><Contents><Key>${encodeURIComponent('properties/listings/video.mp4')}</Key><Size>100</Size><ETag>&quot;etag&quot;</ETag><LastModified>2020-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>`);
 }});
 const storage=createStorage({adapters:{r2:adapter},buckets:[{provider:'r2',bucket,publicRead:true},{provider:'r2',bucket:draft,publicRead:false}]});
 const result=await storage.copy(locator(draft,key),locator(bucket,key),{sourceEtag:'"fixture"',publish:{contentType:'image/png',cacheSeconds:600}});
 assert.equal(result.etag,'"fixture"');assert.equal(requests[0].headers.get('x-amz-copy-source'),`/${draft}/${key}`);
 assert.equal(requests[0].headers.get('x-amz-copy-source-if-match'),'"fixture"');
 assert.throws(()=>storage.copy(locator(draft,key),locator(deletion,key)),{code:'forbidden'});
 assert.throws(()=>storage.publicUrl(locator(draft,key)),{code:'forbidden'});
 const page=await storage.list(draft,{cursor:'next'});assert.equal(page.cursor,'x&y');assert.equal(page.items[0].key,'properties/listings/video.mp4');
 assert.equal(new URL(requests[1].url).searchParams.get('continuation-token'),'next');
});

test('inventory isolates a bad bucket cursor and continues scanning the other buckets',async()=>{
 const {storage}=memoryStorage(),seen=[],failures=[];
 storage.list=async(source)=>{if(source===draft)throw new StorageOperationError('invalid_response',400);return {items:[{key,sizeBytes:4,etag:'"fixture"',modifiedAt:'2020-01-01T00:00:00Z'}],cursor:null};};
 const result=await runR2Lifecycle({storage,bucket,publicOrigin,lifecycle,signal:new AbortController().signal,rpc:async(action,args)=>{
  if(action==='recovery_claim'||action==='copy_tasks')return [];
  if(action==='inventory_cursor')return {cycle:'fixture',cursor:args.p_source===draft?'expired':null};
  if(action==='inventory_page'){seen.push(args.p_source);return true;}
  if(action==='inventory_failure'){failures.push(args);return;}
  if(action==='schedule_abandoned')return 0;
  assert.fail(action);
 }});
 assert.deepEqual(seen,[bucket,deletion]);assert.equal(result.observed,2);
 assert.deepEqual(result.scanFailures,[{bucket:draft,reason:'invalid_response'}]);
 assert.equal(failures[0].p_reset,true);
});

test('restoration from review accepts an intact source without a trash copy',async()=>{
 const {storage,put,calls}=memoryStorage(),source=locator(draft,key);
 put(source);const advances=[];
 const job={id:'fixture',lease:'lease',state:'restoring',bucket,public_origin:publicOrigin,listing_id:listingId,object_key:key,source_bucket:draft,deletion_bucket:deletion,trash_key:trashKey,
   registered:true,expected_bytes:bytes.length,expected_sha256:hash,mime_type:'image/png',trash_etag:null};
 const result=await runR2Recovery({storage,bucket,publicOrigin,lifecycle,signal:new AbortController().signal,rpc:async(action,args)=>{
  if(action==='recovery_claim')return [job];
  if(action==='recovery_advance'){advances.push(args.p_action);return true;}
  assert.fail(action);
 }});
 assert.equal(result[0].state,'restored');assert.deepEqual(advances,['restored','finish_restore','release']);
 assert.ok(!calls.some(call=>call[0]==='copy'||call[0]==='remove'));
});

test('incomplete R2 list responses never become completed inventory observations',async()=>{
 const signer=new AwsClient({accessKeyId:'fixture',secretAccessKey:'fixture',region:'auto',service:'s3',retries:0});
 let xml='<ListBucketResult><IsTruncated>false</IsTruncated>';
 const adapter=createR2Adapter({accountId:'a'.repeat(32),signer,publicOrigins:{[bucket]:publicOrigin},fetcher:async()=>new Response(xml)});
 await assert.rejects(adapter.list(bucket),{code:'invalid_response'});
 xml='<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>1</KeyCount></ListBucketResult>';
 await assert.rejects(adapter.list(bucket),{code:'invalid_response'});
 xml='<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>room.png</Key><ETag>"fixture"</ETag><LastModified>2020-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>';
 await assert.rejects(adapter.list(bucket),{code:'invalid_response'});
});

test('expiry holds a changed trash identity and never reports an unacknowledged purge',async()=>{
 const {storage,put,objects}=memoryStorage(),trash=locator(deletion,trashKey);
 put(trash,new Uint8Array([9,9,9,9]));
 const actions=[];
 const job={id:'fixture',lease:'lease',state:'trashed',bucket,public_origin:publicOrigin,listing_id:listingId,object_key:key,source_bucket:draft,deletion_bucket:deletion,trash_key:trashKey,
   registered:true,expected_bytes:bytes.length,expected_sha256:hash,mime_type:'image/png',trash_bytes:bytes.length,trash_etag:'"original"'};
 const context={storage,bucket,publicOrigin,lifecycle,signal:new AbortController().signal,rpc:async(action,args)=>{
  if(action==='recovery_claim')return [job];
  if(action==='recovery_allowed')return true;
  if(action==='recovery_advance'){actions.push(args.p_action);return args.p_action!=='purged';}
  assert.fail(action);
 }};
 assert.equal((await runR2Recovery(context))[0].state,'review');
 assert.ok(objects.has(identity(trash)));assert.deepEqual(actions,['review','release']);
 objects.delete(identity(trash));job.state='queued';actions.length=0;
 assert.equal((await runR2Recovery(context))[0].state,'pending');assert.deepEqual(actions,['purged','release']);
});
