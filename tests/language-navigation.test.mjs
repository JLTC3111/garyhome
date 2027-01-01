import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import React from 'react';
import TestRenderer,{act} from 'react-test-renderer';
import ts from 'typescript';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);

// Keep the actual provider, language persistence and routing helpers. Substitute
// platform/network boundaries so these regressions never contact Auth or a DB.
async function harness(t,{url='/en/homes',storedLanguage='en',serverLanguage='en',backend}={}){
 const originals=new Map(),install=(key,value)=>{
  originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
  Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
 };
 const browser=new EventTarget();browser.location=new URL(url,'https://www.garyhome.vn');
 const page=Object.assign(new EventTarget(),{visibilityState:'visible',cookie:'gary-language='+storedLanguage,documentElement:{lang:serverLanguage,dataset:{languagePending:''}}});
 const storage=new Map([['gary-language',storedLanguage]]),navigation=[],network=[];
 let pathname=browser.location.pathname,site,renderer;
 browser.history={replaceState(_state,_title,href){
  navigation.push({method:'replaceState',href});
  browser.location=new URL(href,browser.location);pathname=browser.location.pathname;
 }};
 const router={push:(href,options)=>navigation.push({method:'push',href,options}),replace:(href,options)=>navigation.push({method:'replace',href,options})};
 install('window',browser);install('document',page);install('navigator',{onLine:true,language:storedLanguage==='vi'?'vi-VN':'en-US'});
 install('localStorage',{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)});
 install('IS_REACT_ACT_ENVIRONMENT',true);
 install('fetch',async input=>{
  network.push(String(input));
  if(String(input)==='/api/exchange-rate')return Response.json({rate:{usdToVnd:26000,updatedAt:new Date().toISOString(),nextUpdateAt:new Date(Date.now()+3600000).toISOString()}});
  assert.equal(String(input),'/api/config','Unexpected network request');
  return Response.json({configured:false});
 });
 const modules=new Map();
 function load(file){
  if(modules.has(file))return modules.get(file).exports;
  if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'));
  const module={exports:{}};modules.set(file,module);
  const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  function dependency(id){
   if(id==='next/navigation')return {usePathname:()=>pathname,useRouter:()=>router};
   if(id==='./form-validation')return {FormValidationMessages:()=>null};
   if(id==='./swipe-toast')return {SwipeToast:()=>null};
   if(id==='./react-bits/lattice-loader')return {LatticeLoader:()=>null};
   if(id==='@/lib/browser-client')return {browserClient(){assert.fail('Language navigation must not construct an authenticated client');},publicBrowserClient(){assert.fail('Unconfigured fixture must not construct a client');}};
   if(id.startsWith('.')||id.startsWith('@/')){
    const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);
    const resolved=[base,base+'.ts',base+'.tsx',base+'.json'].find(candidate=>fs.existsSync(candidate)&&fs.statSync(candidate).isFile());
    assert.ok(resolved,`Resolve ${id} from ${file}`);return load(resolved);
   }
   return require(id);
  }
  vm.runInThisContext('(function(exports,require,module){'+compiled+'\n})',{filename:file})(module.exports,dependency,module);
  return module.exports;
 }
 const {SiteProvider,useSite}=load(path.join(root,'components/site-context.tsx'));
 const initial={content:{properties:[],neighbourhoods:[],authors:[],activities:[],editorial:[],settings:{}},configured:false,error:false,publicPath:pathname,backend,exchangeRate:{usdToVnd:25000,updatedAt:new Date(Date.now()-60000).toISOString(),nextUpdateAt:new Date(Date.now()+3600000).toISOString()}};
 function Probe(){site=useSite();return React.createElement('span',null,site.t('Find a home','Tìm nhà'));}
 // These server props deliberately stay unchanged as the persistent layout
 // observes new usePathname values, including history back/forward traversal.
 // The dev server (vinext) changes the address in an effect around the page, so after the page's own effects.
 // Next.js, which runs the live site, changes it before them.
 let arriving;
 function Router({children}){React.useLayoutEffect(()=>{if(arriving){browser.location=arriving;arriving=undefined;}});return children;}
 const render=()=>React.createElement(Router,null,React.createElement(SiteProvider,{initial,initialLanguage:serverLanguage},React.createElement(Probe)));
 t.after(async()=>{
  if(renderer)await act(async()=>renderer.unmount());
  for(const [key,descriptor]of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
 });
 await act(async()=>{renderer=TestRenderer.create(render());});
 async function navigate(href,{addressLast=false}={}){
  const target=new URL(href,browser.location);pathname=target.pathname;
  if(addressLast)arriving=target;else browser.location=target;
  await act(async()=>renderer.update(render()));
 }
 async function storageLanguage(value){
  storage.set('gary-language',value);
  const event=Object.assign(new Event('storage'),{key:'gary-language',newValue:value});
  await act(async()=>browser.dispatchEvent(event));
 }
 return {renderer,browser,page,storage,navigation,network,navigate,storageLanguage,get site(){return site;}};
}

test('explicit URL language wins over stale server and browser preferences during hydration',async t=>{
 const h=await harness(t,{url:'/vi/homes?district=tay-ho#results',serverLanguage:'en',storedLanguage:'en'});
 assert.equal(h.site.language,'vi');assert.equal(h.site.publicPath,'/vi/homes');
 assert.equal(h.page.documentElement.lang,'vi');assert.equal(h.page.documentElement.dataset.languagePending,undefined);
 assert.equal(h.storage.get('gary-language'),'en','a shared URL does not overwrite the saved preference');assert.equal(h.site.t('Find a home','Tìm nhà'),'Tìm nhà');
 assert.deepEqual(h.navigation,[]);assert.deepEqual(h.network,['/api/config']);
});

test('connection settings that come with the page are not requested again',async t=>{
 const h=await harness(t,{backend:{configured:false,url:'',publishableKey:''}});
 assert.equal(h.site.sessionPhase,'ready');assert.deepEqual(h.network,[]);
 await act(async()=>h.site.reconnect());
 assert.deepEqual(h.network,['/api/config'],'a later reconnection asks the server');assert.equal(h.site.sessionPhase,'ready');
});

test('a tab checks the exchange rate only while someone can see it',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date'],now:Date.UTC(2026,11,25,4)});
 const h=await harness(t),asked=()=>h.network.filter(url=>url==='/api/exchange-rate').length;
 const wait=minutes=>act(async()=>t.mock.timers.tick(minutes*60_000)),look=hidden=>{h.page.hidden=hidden;return act(async()=>h.page.dispatchEvent(new Event('visibilitychange')));};
 await wait(5);assert.equal(asked(),1);assert.equal(h.site.exchangeRate.usdToVnd,26000);
 await look(true);await wait(60);assert.equal(asked(),1,'nothing is downloaded in the background');
 await look(false);assert.equal(asked(),2,'the rate is current when someone returns');
 await look(true);await wait(1);await look(false);assert.equal(asked(),2,'a short absence asks nothing');
});

test('persistent provider follows back/forward pathname changes without fresh server props or lost filters',async t=>{
 const h=await harness(t,{url:'/en/homes?district=tay-ho&sort=price#results'});
 const visits=['/vi/homes?district=tay-ho&sort=price#results','/en/homes?district=tay-ho&sort=price#results','/vi/homes?district=tay-ho&sort=price#results'];
 for(const href of visits){
  const saved=href.startsWith('/vi')?'en':'vi';
  h.storage.set('gary-language',saved);
  await h.navigate(href);
  const language=href.startsWith('/vi')?'vi':'en';
  assert.equal(h.site.language,language);assert.equal(h.page.documentElement.lang,language);
  assert.equal(h.site.publicPath,'/'+language+'/homes');assert.equal(h.storage.get('gary-language'),saved);
  assert.equal(h.site.t('Find a home','Tìm nhà'),language==='vi'?'Tìm nhà':'Find a home');
  assert.equal(h.browser.location.pathname+h.browser.location.search+h.browser.location.hash,href);
 }
 assert.deepEqual(h.navigation,[],'History traversal must not create replacement/push loops');
 assert.deepEqual(h.network,['/api/config'],'Language history must not reconnect or refetch private data');
});

test('language switch replaces the listing URL in place and keeps repeated query values and fragment',async t=>{
 const h=await harness(t,{url:'/en/homes/can-ho-tay-ho?amenity=Balcony&amenity=Lake+view&currency=VND#availability'});
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(h.site.language,'vi');assert.equal(h.page.documentElement.lang,'vi');
 assert.deepEqual(h.navigation,[{method:'replaceState',href:'/vi/homes/can-ho-tay-ho?amenity=Balcony&amenity=Lake+view&currency=VND#availability'}]);
 assert.equal(h.storage.get('gary-language'),'vi');
 await h.navigate(h.navigation[0].href);
 await act(async()=>h.site.setLanguage('en'));
 assert.deepEqual(h.navigation[1],{method:'replaceState',href:'/en/homes/can-ho-tay-ho?amenity=Balcony&amenity=Lake+view&currency=VND#availability'});
 assert.equal(h.storage.get('gary-language'),'en');
 assert.deepEqual(h.network,['/api/config']);
});

test('one click changes the language for good when the address changes after the page, as on the dev server',async t=>{
 const h=await harness(t,{url:'/en/homes?district=tay-ho#results'});
 for(const language of ['vi','en','vi']){
  await act(async()=>h.site.setLanguage(language));assert.equal(h.site.language,language);
  await h.navigate(h.navigation.at(-1).href,{addressLast:true});
  assert.equal(h.site.language,language,'the new page keeps the language that was chosen');assert.equal(h.page.documentElement.lang,language);
  assert.equal(h.browser.location.pathname+h.browser.location.search+h.browser.location.hash,`/${language}/homes?district=tay-ho#results`);
 }
 assert.equal(h.navigation.length,3,'each change needs one click');
});

test('cross-tab language storage updates cannot override an explicit locale URL',async t=>{
 const h=await harness(t,{url:'/vi/tips-and-news/hanoi-update?ref=newsletter#sources',serverLanguage:'vi',storedLanguage:'vi'});
 const before=h.browser.location.href;
 await h.storageLanguage('en');
 assert.equal(h.site.language,'vi');assert.equal(h.storage.get('gary-language'),'en','the other tab owns its preference change');assert.equal(h.page.documentElement.lang,'vi');
 assert.equal(h.browser.location.href,before);assert.deepEqual(h.navigation,[]);
});

test('private portal and auth language preferences do not prefix or navigate their routes',async t=>{
 const h=await harness(t,{url:'/admin?section=team#profile',storedLanguage:'vi'});
 assert.equal(h.site.language,'vi');
 await act(async()=>h.site.setLanguage('en'));
 assert.equal(h.site.language,'en');assert.deepEqual(h.navigation,[]);
 await h.navigate('/auth/reset?mode=password#form');
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(h.site.language,'vi');assert.deepEqual(h.navigation,[]);
 assert.equal(h.browser.location.pathname+h.browser.location.search+h.browser.location.hash,'/auth/reset?mode=password#form');
 assert.deepEqual(h.network,['/api/config']);
});

test('explicit language selection pushes translated catalogue and feedback routes without losing filters',async t=>{
 const suffix='?amenity=Balcony&amenity=Lake+view&currency=VND#results';
 const h=await harness(t,{url:'/en/homes'+suffix});
 await act(async()=>h.site.setLanguage('vi'));
 assert.deepEqual(h.navigation,[{method:'push',href:'/vi/homes'+suffix,options:{scroll:false}}]);
 assert.equal(h.storage.get('gary-language'),'vi');
 await h.navigate('/vi/feedback');
 await act(async()=>h.site.setLanguage('en'));
 assert.deepEqual(h.navigation[1],{method:'push',href:'/en/feedback',options:{scroll:false}});
 assert.equal(h.storage.get('gary-language'),'en');
 assert.deepEqual(h.network,['/api/config']);
});
