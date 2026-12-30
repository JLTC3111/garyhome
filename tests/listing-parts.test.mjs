import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import React from 'react';
import TestRenderer,{act} from 'react-test-renderer';
import sharp from 'sharp';
import ts from 'typescript';
import {createClient} from '@supabase/supabase-js';
import {areaPhotograph} from '../lib/areas.ts';
import {LISTING_CARD_COLUMNS,listingCard,listingPartUrl,photoGroups,readListingPartUrl} from '../lib/listing-parts.ts';
import {listingPageContent,listingPartFile,photoGroupFiles} from '../lib/listing-part-files.ts';
import {readPublishedContent} from '../lib/public-content.ts';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url),h=React.createElement;
// Home 0 is the newest, so it is first on every page.
const homes=Array.from({length:20},(_,i)=>({
 id:'home-'+i,slug:'home-'+i,listing_code:'GH-'+i,title_en:'Rental '+i,title_vi:'Nhà '+i,author_id:null,price_period:'month',rental_term:null,seo_features:null,
 district_slug:'tay-ho',address:'Address '+i,price:500+i,price_max:null,currency:'USD',price_vnd:null,price_vnd_max:null,listing_type:'rent',property_type:'Apartment',
 bedrooms:1,bathrooms:1,area_sqm:50,amenities:[],images:[0,1,2].map(n=>`https://media.example/${i}-${n}.webp`),featured:false,status:'published',availability:'available',
 published_at:new Date(Date.UTC(2026,11,24-i)).toISOString(),sort_order:i,created_at:'2026-12-01T00:00:00Z',updated_at:'2026-12-01T00:00:00Z',
 description_en:'Long description '+i,description_vi:'Mô tả dài '+i,overview_en:null,overview_vi:null,location_en:i===7?'Beside the observatory':null,location_vi:null,
 furnishings_en:'Sofa',furnishings_vi:'Ghế',image_metadata:{cover:{alt:'Alt'}},map_address:'Map '+i,video_url:'https://media.example/listing-videos/'+i+'.mp4',source_url:'https://source.example/'+i,
}));
const tables={
 home_public_properties:homes,neighbourhoods:[{slug:'tay-ho',name:'Tây Hồ',image:'',sort_order:1}],listing_authors:[],editorial_articles:[],
 site_activities:[{id:'a1',category:'customers',media_kind:'photo',published:true,sort_order:1,image_url:'/images/activities/activity-1-960w.webp'}],
 property_display_orders:[{scope:'home',property_ids:['home-19','home-18']}],
};
// The real SDK against an in-memory API that, like the live one, rejects a column it does not have.
function database(requests=[],rows=tables,broken=()=>false){
 return createClient('https://listing-parts-test.invalid','sb_publishable_test',{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:async input=>{
  const url=new URL(input),table=url.pathname.split('/').at(-1),select=url.searchParams.get('select');
  requests.push({table,select});
  if(broken(table))return Response.json({code:'42501',message:'Unavailable'},{status:403});
  if(table==='site_settings')return Response.json({id:'main',hero_image:''});
  const slug=url.searchParams.get('slug')?.replace(/^eq\./,''),found=(rows[table]??[]).filter(row=>!slug||row.slug===slug).slice(Number(url.searchParams.get('offset')||0));
  const columns=select&&select!=='*'?select.split(','):null,missing=columns?.find(column=>found[0]&&!(column in found[0]));
  if(missing)return Response.json({code:'42703',message:'No column '+missing},{status:400});
  return Response.json(columns?found.map(row=>Object.fromEntries(columns.map(column=>[column,row[column]]))):found);
 }}});
}
function loader(stubs){
 const modules=new Map();
 return function load(name){
  const file=path.resolve(root,name);
  if(modules.has(file))return modules.get(file).exports;
  if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'));
  const loaded={exports:{}};modules.set(file,loaded);
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  const dependency=id=>{
   if(id in stubs)return stubs[id];
   if(!id.startsWith('.')&&!id.startsWith('@/'))return require(id);
   const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);
   return load([base,base+'.ts',base+'.tsx'].find(candidate=>fs.existsSync(candidate)&&fs.statSync(candidate).isFile()));
  };
  vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(loaded.exports,dependency,loaded);
  return loaded.exports;
 };
}
// Unmount before the fake browser goes away; components clean up their window listeners.
const mounted=new Set();
function globals(t,values){
 const before=new Map();
 for(const [key,value] of Object.entries(values)){before.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});}
 t.after(async()=>{
  for(const renderer of mounted)await act(async()=>renderer.unmount());
  mounted.clear();
  for(const [key,value] of before){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}
 });
}
function clock(t){const real=Date.now;let offset=0;Date.now=()=>real()+offset;t.after(()=>{Date.now=real;});return ms=>{offset+=ms;};}
const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,15));});
const content=()=>({properties:structuredClone(homes),neighbourhoods:tables.neighbourhoods,settings:{},authors:[],activities:[],editorial:[],propertyOrders:{home:['home-19','home-18']}});
const text=node=>typeof node==='string'?node:(node.children??[]).map(text).join('');

test('listing pages keep every card complete and move long text and later galleries out',()=>{
 const source=content(),before=structuredClone(source);
 for(const [page,open] of [['/',['home-19','home-18','home-0','home-1','home-2','home-3']],['/homes',homes.slice(0,12).map(home=>home.id)],['/neighbourhoods',[]]]){
  const result=listingPageContent(source,page);
  assert.equal(result.properties.length,homes.length);
  assert.deepEqual(result.properties.filter(row=>row.images.length===3).map(row=>row.id).sort(),[...open].sort());
  for(const row of result.properties){
   const original=homes.find(home=>home.id===row.id);
   assert.equal(row.images[0],original.images[0]);assert.equal(row.card_only,true);
   if(row.images.length===1){assert.equal(row.photo_count,3);assert.equal(row.photo_group,0);}
   for(const field of LISTING_CARD_COLUMNS.split(',').filter(field=>!['images','created_at','updated_at'].includes(field)))assert.deepEqual(row[field],original[field],field);
   assert.equal(row.created_at+row.updated_at,'','cards are sorted by the day they were published');
  }
  assert.doesNotMatch(JSON.stringify(result),/Long description|Mô tả dài|observatory|Map 1|source\.example|video/);
 }
 assert.deepEqual(source,before,'the complete rows used elsewhere are not changed');
});

test('a page names the exact files behind it, and an edit changes only the file it affects',async()=>{
 const versions=async rows=>{
  const content=await readPublishedContent(database([],{...tables,home_public_properties:rows}),undefined,'/homes'),page=listingPageContent(content,'/homes').listingParts;
  assert.equal(listingPartFile('text',content.properties).version,page.text);assert.deepEqual(photoGroupFiles(content.properties).map(file=>file.version),page.photoGroups);
  return page;
 };
 const first=await versions(homes);
 assert.deepEqual(await versions(homes),first);
 const reordered=await versions(homes.map((home,i)=>i===3?{...home,images:[...home.images].reverse()}:home));
 assert.notDeepEqual(reordered.photoGroups,first.photoGroups);assert.equal(reordered.text,first.text);
 const edited=await versions(homes.map((home,i)=>i===3?{...home,overview_vi:'Mới'}:home));
 assert.deepEqual(edited.photoGroups,first.photoGroups);assert.notEqual(edited.text,first.text);
});

test('photos are split into groups, and a new home leaves the other groups in browser caches',()=>{
 const many=Array.from({length:60},(_,i)=>({...homes[i%20],id:'many-'+i,published_at:new Date(Date.UTC(2026,11,24,0,-i)).toISOString()}));
 const page=listingPageContent({...content(),properties:many},'/homes'),files=photoGroupFiles(many);
 assert.deepEqual(files.map(file=>Object.keys(JSON.parse(file.body)).length),[24,24,12]);
 assert.deepEqual(page.listingParts.photoGroups,files.map(file=>file.version));
 for(const row of page.properties.filter(row=>row.photo_count))assert.deepEqual(JSON.parse(files[row.photo_group].body)[row.id],many.find(home=>home.id===row.id).images);
 assert.deepEqual([...new Set(page.properties.slice(12,36).map(row=>row.photo_group))],[1],'cards 13 to 36 share one file');
 const added={...homes[0],id:'brand-new',published_at:'2026-12-25T00:00:00Z'},next=photoGroupFiles([...many,added]).map(file=>file.version);
 assert.deepEqual(next.slice(0,2),page.listingParts.photoGroups.slice(0,2));assert.notEqual(next[2],page.listingParts.photoGroups[2]);
 assert.deepEqual(photoGroups([{...homes[0],images:['only.webp']}]),[],'a home with one photo needs no file');
});

test('a browser refresh asks for card columns only, while details and the site audit stay complete',async()=>{
 const requests=[],db=database(requests);
 const cards=await readPublishedContent(db,undefined,'/homes',{cards:true});
 assert.equal(requests.find(call=>call.table==='home_public_properties').select,LISTING_CARD_COLUMNS);
 assert.deepEqual(cards.properties,homes.map(listingCard));
 for(const scope of [undefined,'/homes/home-3']){
  requests.length=0;
  const result=await readPublishedContent(db,undefined,scope,{cards:true});
  assert.ok(requests.filter(call=>call.table==='home_public_properties').every(call=>call.select==='*'));
  assert.equal(result.properties.find(row=>row.id==='home-3').description_en,'Long description 3');
 }
});

test('listing files are kept for a year under their own version and never stored under another',async t=>{
 const advance=clock(t);let rows=homes,reads=0,failing=false;
 const {GET}=loader({'@/lib/server':{publicSupabase:()=>({}),publishedListings:async()=>{reads++;if(failing)throw new Error('offline');return rows;}}})('app/catalogue/[file]/route.ts');
 const get=file=>GET(new Request('https://gary.example/catalogue/'+file),{params:Promise.resolve({file})}),cache=response=>response.headers.get('cache-control');
 const current=listingPartFile('photos',homes),url=listingPartUrl('photos',current.version);
 const latest=await get('photos.json');
 assert.equal(latest.status,307);assert.equal(latest.headers.get('location'),url);assert.equal(cache(latest),'no-store');
 const file=await get(url.split('/').at(-1));
 assert.equal(file.status,200);assert.equal(cache(file),'public, max-age=31536000, immutable');assert.equal(file.headers.get('x-robots-tag'),'noindex');
 assert.deepEqual(await file.json(),Object.fromEntries(homes.map(home=>[home.id,home.images])));
 assert.equal(reads,1,'one database read serves requests within a minute');
 const [group]=photoGroupFiles(homes.slice(0,5)),whole=homes;rows=homes.slice(0,5);advance(6_000);
 const part=await get(listingPartUrl('photos',group.version).split('/').at(-1));
 assert.equal(cache(part),'public, max-age=31536000, immutable');assert.deepEqual(Object.keys(await part.json()).sort(),homes.slice(0,5).map(home=>home.id).sort());
 rows=whole;advance(6_000);await get(url.split('/').at(-1));reads=1;
 // A listing changed: a page already names the new file, and an old page still asks for the previous one.
 rows=homes.slice(1);const next=listingPartFile('photos',rows);advance(6_000);
 const renewed=await get(listingPartUrl('photos',next.version).split('/').at(-1));
 assert.equal(cache(renewed),'public, max-age=31536000, immutable');assert.equal(reads,2);
 const outdated=await get(url.split('/').at(-1));
 assert.equal(outdated.status,200);assert.equal(cache(outdated),'no-store');assert.equal(Object.keys(await outdated.json()).length,19);assert.equal(reads,2,'an unknown version cannot force repeated reads');
 failing=true;advance(61_000);t.mock.method(console,'warn',()=>{});
 const down=await get('photos.json');assert.equal(down.status,503);assert.equal(cache(down),'no-store');
 failing=false;assert.equal((await get('photos.json')).status,307,'a failed read is not remembered');
 const total=reads;
 for(const name of ['photos','prices.json','photos-123.json','../photos.json','photos-'+'g'.repeat(16)+'.json']){const response=await get(name);assert.equal(response.status,404,name);assert.equal(cache(response),'no-store');}
 assert.equal(reads,total);
 assert.deepEqual(readListingPartUrl(url.split('/').at(-1)),{part:'photos',version:current.version});
});

const site=(values={})=>({t:en=>en,language:'en',saved:[],pendingSaved:[],toggleSaved(){},currency:'USD',setCurrency(){},exchangeRate:null,setContent(){},demo:false,content:listingPageContent(content(),'/homes'),...values});
const link={__esModule:true,default:({children,href,className})=>h('a',{href,className},children)};
const searchStubs=(current,query='')=>({'./site-context':{useSite:()=>current},'./localized-link':link,'next/navigation':{useRouter:()=>({push(){}}),useSearchParams:()=>new URLSearchParams(query)},
 './property-order-controls':{PropertyOrderControls:()=>null},'./select-field':{SelectField:()=>null},'./currency-switcher':{CurrencySwitcher:()=>null},'./motion-primitives/disclosure':{Disclosure:()=>null},
 './react-bits/counter':{__esModule:true,default:()=>null},'./property-card':{PropertyCard:({property})=>h('article',{'data-home':property.id})}});
async function mount(element,options){let renderer;await act(async()=>{renderer=TestRenderer.create(element,options);});mounted.add(renderer);return renderer;}

test('cards fetch the photo file once, only when a shortened card comes near',async t=>{
 const calls=[],observers=[];
 class IntersectionObserver{constructor(callback,options){Object.assign(this,{callback,options});observers.push(this);}observe(node){this.node=node;}disconnect(){this.done=true;}}
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true,IntersectionObserver,fetch:async url=>{calls.push(String(url));return Response.json(Object.fromEntries(homes.map(home=>[home.id,home.images])));}});
 const current=site(),load=loader({...searchStubs(current),'./property-card':undefined,'./react-bits/pulse-heart':{__esModule:true,default:()=>null},'./mini-sticker-peel':{MiniStickerPeel:()=>null},
  './embla-carousel-listing-card':{EmblaCarouselListingCard:({photos})=>h('section',{'data-photos':photos})}});
 const {PropertyCard}=load('components/property-card.tsx'),rows=current.content.properties;
 const page=await mount(h('main',null,[0,15,16].map(i=>h(PropertyCard,{key:i,property:rows[i]}))),{createNodeMock:node=>node.type==='article'?{}:null});
 const galleries=()=>page.root.findAllByType('section').map(node=>node.props['data-photos'].length);
 assert.deepEqual(galleries(),[3],'an early card opens with its whole gallery');assert.equal(observers.length,2);assert.deepEqual(calls,[]);
 assert.deepEqual(page.root.findAllByType('img').map(image=>image.props.src),[homes[15].images[0],homes[16].images[0]]);
 await act(async()=>observers[0].callback([{isIntersecting:false}]));assert.deepEqual(calls,[]);
 await act(async()=>{for(const observer of observers)observer.callback([{isIntersecting:true}]);});await settle();
 assert.deepEqual(calls,[listingPartUrl('photos',current.content.listingParts.photoGroups[0])]);
 assert.deepEqual(galleries(),[3,3,3]);assert.ok(observers.every(observer=>observer.done));
});

test('keyword results wait for the full descriptions instead of claiming there is no match',async t=>{
 const calls=[];let answer;
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true,fetch:url=>{calls.push(String(url));return new Promise(resolve=>{answer=resolve;});}});
 const current=site(),{HomesPage}=loader({...searchStubs(current,'q=observatory'),'./search-form':{SearchForm:()=>null}})('components/homes-page.tsx');
 const page=await mount(h(HomesPage)),shown=()=>page.root.findAllByType('article').map(node=>node.props['data-home']),empty=()=>page.root.findAll(node=>String(node.props.className||'').includes('empty-state')&&typeof node.type==='string').length;
 assert.deepEqual(calls,[listingPartUrl('text',current.content.listingParts.text)]);
 assert.match(text(page.root),/Checking listing descriptions/);assert.equal(empty(),0);
 await act(async()=>answer(new Response(listingPartFile('text',homes).body)));await settle();
 assert.deepEqual(shown(),['home-7']);assert.doesNotMatch(text(page.root),/Checking listing descriptions/);
});

test('a failed description download is stated and leaves the other matches usable',async t=>{
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true,fetch:async()=>new Response(null,{status:503})});
 for(const [query,homesShown,emptyStates] of [['q=observatory',[],1],['q=GH-7',['home-7'],0]]){
  const {HomesPage}=loader({...searchStubs(site(),query),'./search-form':{SearchForm:()=>null}})('components/homes-page.tsx'),page=await mount(h(HomesPage));await settle();
  assert.match(text(page.root),/Full descriptions couldn’t be searched/);
  assert.deepEqual(page.root.findAllByType('article').map(node=>node.props['data-home']),homesShown);
  assert.equal(page.root.findAll(node=>typeof node.type==='string'&&String(node.props.className||'').includes('empty-state')).length,emptyStates);
 }
});

test('the search box downloads descriptions only after someone types a keyword',async t=>{
 const calls=[];
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true,fetch:async url=>{calls.push(String(url));return new Response(listingPartFile('text',homes).body);}});
 const {SearchForm}=loader(searchStubs(site()))('components/search-form.tsx'),page=await mount(h(SearchForm,{})),input=()=>page.root.findByProps({name:'q'});
 await settle();assert.deepEqual(calls,[]);
 for(const value of ['obs','observatory']){await act(async()=>input().props.onChange({target:{value}}));await settle();}
 assert.equal(calls.length,1);assert.match(text(page.root),/1 matching rental/);
 assert.deepEqual(page.root.findAllByType('a').map(node=>node.props.href),['/homes/home-7']);
});

test('opening a home replaces its shortened row with the complete listing',async t=>{
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true});
 const current=site({setContent:update=>{current.content=update(current.content);}}),{usePublishedProperty}=loader({'./site-context':{useSite:()=>current}})('components/use-published-property.ts');
 let seen;const Probe=()=>{seen=usePublishedProperty('home-7',homes[7]).property;return null;};
 await mount(h(Probe));
 assert.equal(seen,homes[7]);assert.equal(current.content.properties.find(row=>row.id==='home-7'),homes[7]);
 // A newer complete row, such as a staff save, still wins over an older page.
 const saved={...homes[7],updated_at:'2026-12-20T00:00:00Z',title_en:'Saved'};current.content={...current.content,properties:[saved]};
 await mount(h(Probe));assert.equal(seen,saved);
});

test('moving between pages reuses downloaded listings, then renews them from the site after five minutes',async t=>{
 const advance=clock(t),requests=[],asked=[],browser=new EventTarget();let pathname='/en/homes',brokenTable='',current,siteAnswer;
 // The same content this site embeds in a page.
 const published=async path=>{const live=await readPublishedContent(database(),undefined,path);return Response.json({content:['/','/homes'].includes(path)?listingPageContent(live,path):live});};
 siteAnswer=published;
 browser.location=new URL(pathname,'https://www.garyhome.vn');browser.history={replaceState(){}};
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true,window:browser,navigator:{onLine:true,language:'en-US'},localStorage:{getItem:()=>null,setItem(){},removeItem(){}},
  document:Object.assign(new EventTarget(),{visibilityState:'visible',cookie:'',documentElement:{lang:'en',dataset:{}}}),
  fetch:async url=>{
   if(String(url).startsWith('/api/content')){asked.push(String(url));return siteAnswer(String(url).slice('/api/content'.length)||'/');}
   assert.fail('Unexpected request: '+url);
  }});
 const {SiteProvider,useSite}=loader({'next/navigation':{usePathname:()=>pathname,useRouter:()=>({push(){},replace(){}})},'./form-validation':{FormValidationMessages:()=>null},'./swipe-toast':{SwipeToast:()=>null},
  './react-bits/lattice-loader':{LatticeLoader:()=>null},'@/lib/browser-client':{browserClient:()=>new Promise(()=>{}),publicBrowserClient:()=>database(requests,tables,table=>table===brokenTable)}})('components/site-context.tsx');
 const initial={content:listingPageContent(await readPublishedContent(database(),undefined,'/homes'),'/homes'),contentPath:'/homes',configured:true,error:false,publicPath:pathname,seedPreview:false,
  backend:{configured:true,url:'https://listing-parts-test.invalid',publishableKey:'sb_publishable_test'},
  exchangeRate:{usdToVnd:25000,updatedAt:new Date().toISOString(),nextUpdateAt:new Date(Date.now()+86400000).toISOString()}};
 const Probe=()=>{current=useSite();return null;},view=()=>h(SiteProvider,{initial},h(Probe));
 const renderer=await mount(view());await settle();
 const go=async next=>{requests.length=0;asked.length=0;pathname=next;browser.location=new URL(next,browser.location);await act(async()=>renderer.update(view()));const immediately=current.content.properties.length;await settle();return {immediately,read:requests.map(call=>call.table),site:[...asked]};};

 assert.deepEqual(requests,[],'the page that just loaded is not read again');
 const detail=await go('/en/homes/home-3');assert.deepEqual([detail.site,detail.read],[['/api/content/homes/home-3'],[]],'the site answers, and Supabase is not asked');
 assert.equal(current.content.properties.find(row=>row.id==='home-3').description_en,'Long description 3');
 assert.deepEqual(await go('/en/homes'),{immediately:20,read:[],site:[]},'going back needs no download');
 assert.equal(current.content.listingParts.photoGroups.length,1);assert.deepEqual(current.content.listingParts.photoGroups,initial.content.listingParts.photoGroups);
 brokenTable='site_activities';assert.equal((await go('/vi')).immediately,20);assert.equal(current.backendError,true);assert.equal(current.content.properties.length,20);
 brokenTable='';await go('/vi/homes');assert.equal(current.backendError,false);
 const home=await go('/vi');assert.deepEqual([...new Set(home.read)],['site_activities'],'the home page adds only its activities');assert.equal(current.content.activities.length,1);
 for(const next of ['/vi/saved','/vi/neighbourhoods','/vi/homes','/vi'])assert.deepEqual(await go(next),{immediately:20,read:[],site:[]},next);
 // The copies above were made before staff saved this card order.
 await act(async()=>current.setPropertyOrder('home',['home-5']));const order=()=>current.content.propertyOrders.home;
 for(const next of ['/vi/homes','/vi']){await go(next);assert.deepEqual(order(),['home-5'],next);}
 advance(5*60_000+1);
 const renewed=await go('/vi/homes');assert.deepEqual([renewed.site,renewed.read],[['/api/content/homes'],[]]);assert.deepEqual(order(),['home-5'],'an older copy from the site does not bring the old order back');
 assert.equal(current.content.properties.length,20);assert.equal(current.content.properties.at(-1).photo_count,3,'later cards still start with their cover');

 // Supabase remains the way out when the site cannot answer.
 for(const [name,answer] of Object.entries({
  'an error':async()=>Response.json({error:'unavailable'},{status:503}),'a page instead of data':async()=>new Response('<!DOCTYPE html>'),
  'an unexpected answer':async()=>Response.json({configured:true}),'no connection':async()=>{throw new TypeError('Failed to fetch');},
 })){
  siteAnswer=answer;advance(5*60_000+1);
  const direct=await go(pathname==='/vi/homes'?'/vi/saved':'/vi/homes');
  assert.equal(direct.site.length,1,name);assert.ok(direct.read.includes('home_public_properties'),name);
  assert.equal(requests.find(call=>call.table==='home_public_properties').select,LISTING_CARD_COLUMNS);
  assert.equal(current.backendError,false,name);assert.equal(current.content.properties.length,20,name);
 }
 siteAnswer=published;brokenTable='home_public_properties';advance(5*60_000+1);await go('/vi');
 assert.equal(current.backendError,false,'the site alone is enough');
 brokenTable='';await go('/admin');
 const edited=await go('/vi/homes');assert.ok(edited.read.includes('home_public_properties'),'edits made in Studio appear on the next public page');assert.deepEqual(edited.site,[]);
 assert.deepEqual(order(),['home-19','home-18'],'pages after Studio come from the database, with the order it has now');
 assert.equal(current.content.properties.length,20);
});

test('visible links do not request pages in the background unless asked to',async t=>{
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true});
 const seen=[],{default:Link}=loader({'next/link':{__esModule:true,default:props=>{seen.push([props.href,props.prefetch]);return null;}},'next/navigation':{usePathname:()=>'/vi/homes'},'./site-context':{useSite:()=>({language:'vi'})}})('components/localized-link.tsx');
 await mount(h('nav',null,h(Link,{href:'/contact'}),h(Link,{href:'/about',prefetch:true})));
 assert.deepEqual(seen,[['/vi/contact',false],['/vi/about',true]]);
});

test('small photo copies match their declared width and the current source photo',async()=>{
 const read=name=>JSON.parse(fs.readFileSync(path.join(root,'data',name),'utf8')),file=url=>path.join(root,'public',url);
 const variants=read('bundled-image-variants.json'),sources=new Map(Object.entries(read('activity-photo-variants.json')).map(([source,photo])=>[photo.display.src,source])),listed=new Set();
 for(const [image,copies] of Object.entries(variants))for(const copy of copies){
  assert.equal((await sharp(file(copy.url)).metadata()).width,copy.width,copy.url);
  if(!copy.url.startsWith('/images/optimized/'))continue;
  // Browsers keep these for a year, so a changed photo must get a new file name.
  listed.add(path.basename(copy.url));
  assert.ok(copy.url.includes('-'+createHash('sha256').update(fs.readFileSync(file(sources.get(image)??image))).digest('hex').slice(0,12)+'-'),copy.url+' was made from an older photo');
 }
 assert.deepEqual(fs.readdirSync(file('/images/optimized')).filter(name=>!listed.has(name)),[]);
 const area=areaPhotograph('/images/neighbourhoods/cau-giay.jpg').srcSet.split(', ');
 assert.match(area[0],/^\/images\/optimized\/cau-giay-[0-9a-f]{12}-480w\.webp 480w$/);assert.equal(area.at(-1),'/images/neighbourhoods/cau-giay.jpg 1920w');
 assert.match(areaPhotograph('/images/area-ba-dinh.jpg').srcSet,/^\/images\/optimized\/area-ba-dinh-[0-9a-f]{12}-1500w\.webp 1500w$/,'a low, wide banner is cropped by height, so it has no narrower copy');
});

test('browser cache rules cover real folders once and leave unversioned shared files alone',()=>{
 const config=fs.readFileSync(path.join(root,'netlify.toml'),'utf8');
 const all=[...config.matchAll(/^\[\[headers\]\]\n {2}for = "(\/[^"]+?)(\*?)"\n {2}\[headers\.values\]\n {4}Cache-Control = "([^"]+)"$/gm)].map(match=>({folder:match[1],whole:match[2]==='*',value:match[3]}));
 assert.equal(all.length,config.split('[[headers]]').length-1);
 // The shared menu's manifest.json keeps its name between releases, so browsers check it every time.
 const menu='/shared/gary-apps/v1/';assert.deepEqual(all.filter(rule=>rule.folder===menu).map(rule=>rule.value),['public, max-age=0, must-revalidate']);
 const rules=all.filter(rule=>rule.whole&&rule.folder!==menu),icons=all.filter(rule=>!rule.whole);
 assert.deepEqual(icons.map(rule=>rule.folder).sort(),['/apple-touch-icon.png','/favicon-192.png','/favicon.ico','/favicon.png','/favicon.svg']);
 for(const {folder,value} of icons){assert.ok(fs.statSync(path.join(root,'public',folder)).isFile(),folder);assert.equal(value,'public, max-age=604800, stale-while-revalidate=2592000');}
 // Two exceptions: the secret scanner skips the public Supabase URL and nothing else, and the older listing photos have their own address.
 const build=/^\[build\.environment\]\n {2}SECRETS_SCAN_OMIT_KEYS = "INTAKE_EMAIL_SUPABASE_URL"\n {2}NEXT_PUBLIC_SUPABASE_PHOTO_ORIGIN = "https:\/\/[^"]+"\n\n/m;
 assert.match(config,build);assert.doesNotMatch(config.replace(build,''),/^\[(?!\[headers\]\])|^\s*SECRETS_SCAN/m,'this file otherwise sets headers only');
 for(const {folder,value} of rules){
  assert.ok(fs.statSync(path.join(root,'public',folder)).isDirectory(),folder);
  assert.equal(value,folder==='/images/optimized/'?'public, max-age=31536000, immutable':'public, max-age=604800, stale-while-revalidate=2592000');
  assert.deepEqual(rules.filter(rule=>rule.folder.startsWith(folder)).length,1,folder+' overlaps another rule');
  assert.doesNotMatch(folder,/^\/(shared|_next|api|catalogue)\//);
 }
});

test('the homes page shows 24 cards at a time and restarts when the search changes',async t=>{
 globals(t,{IS_REACT_ACT_ENVIRONMENT:true,fetch:async()=>new Response(null,{status:503})});
 const many=Array.from({length:60},(_,i)=>({...homes[i%homes.length],id:'many-'+i,slug:'many-'+i})),current=site({content:{...content(),properties:many,propertyOrders:undefined}});
 let query='';const stubs=searchStubs(current);stubs['next/navigation'].useSearchParams=()=>new URLSearchParams(query);
 const {HomesPage}=loader({...stubs,'./search-form':{SearchForm:()=>null}})('components/homes-page.tsx');
 const page=await mount(h(HomesPage)),cards=()=>page.root.findAllByType('article').length,more=()=>page.root.findAll(node=>node.type==='button'&&/Show more homes/.test(text(node)));
 assert.equal(cards(),24);assert.match(text(more()[0]),/36/);
 await act(async()=>more()[0].props.onClick());assert.equal(cards(),48);
 const back=await mount(h(HomesPage));assert.equal(back.root.findAllByType('article').length,48,'Back keeps the place');
 query='sort=newest';await act(async()=>page.update(h(HomesPage)));assert.equal(cards(),24);
 query='';await act(async()=>page.update(h(HomesPage)));assert.equal(cards(),48);await act(async()=>more()[0].props.onClick());assert.equal(cards(),60);assert.equal(more().length,0);
});
