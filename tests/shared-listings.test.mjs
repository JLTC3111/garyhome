// Public pages, visitors' browsers and Studio must not download every listing again each time.
// That read is large, and it used up most of the Supabase egress allowance in December 2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {createClient} from '@supabase/supabase-js';
import {isListingPage,readPublishedContent} from '../lib/public-content.ts';
import {listingPageContent} from '../lib/listing-part-files.ts';
import {listingPartUrl} from '../lib/listing-parts.ts';
import {galleryPhotoMetadata} from '../lib/image-metadata.ts';
import {readPublishedRows,readStudioListings,STUDIO_PROPERTY_FIELDS} from '../lib/studio-catalogue.ts';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const pages=['/','/homes','/neighbourhoods','/saved','/cart','/account','/homes/home-7','/homes/home-59','/feedback','/sitemap.xml',undefined];
const home=(n,values={})=>({
 id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,slug:'home-'+n,listing_code:'GH-'+n,title_en:'Rental '+n,title_vi:'Nhà '+n,address:'Address '+n,
 district_slug:n%2?'tay-ho':'ba-dinh',price:500+n,currency:'USD',listing_type:'rent',property_type:'Apartment',status:'published',availability:'available',
 images:[0,1,2].map(i=>`https://media.example/${n}-${i}.webp`),image_metadata:{cover:{alt:'Alt '+n}},description_en:'Long description '+n,description_vi:'Mô tả dài '+n,
 overview_en:null,overview_vi:null,location_en:null,location_vi:null,author_id:null,map_address:null,price_max:null,price_vnd:null,price_vnd_max:null,price_period:'month',
 rental_term:null,bedrooms:1,bathrooms:1,area_sqm:50,amenities:[],video_url:null,featured:false,source_url:null,sort_order:n,published_at:new Date(Date.UTC(2026,10,1,0,n)).toISOString(),
 created_at:'2026-11-01T00:00:00+00:00',updated_at:`2026-12-01T00:00:00.${String(n+1).padStart(6,'0')}+00:00`,...values,
});
const tables={
 neighbourhoods:[{slug:'tay-ho',name:'Tây Hồ',image:'',sort_order:1}],listing_authors:[],editorial_articles:[],site_activities:[],
 property_display_orders:[{scope:'home',property_ids:[home(4).id]}],
};

/** An in-memory Data API that applies the same filters and ranges, and records each listings read.
 *  Visitors read the published homes. Staff read the table behind them, which also has the hidden ones. */
function backend(count){
 const api={homes:Array.from({length:count},(_,n)=>home(n)),hidden:[],reads:[],small:[],staffReads:[],down:false,
  table:()=>[...api.homes,...api.hidden].sort((a,b)=>a.sort_order-b.sort_order||a.id.localeCompare(b.id))};
 api.fetch=async input=>{
  const {pathname,searchParams:query}=new URL(input),table=pathname.split('/').at(-1);
  // The status Supabase returns once a project is restricted for going over its allowance.
  if(api.down)return Response.json({code:'402',message:'Restricted'},{status:402});
  if(table!=='home_public_properties'&&table!=='properties')api.small.push(table);
  if(table==='site_settings')return Response.json({id:'main',hero_image:''});
  if(table!=='home_public_properties'&&table!=='properties')return Response.json(Number(query.get('offset')||0)?[]:tables[table]);
  const value=name=>query.get(name)?.replace(/^n?eq\./,''),ids=/^in\.\((.*)\)$/.exec(query.get('id')??'')?.[1].split(',');
  const found=(table==='properties'?api.table():api.homes).filter(row=>(!ids||ids.includes(row.id))&&!(query.get('id')?.startsWith('neq.')&&row.id===value('id'))
   &&(!query.has('slug')||row.slug===value('slug'))&&(!query.has('district_slug')||row.district_slug===value('district_slug')));
  if(query.get('order')==='updated_at.desc')found.sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
  const offset=Number(query.get('offset')||0),rows=found.slice(offset,offset+Number(query.get('limit')||1000)),select=query.get('select');
  if(table==='properties')api.staffReads.push([select===STUDIO_PROPERTY_FIELDS?'complete':select,rows.length]);
  else api.reads.push([select,rows.length]);
  return Response.json(select==='*'?rows:rows.map(row=>Object.fromEntries(select.split(',').map(name=>[name,row[name]]))),
   {headers:{'Content-Range':`${offset}-${offset+rows.length-1}/${found.length}`}});
 };
 return api;
}

/** Next.js rules: an expired value is served once while it is renewed, and a nested read skips the cache. */
function sharedCache(){
 const entries=new Map(),inside=new AsyncLocalStorage();let pending=[];
 return {
  settled:async()=>{while(pending.length){const work=pending;pending=[];await Promise.all(work);}},
  unstable_cache:(read,key,{revalidate})=>async()=>{
   const id=JSON.stringify(key),entry=entries.get(id);
   const renew=async()=>{const value=await inside.run(true,read);entries.set(id,{at:Date.now(),body:JSON.stringify(value)});return value;};
   if(!entry||inside.getStore())return renew();
   if(Date.now()-entry.at>=revalidate*1000)pending.push(renew().catch(()=>{}));
   return JSON.parse(entry.body);
  },
 };
}

/** The site's own store on Netlify. Unlike the Next.js cache, it stays when a new deploy goes live. */
function siteStore(){
 const kept=new Map(),saves=[];
 return {kept,saves,rows:(key='production/shared-listings-test.invalid')=>kept.has(key)?JSON.parse(kept.get(key)):null,
  open:()=>({get:async key=>kept.has(key)?JSON.parse(kept.get(key)):null,setJSON:async(key,value)=>{saves.push(key);kept.set(key,JSON.stringify(value));}})};
}

/** One running server. A second one shares the stored copy but starts with nothing in memory.
 *  A new deploy starts with a new cache. Without a store, it runs as it does outside Netlify. */
function site(api,cache,{store,env={},deployment='production'}={}){
 const connect=()=>createClient('https://shared-listings-test.invalid','sb_publishable_test',{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:api.fetch}});
 const stubs={
  'next/cache':cache,'@netlify/blobs':{getStore:({name})=>{if(!store)throw new Error('No store outside Netlify');assert.equal(name,'gary-home-listings');return store.open();}},'@supabase/supabase-js':{createClient:connect},'./seed':{seed:{settings:{}}},'./runtime-env':{runtimeEnv:{}},
  './home-deployment':{explicitHomeDeployment:()=>deployment,usesStagingBackend:()=>false,homeRuntimeValue:name=>({SUPABASE_URL:'https://shared-listings-test.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'})[name]??''},
 },modules=new Map();
 function load(name){
  const file=path.resolve(root,name);
  if(modules.has(file))return modules.get(file).exports;
  if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'));
  const loaded={exports:{}};modules.set(file,loaded);
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
  const dependency=id=>{
   if(id in stubs)return stubs[id];
   if(!id.startsWith('.')&&!id.startsWith('@/'))return require(id);
   const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);
   return load([base,base+'.ts'].find(candidate=>fs.existsSync(candidate)&&fs.statSync(candidate).isFile()));
  };
  vm.runInThisContext('(function(exports,require,module,process){'+code+'\n})',{filename:file})(loaded.exports,dependency,loaded,{env:{NODE_ENV:'production',...env}});
  return loaded.exports;
 }
 const {loadContent}=load('lib/server.ts'),{GET}=load('app/catalogue/[file]/route.ts'),content=load('app/api/content/[[...path]]/route.ts');
 return {connect,load:loadContent,file:name=>GET(new Request('https://gary.example'+name),{params:Promise.resolve({file:name.split('/').at(-1)})}),
  moveTo:page=>content.GET(new Request('https://gary.example/api/content'+page),{params:Promise.resolve(page==='/'?{}:{path:page.slice(1).split('/')})})};
}
// Starts just after the hour, so only a test that asks for it crosses into the next one.
function clock(t){const real=Date.now;let now=Date.UTC(2026,11,25,4,1);Date.now=()=>now;t.after(()=>{Date.now=real;});return ms=>{now+=ms;};}

test('every page and listing file shares one download of the listings',async()=>{
 const api=backend(120),cache=sharedCache(),first=site(api,cache);
 for(const page of pages)assert.equal((await first.load(page)).error,false,String(page));
 const {listingParts}=(await first.load('/homes')).content;
 const covered={photos:new Set(),text:new Set()};
 for(const [part,version] of [['text',listingParts.text],...listingParts.photoGroups.map(version=>['photos',version])]){
  const response=await first.file(listingPartUrl(part,version));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'public, max-age=31536000, immutable','the page names exactly this file');
  for(const id of Object.keys(await response.json()))covered[part].add(id);
 }
 assert.equal(listingParts.photoGroups.length,5);assert.deepEqual([covered.photos.size,covered.text.size],[120,120]);
 assert.deepEqual(api.reads,[['updated_at',1],['id,updated_at',120],['*',50],['*',50],['*',20]]);
 api.reads.length=0;
 const second=site(api,cache);
 for(const page of pages)await second.load(page);
 assert.deepEqual(api.reads,[],'a new server uses the stored copy');
});

test('pages show the same content as a direct read',async()=>{
 const api=backend(60),server=site(api,sharedCache());
 for(const page of pages){
  const direct=await readPublishedContent(server.connect(),undefined,page),{content}=await server.load(page);
  if(page==='/sitemap.xml'){
   const facts=rows=>rows.map(({slug,status,listing_type,availability})=>({slug,status,listing_type,availability}));
   assert.deepEqual(facts(content.properties),facts(direct.properties));
  }else assert.deepEqual(content,isListingPage(page)?listingPageContent(direct,page):direct,String(page));
 }
 assert.deepEqual((await server.load('/homes/no-such-home')).content.properties,[]);
 assert.deepEqual((await server.load('/contact')).content.properties,[]);
});

test('neighbourhoods, authors, settings and other small tables are read at most every ten minutes',async t=>{
 const advance=clock(t),api=backend(20),cache=sharedCache(),server=site(api,cache);
 await server.load('/homes');const tables=[...api.small].sort();assert.ok(tables.includes('neighbourhoods')&&tables.includes('site_settings'));api.small.length=0;
 for(let minute=0;minute<9;minute++){advance(61_000);await server.load('/homes');await cache.settled();}
 assert.deepEqual(api.small,[]);
 advance(61_000);await server.load('/homes');await cache.settled();assert.deepEqual(api.small.sort(),tables);
});

test('a minute without changes costs one small check for the whole site',async t=>{
 const advance=clock(t),api=backend(120),cache=sharedCache(),server=site(api,cache);
 await server.load('/homes');api.reads.length=0;
 for(let minute=0;minute<5;minute++){advance(61_000);await server.load('/homes');await cache.settled();for(const page of pages)await server.load(page);}
 assert.deepEqual(api.reads,Array(5).fill(['updated_at',1]));
});

test('a save that finished out of order still appears within the hour',async t=>{
 const advance=clock(t),api=backend(10),cache=sharedCache(),server=site(api,cache),price=async()=>(await server.load('/homes')).content.properties.find(row=>row.slug==='home-2').price;
 assert.equal(await price(),502);
 // Newer than this listing's last save, but older than the newest save already seen.
 api.homes=api.homes.map((row,n)=>n===2?{...row,price:640,updated_at:'2026-12-01T00:00:00.000005+00:00'}:row);
 advance(61_000);await price();await cache.settled();assert.equal(await price(),502);
 advance(3_600_000);await price();await cache.settled();assert.equal(await price(),640);
});

test('an edit downloads only that listing, once for all servers',async t=>{
 const advance=clock(t),api=backend(120),cache=sharedCache(),server=site(api,cache);
 await server.load('/homes');
 api.homes=api.homes.map((row,n)=>n===70?{...row,price:999,updated_at:'2026-12-25T01:00:00+00:00'}:row);
 api.reads.length=0;advance(61_000);
 await server.load('/homes');await cache.settled();
 const price=async(target,page)=>(await target.load(page)).content.properties.find(row=>row.slug==='home-70').price;
 assert.equal(await price(server,'/homes'),999);
 assert.equal(await price(server,'/homes/home-70'),999);
 assert.deepEqual(api.reads,[['updated_at',1],['id,updated_at',120],['*',1]]);
 api.reads.length=0;
 assert.equal(await price(site(api,cache),'/homes'),999);
 assert.deepEqual(api.reads,[]);
});

test('hidden, new and moved listings follow the database',async t=>{
 const advance=clock(t),api=backend(55),cache=sharedCache(),server=site(api,cache),order=async()=>(await server.load()).content.properties.map(row=>row.slug);
 assert.deepEqual(await order(),api.homes.map(row=>row.slug));
 const moved={...api.homes[5],sort_order:-1,updated_at:'2026-12-25T02:00:00+00:00'};
 api.homes=[moved,...api.homes.filter((_,n)=>n!==5&&n!==3),home(500,{updated_at:'2026-12-25T02:00:01+00:00'})];
 api.reads.length=0;advance(61_000);await server.load();await cache.settled();
 assert.deepEqual(await order(),api.homes.map(row=>row.slug));
 assert.deepEqual((await server.load('/homes/home-3')).content.properties,[],'a hidden listing has no page');
 assert.deepEqual(api.reads,[['updated_at',1],['id,updated_at',55],['*',2]]);
});

test('a failed read keeps the last listings on show and is tried again',async t=>{
 const advance=clock(t),api=backend(10),cache=sharedCache(),server=site(api,cache),price=async()=>{const {content,error}=await server.load('/homes');assert.equal(error,false);return content.properties.find(row=>row.slug==='home-2').price;};
 const warnings=t.mock.method(console,'warn',()=>{});
 assert.equal(await price(),502);
 api.homes=api.homes.map((row,n)=>n===2?{...row,price:777,updated_at:'2026-12-25T03:00:00+00:00'}:row);
 advance(61_000);await price();await cache.settled();
 api.down=true;assert.equal(await price(),502);assert.equal(warnings.mock.callCount(),1);
 api.down=false;assert.equal(await price(),777);
 api.down=true;
 const cold=await site(api,sharedCache()).load('/homes');
 assert.equal(cold.error,true,'with no copy at all, the page reports that content is unavailable');assert.deepEqual(cold.content.properties,[]);
});

const start=[['updated_at',1],['id,updated_at',120]],everything=[['*',50],['*',50],['*',20]];

test('a new deploy starts from the kept listings and downloads only what changed',async()=>{
 const api=backend(120),store=siteStore(),deploy=()=>site(api,sharedCache(),{store});
 await deploy().load('/homes');
 assert.deepEqual(api.reads,[...start,...everything],'the first deploy has nothing to start from');
 assert.deepEqual(store.rows(),api.homes);

 api.reads.length=0;await deploy().load('/homes');
 assert.deepEqual(api.reads,[...start,['*',1]],'one listing is read again to check the copy');
 assert.equal(store.saves.length,1,'an unchanged copy is not saved again');

 api.homes=api.homes.filter((_,n)=>n!==3).map(row=>row.slug==='home-70'?{...row,price:999,updated_at:'2026-12-25T01:00:00+00:00'}:row);
 api.reads.length=0;const server=deploy();
 for(const page of pages){
  const direct=await readPublishedContent(server.connect(),undefined,page),{content}=await server.load(page);
  if(page!=='/sitemap.xml')assert.deepEqual(content,isListingPage(page)?listingPageContent(direct,page):direct,String(page));
  else assert.deepEqual(content.properties.map(row=>row.slug),direct.properties.map(row=>row.slug));
 }
 assert.deepEqual(store.rows(),api.homes,'the edit is kept and the hidden listing is gone');
 api.reads.length=0;for(const page of pages)await deploy().load(page);
 assert.ok(api.reads.every(([select,count])=>select!=='*'||count===1),JSON.stringify(api.reads));
 assert.equal(store.saves.length,2);
});

test('the kept listings are replaced when rows changed without a new date',async t=>{
 const edited='2026-12-25T01:00:00+00:00',changes={
  'a new column':rows=>rows.map(row=>({...row,balcony:true})),
  'a removed column':rows=>rows.map(row=>Object.fromEntries(Object.entries(row).filter(([name])=>name!=='video_url'))),
  'a different value':rows=>rows.map(row=>({...row,address:row.address+', Hà Nội'})),
 };
 for(const [name,change] of Object.entries(changes))await t.test(name,async()=>{
  const api=backend(120),store=siteStore();await site(api,sharedCache(),{store}).load('/homes');
  api.homes=change(api.homes);api.reads.length=0;
  await site(api,sharedCache(),{store}).load('/homes');
  assert.deepEqual(api.reads,[...start,['*',1],...everything]);assert.deepEqual(store.rows(),api.homes);
 });
 await t.test('a new column that only the first listing has so far',async()=>{
  const api=backend(120),store=siteStore();await site(api,sharedCache(),{store}).load('/homes');
  api.homes=api.homes.map((row,n)=>({...row,balcony:true,...(n?{}:{updated_at:edited})}));
  store.kept.set([...store.kept.keys()][0],JSON.stringify(store.rows().map((row,n)=>n?row:api.homes[0])));
  await site(api,sharedCache(),{store}).load('/homes');
  assert.deepEqual(store.rows(),api.homes);
 });
 await t.test('but not when someone saves the checked listing at that moment',async()=>{
  const api=backend(120),store=siteStore();await site(api,sharedCache(),{store}).load('/homes');
  const fetch=api.fetch;api.reads.length=0;
  api.fetch=async input=>{const answer=await fetch(input);if(new URL(input).searchParams.get('select')==='id,updated_at')api.homes=api.homes.map((row,n)=>n?row:{...row,price:1,updated_at:edited});return answer;};
  await site(api,sharedCache(),{store}).load('/homes');
  assert.deepEqual(api.reads,[...start,['*',1]]);
 });
});

test('a store that is missing, broken or slow costs a download, never the page',async t=>{
 const warnings=t.mock.method(console,'warn',()=>{}),failing=async()=>{throw new Error('store offline');};
 for(const [name,store] of Object.entries({
  'cannot be read':{get:failing,setJSON:async()=>{}},'cannot be written':{get:async()=>null,setJSON:failing},'holds something else':{get:async()=>({error:'moved'}),setJSON:async()=>{}},
 })){
  const api=backend(120),{content,error}=await site(api,sharedCache(),{store:{open:()=>store}}).load('/homes');
  assert.equal(error,false,name);assert.equal(content.properties.length,120,name);assert.deepEqual(api.reads,[...start,...everything],name);
  assert.equal(warnings.mock.callCount(),1,name+' is reported');warnings.mock.resetCalls();
 }
 t.mock.timers.enable({apis:['setTimeout']});
 const never=()=>new Promise(()=>{});let done;
 void site(backend(120),sharedCache(),{store:{open:()=>({get:never,setJSON:never})}}).load('/homes').then(result=>{done=result;});
 while(!done){await new Promise(resolve=>setImmediate(resolve));t.mock.timers.tick(200);}
 assert.equal(done.error,false);assert.equal(done.content.properties.length,120,'does not answer');
});

test('the first read, before any copy exists, is answered at once',async t=>{
 const {readListingCopy}=await import('../lib/listing-store.ts'),{fetch}=globalThis,context=process.env.NETLIFY_BLOBS_CONTEXT;
 t.after(()=>{globalThis.fetch=fetch;if(context===undefined)delete process.env.NETLIFY_BLOBS_CONTEXT;else process.env.NETLIFY_BLOBS_CONTEXT=context;});
 process.env.NETLIFY_BLOBS_CONTEXT=Buffer.from(JSON.stringify({edgeURL:'https://store.invalid',token:'t',siteID:'site'})).toString('base64');
 // Like Next.js: without a signal, the caller gets one half of an answer that others can still read.
 globalThis.fetch=async(_url,options)=>{const answer=new Response('Not found',{status:404});return options?.signal?answer:answer.clone();};
 const waited=new Promise(resolve=>setTimeout(resolve,1000,'still waiting').unref());
 assert.equal(await Promise.race([readListingCopy('production/x',new AbortController().signal),waited]),null);
});

test('a preview never changes what the live site starts from',async()=>{
 const api=backend(20),store=siteStore();
 await site(api,sharedCache(),{store}).load('/homes');
 await site(api,sharedCache(),{store,deployment:null}).load('/homes');
 assert.deepEqual([...store.kept.keys()],['production/shared-listings-test.invalid','preview/shared-listings-test.invalid']);
});

test('a build reads only the addresses it writes in the sitemap',async()=>{
 const api=backend(120),store=siteStore(),cache=sharedCache(),slugs=async server=>(await server.load('/sitemap.xml')).content.properties.map(row=>row.slug);
 assert.deepEqual(await slugs(site(api,cache,{env:{NEXT_PHASE:'phase-production-build'}})),api.homes.map(row=>row.slug));
 assert.deepEqual(api.reads,[['id,slug,status,listing_type,availability,sort_order',120]]);
 // The running site can inherit what the build cached.
 assert.deepEqual(await slugs(site(api,cache,{store})),api.homes.map(row=>row.slug));
});

test('page data names photos by their R2 address, and the file Studio saves from keeps the stored one',async()=>{
 const stored='https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/property-media/',r2='https://pub-75f16771a5604719bf1a6dc8a07d1f01.r2.dev/';
 const env={NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN:'https://photos.example',NEXT_PUBLIC_LISTING_MEDIA_ORIGIN:'https://media.example'};
 const shown=text=>text.replaceAll(stored,'https://photos.example/').replaceAll(r2,'https://media.example/');
 const api=backend(60),before=tables.site_activities;
 api.homes=api.homes.map((row,n)=>{const images=[stored+`properties/${n}/cover.webp`,r2+`listings/${n}/room.webp`,'/images/apartments/local.webp'];
  return {...row,images,image_metadata:Object.fromEntries(images.map((src,i)=>[src,{alt_en:`Home ${n} photo ${i}`}])),image_filenames:{[images[0]]:`home-${n}.jpg`}};});
 tables.site_activities=[{id:'a',image_url:stored+'properties/team.webp',caption_en:'',caption_vi:'',published:true},{id:'b',image_url:null,published:true}];
 try{
  const plain=site(api,sharedCache()),server=site(api,sharedCache(),{env});
  for(const page of [...pages,'/activities']){
   const text=JSON.stringify((await server.load(page)).content),{listingParts,...content}=JSON.parse(text),original={...(await plain.load(page)).content};delete original.listingParts;
   assert.ok(!text.includes('supabase.co')&&!text.includes('.r2.dev'),String(page));
   assert.deepEqual(content,JSON.parse(shown(JSON.stringify(original))),'only the addresses differ on '+page);
   for(const version of listingParts?.photoGroups??[]){
    const file=await server.file(listingPartUrl('photos',version));
    assert.equal(file.headers.get('cache-control'),'public, max-age=31536000, immutable','the page names exactly this file');
    assert.ok(!/supabase\.co|\.r2\.dev/.test(await file.text()));
   }
  }
  const [detail]=(await server.load('/homes/home-7')).content.properties;
  assert.deepEqual(detail.images.map(src=>galleryPhotoMetadata(src,detail.image_metadata,'en','').alt),[0,1,2].map(i=>`Home 7 photo ${i}`));
  const rows=await server.file((await server.file('/catalogue/rows.json')).headers.get('location'));
  assert.deepEqual((await rows.json()).map(row=>row.images),api.homes.map(row=>row.images));
 }finally{tables.site_activities=before;}
});

test('a visitor who moves to another page gets its content from the site, not from Supabase',async t=>{
 const api=backend(120),server=site(api,sharedCache());
 await server.load('/homes');api.reads.length=0;
 for(const page of ['/','/homes','/neighbourhoods','/saved','/cart','/account','/homes/home-7','/homes/no-such-home','/feedback','/activities','/tips-and-news','/tips-and-news/a-guide','/shell']){
  const response=await server.moveTo(page);
  assert.equal(response.status,200,page);assert.equal(response.headers.get('cache-control'),'public, max-age=60');
  assert.equal(response.headers.get('netlify-cdn-cache-control'),'public, s-maxage=60, stale-while-revalidate=300, durable');
  assert.deepEqual(await response.json(),JSON.parse(JSON.stringify({content:(await server.load(page)).content})),page);
 }
 assert.deepEqual(api.reads,[],'no listing was downloaded again');
 for(const page of ['/en/homes','/sitemap.xml','/admin','/homes/Not_A_Slug','/homes/home-7/','/nowhere']){
  const refused=await server.moveTo(page);assert.equal(refused.status,404,page);assert.equal(refused.headers.get('cache-control'),'no-store');
 }
 api.down=true;t.mock.method(console,'warn',()=>{});
 const failed=await site(api,sharedCache()).moveTo('/homes');
 assert.equal(failed.status,503);assert.equal(failed.headers.get('cache-control'),'no-store','a failure must never be stored for other visitors');
 assert.equal((await failed.json()).content,undefined);
});

/** Studio in a staff browser. Its session reads Supabase, and the published rows come from this site. */
function studio(t,server,answer=async name=>{let file=await server.file(name);if(file.status===307)file=await server.file(file.headers.get('location'));return file;}){
 const before=globalThis.fetch;globalThis.fetch=answer;t.after(()=>{globalThis.fetch=before;});
 const {signal}=new AbortController();
 return held=>readStudioListings(server.connect(),STUDIO_PROPERTY_FIELDS,held??readPublishedRows(signal),signal);
}
const listed=api=>api.table().map(row=>Object.fromEntries(STUDIO_PROPERTY_FIELDS.split(',').map(field=>[field,row[field]])));

test('Studio downloads only drafts and listings that changed, and still shows every one in order',async t=>{
 const api=backend(120),server=site(api,sharedCache()),read=studio(t,server),edited='2026-12-25T01:00:00+00:00';
 api.hidden=[home(700,{status:'draft',sort_order:3}),home(701,{availability:'rented',sort_order:60})];
 await server.load('/homes');
 // Edited after the site made its copy, so the file still has the old price.
 api.homes=api.homes.map((row,n)=>n===5?{...row,price:999,updated_at:edited}:row);
 let rows=await read();
 assert.deepEqual([...rows.values()],listed(api));
 assert.deepEqual(api.staffReads,[['id,updated_at',122],['complete',3]]);

 api.staffReads.length=0;rows=await read(rows);
 assert.deepEqual([...rows.values()],listed(api));
 assert.deepEqual(api.staffReads,[['id,updated_at',122]],'a refresh without changes downloads no listing');

 // One listing moves to the top, one is hidden, one is deleted and one is new.
 const [moved,hidden,,...others]=api.homes;
 api.homes=[{...moved,sort_order:-1,updated_at:edited},...others,home(500,{updated_at:edited})];
 api.hidden=[...api.hidden,{...hidden,status:'archived',updated_at:edited}];
 api.staffReads.length=0;rows=await read(rows);
 assert.deepEqual([...rows.values()],listed(api));
 assert.deepEqual(api.staffReads,[['id,updated_at',122],['complete',3]]);
 assert.equal(rows.has(home(2).id),false,'the deleted listing is gone');
});

test('Studio leaves out a listing deleted while it is reading',async t=>{
 const api=backend(10),server=site(api,sharedCache()),read=studio(t,server),rows=await read(),fetch=api.fetch;
 api.homes=api.homes.map((row,n)=>n===4?{...row,price:1,updated_at:'2026-12-25T01:00:00+00:00'}:row);
 api.fetch=async input=>{const response=await fetch(input);if(new URL(input).searchParams.get('select')==='id,updated_at')api.homes=api.homes.filter((_,n)=>n!==4);return response;};
 const later=site(api,sharedCache()),{signal}=new AbortController();
 const next=await readStudioListings(later.connect(),STUDIO_PROPERTY_FIELDS,rows,signal);
 assert.equal(next.size,9);assert.equal(next.has(home(4).id),false,'its old row must not come back');
});

test('Studio reads every listing from Supabase when the site cannot supply complete rows',async t=>{
 const complete=row=>Object.fromEntries(STUDIO_PROPERTY_FIELDS.split(',').map(field=>[field,row[field]]));
 const answers={
  'an error':async()=>Response.json({error:'unavailable'},{status:503}),
  'a page instead of data':async()=>new Response('<!DOCTYPE html>',{headers:{'content-type':'text/html'}}),
  'an unexpected answer':async()=>Response.json({configured:true}),
  'no listings':async()=>Response.json([]),
  'a row without one of the fields':async()=>Response.json([complete(home(0)),{...complete(home(1)),source_url:undefined}]),
  'no connection':async()=>{throw new TypeError('Failed to fetch');},
 };
 for(const [name,answer] of Object.entries(answers))await t.test(name,async sub=>{
  const api=backend(60);api.hidden=[home(700,{status:'draft'})];
  const rows=await studio(sub,site(api,sharedCache()),answer)();
  assert.deepEqual([...rows.values()],listed(api));
  assert.deepEqual(api.staffReads,[['id,updated_at',61],['complete',61]]);
 });
});

test('the published view has every field Studio lists, so the site file can replace those rows',()=>{
 const setup=fs.readFileSync(path.join(root,'supabase/setup.sql'),'utf8'),views=[...setup.matchAll(/create(?: or replace)? view public\.home_public_properties[^;]*?\bselect\s+([^;]*?)\s+from public\.properties\b/g)];
 const columns=views.at(-1)[1].split(',').map(name=>name.trim());
 assert.deepEqual(STUDIO_PROPERTY_FIELDS.split(',').filter(field=>!columns.includes(field)),[]);
});
