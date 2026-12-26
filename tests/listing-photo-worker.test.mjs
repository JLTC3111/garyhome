import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {Miniflare,Response as WorkerResponse} from 'miniflare';
import worker from '../cloudflare/listing-photos.mjs';
import {listingMediaUrl} from '../lib/asset-origin.ts';

const stored='https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/property-media/',site='https://photos.example';
const id='0038a06e-bc99-426f-b6a9-2afbbaa992e8',photo=`properties/listings/${id}/${id}/living-room-02.webp`,bytes=new Uint8Array([82,73,70,70,1,2,3,4]);
const found=(type='image/webp',body=bytes)=>()=>new WorkerResponse(body,{headers:{'Content-Type':type,'Content-Length':String(body.length)}});

/** The Worker in Cloudflare's own runtime, with an empty bucket and a stand-in for Supabase. */
async function start(t,supabase){
 const asked=[],state={supabase};
 const runtime=new Miniflare({modules:true,scriptPath:fileURLToPath(new URL('../cloudflare/listing-photos.mjs',import.meta.url)),compatibilityDate:'2026-05-15',r2Buckets:['PHOTOS'],
  outboundService:request=>{asked.push(request.method+' '+request.url);return state.supabase(request);}});
 t.after(()=>runtime.dispose());
 const photos=await runtime.getR2Bucket('PHOTOS');
 return {asked,state,photos,load:(path,init)=>runtime.dispatchFetch(site+path,init),
  copied:async key=>{for(let i=0;i<50;i++){const copy=await photos.head(key);if(copy)return copy;await delay(10);}return null;}};
}

test('the first view copies a photo and every later view uses the copy, even when Supabase refuses requests',async t=>{
 const h=await start(t,found()),first=await h.load('/'+photo);
 assert.equal(first.status,200);assert.deepEqual(new Uint8Array(await first.arrayBuffer()),bytes);
 assert.equal(first.headers.get('content-type'),'image/webp');assert.equal(first.headers.get('cache-control'),'public, max-age=31536000, immutable');
 assert.equal((await h.copied(photo)).size,bytes.length);assert.deepEqual(h.asked,['GET '+stored+photo]);
 h.state.supabase=()=>new WorkerResponse('{"message":"quota"}',{status:402});
 const later=await h.load('/'+photo+'?ref=share');
 assert.equal(later.status,200);assert.deepEqual(new Uint8Array(await later.arrayBuffer()),bytes);
 assert.equal(later.headers.get('content-type'),'image/webp');assert.equal(later.headers.get('cache-control'),'public, max-age=31536000, immutable');
 const held=await h.load('/'+photo,{headers:{'If-None-Match':later.headers.get('etag')}});
 assert.equal(held.status,304);assert.equal((await held.arrayBuffer()).byteLength,0);
 const facts=await h.load('/'+photo,{method:'HEAD'});assert.equal(facts.status,200);assert.equal(facts.headers.get('content-length'),String(bytes.length));
 assert.equal(h.asked.length,1,'Supabase was asked once');
});

test('a check of a photo that has no copy yet does not download it',async t=>{
 const h=await start(t,()=>new WorkerResponse(null,{headers:{'Content-Type':'image/jpeg'}})),checked=await h.load('/properties/a.jpg',{method:'HEAD'});
 assert.equal(checked.status,200);assert.deepEqual(h.asked,['HEAD '+stored+'properties/a.jpg']);
 await delay(30);assert.equal((await h.photos.list()).objects.length,0);
});

test('only listing photo addresses reach Supabase',async t=>{
 const h=await start(t,found());
 for(const path of ['/','/favicon.ico','/properties/','/properties/a.svg','/properties/a.mp4','/avatars/a.jpg','/properties/../private/a.jpg','/properties/%2e%2e/private/a.jpg','/properties/a%2fb.jpg','/properties//a.jpg','/https://example.com/a.jpg'])
  assert.equal((await h.load(path)).status,404,path);
 const write=await h.load('/'+photo,{method:'PUT',body:'x'});assert.equal(write.status,405);assert.equal(write.headers.get('allow'),'GET, HEAD');
 assert.deepEqual(h.asked,[]);assert.equal((await h.photos.list()).objects.length,0);
});

test('missing files, refusals and anything that is not a photo are never kept',async t=>{
 const h=await start(t,found());
 for(const [name,answer,status] of [
  ['missing',()=>new WorkerResponse('{"statusCode":"404","error":"not_found"}',{status:400}),404],
  ['over quota',()=>new WorkerResponse('{}',{status:402}),502],['down',()=>new WorkerResponse('',{status:503}),502],
  ['a page',found('text/html',new TextEncoder().encode('<script>')),502],['a drawing with scripts',found('image/svg+xml'),502],['empty',found('image/jpeg',new Uint8Array()),502],
 ]){h.state.supabase=answer;const reply=await h.load('/properties/x.jpg');assert.equal(reply.status,status,name);assert.equal(reply.headers.get('cache-control'),'no-store',name);await reply.arrayBuffer();}
 await delay(30);assert.equal((await h.photos.list()).objects.length,0);
});

test('part of a photo is not kept, and a failed copy still shows the photo',async t=>{
 const real=globalThis.fetch,quiet=console.error;t.after(()=>{globalThis.fetch=real;console.error=quiet;});console.error=()=>{};
 const kept=[],waiting=[],run=put=>worker.fetch(new Request(site+'/properties/a.jpg'),{PHOTOS:{get:async()=>null,put}},{waitUntil:work=>waiting.push(work)});
 globalThis.fetch=async()=>new Response(bytes,{headers:{'Content-Type':'image/jpeg','Content-Length':'4096'}});
 assert.equal((await run(async key=>{kept.push(key);})).status,502);assert.deepEqual([kept,waiting],[[],[]]);
 globalThis.fetch=async()=>new Response(bytes,{headers:{'Content-Type':'image/jpeg'}});
 const shown=await run(async()=>{throw new Error('R2 unavailable');});assert.equal(shown.status,200);assert.equal((await shown.arrayBuffer()).byteLength,bytes.length);await Promise.all(waiting);
});

test('the site sends the Worker only addresses it accepts, and its setup names the same bucket and domain',async t=>{
 const h=await start(t,found('image/jpeg'));
 for(const path of ['properties/'+id+'.jpg',photo,`properties/${id}/Phong-khach_1.v2.JPEG`]){
  const shown=listingMediaUrl(stored+path,'',site);assert.equal(shown,site+'/'+path);
  assert.equal((await h.load(shown.slice(site.length))).status,200,path);
 }
 const setup=JSON.parse(await readFile(new URL('../cloudflare/wrangler.jsonc',import.meta.url),'utf8')),guide=await readFile(new URL('../docs/site-assets-on-r2.md',import.meta.url),'utf8');
 assert.equal(setup.r2_buckets[0].binding,'PHOTOS');
 assert.ok(guide.includes('NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN=https://'+setup.routes[0].pattern));assert.ok(guide.includes('`'+setup.r2_buckets[0].bucket_name+'`'));
 assert.match(await readFile(new URL('../netlify.toml',import.meta.url),'utf8'),new RegExp('^  NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN = "https://'+setup.routes[0].pattern+'"$','m'),'the build uses the same domain');
});
