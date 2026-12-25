import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import ts from 'typescript';
import * as localizedRoutes from '../lib/localized-routes.ts';

const require = createRequire(import.meta.url);
function loadSource(path, imports, globals) {
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }
  }).outputText;
  const script = new vm.Script('(function(exports,require,module){' + source + '\n})');
  const load = globals ? script.runInNewContext(globals) : script.runInThisContext();
  load(module.exports, id => imports[id] ?? require(id), module);
  return module.exports;
}

const themeImports = { './public-routes': { PUBLIC_LANDING_PATHS: ['/'] }, './localized-routes': localizedRoutes };
const preferences = loadSource('../lib/public-theme.ts', themeImports);
const key = preferences.HOME_THEME_STORAGE_KEY;
function loadProvider(imports = {}) {
  return loadSource('../components/public-theme-provider.tsx', {
    'next/navigation': { usePathname: () => '/en' },
    '@/lib/public-theme': preferences,
    ...imports
  }).PublicThemeProvider;
}

function browser({stored=null,cookie='',systemDark=false,hour=12,hostname='www.garyhome.vn',storageBlocked=false,lessMotion=false,fades=true}={}) {
  const media = new EventTarget(), document = new EventTarget(), window = new EventTarget();
  const attributes = {}, cookieWrites = [], scheduled = new Map(), bars = [], changes = [];
  let timer = 0;
  media.matches = systemDark;
  document.documentElement = {dataset:{},style:{},setAttribute(name,value){attributes[name]=value;}};
  Object.defineProperty(document,'cookie',{get:()=>cookie,set:value=>{cookie=value;cookieWrites.push(value);}});
  window.location = {hostname,protocol:hostname==='localhost'?'http:':'https:'};
  window.cookieStore = new EventTarget();
  window.matchMedia = query => query.includes('reduced-motion') ? {matches:lessMotion} : media;
  document.querySelector = selector => {assert.equal(selector,'meta[name="theme-color"]');return bars[0] ?? null;};
  document.createElement = tag => ({tag});
  document.head = {appendChild:node=>bars.push(node)};
  // A real browser runs the change just before the next frame, not at once.
  if (fades) document.startViewTransition = change => {changes.push(change);return {ready:Promise.reject(Error('Another fade took over'))};};
  window.setTimeout = fn => {scheduled.set(++timer,fn);return timer;};
  window.clearTimeout = id => scheduled.delete(id);
  const Date = class {getHours(){return hour;}static now(){return 0;}};
  vm.runInNewContext(preferences.HOME_THEME_PREFERENCE_BOOTSTRAP,{window,document,Event,Date,localStorage:{
    getItem(name){assert.equal(name,key);if(storageBlocked)throw Error('Storage unavailable');return stored;},
    setItem(name,value){assert.equal(name,key);if(storageBlocked)throw Error('Storage unavailable');stored=value;},
  }});
  return {window,document,media,attributes,cookieWrites,bars,changes,frame:()=>changes.splice(0).forEach(change=>change()),stored:()=>stored,timers:()=>scheduled.size,
    advance(value){hour=value;const frame=[...scheduled.values()];frame.forEach(fn=>fn());}};
}

test('Home sets the resolved appearance in the head before content, even without storage',()=>{
  const layout=fs.readFileSync(new URL('../app/layout.tsx',import.meta.url),'utf8');
  assert.ok(layout.indexOf('id="gary-home-theme-bootstrap"') < layout.indexOf('<body>'));
  for (const [stored,hour,expected,cookie='',storageBlocked=false] of [
    [null,12,'light'],[null,22,'dark'],['system',22,'dark'],['system',12,'light'],
    ['light',22,'light'],['dark',12,'dark'],['invalid',22,'dark'],
    ['light',12,'dark',`${key}=dark`],[null,22,'light',`another=1; ${key}=light`],
    ['dark',12,'light',`${key}=system; another=1`],['dark',12,'dark',`${key}=invalid`],
    [null,12,'dark',`${key}=dark`,true],['automatic',12,'light'],
  ]) {
    const h=browser({stored,hour,cookie,storageBlocked});
    assert.equal(h.attributes['data-home-theme'],expected,`${stored} / ${cookie}`);
    assert.equal(h.document.documentElement.style.colorScheme,undefined,'route styles control the native color scheme');
  }
  assert.equal(browser().cookieWrites.length,0,'an implicit Automatic default creates no cookie');
});

test('Home migrates System to Automatic, follows local time and preserves explicit choices',()=>{
  const h=browser({stored:'system',systemDark:true,hour:12,fades:false});
  const resolved=()=>h.attributes['data-home-theme'];
  assert.equal(h.stored(),'automatic');
  assert.match(h.document.cookie,/gary-home-theme=automatic/);
  assert.equal(h.attributes['data-home-theme-preference'],'automatic');
  assert.equal(resolved(),'light');assert.equal(h.timers(),1);
  h.media.matches=false;h.media.dispatchEvent(new Event('change'));assert.equal(resolved(),'light');
  h.advance(18);assert.equal(resolved(),'dark');h.advance(6);assert.equal(resolved(),'light');
  h.window.setGaryHomeTheme('light');assert.equal(h.stored(),'light');assert.equal(h.timers(),0);
  h.advance(22);assert.equal(resolved(),'light');
  h.window.setGaryHomeTheme('automatic');assert.equal(resolved(),'dark');
  const legacyCookie=browser({stored:'light',cookie:`${key}=system`});
  assert.equal(legacyCookie.stored(),'automatic');
  assert.match(legacyCookie.document.cookie,/gary-home-theme=automatic/);
});

test('Home migrates saved choices and synchronizes cookies on supported production hosts',()=>{
  for (const hostname of ['www.garyhome.vn','staff.garyhome.vn','preview.example.org','localhost']) {
    const h=browser({hostname,stored:'light',fades:false});
    const base=`${key}=light; Path=/; Max-Age=31536000; SameSite=Lax`;
    const suffix=hostname.endsWith('.garyhome.vn')?'; Domain=garyhome.vn; Secure':hostname==='localhost'?'':'; Secure';
    assert.equal(h.cookieWrites[0],base+suffix);
    h.document.cookie=`${key}=dark`;
    h.window.cookieStore.dispatchEvent(Object.assign(new Event('change'),{changed:[{name:key}]}));
    assert.equal(h.attributes['data-home-theme'],'dark');
    h.document.cookie=`${key}=light`;
    h.window.dispatchEvent(new Event('pageshow'));
    assert.equal(h.attributes['data-home-theme'],'light');
  }
});

test('the phone or computer never decides the theme, and a saved Device choice becomes Auto',()=>{
  for(const saved of [{stored:'device'},{cookie:`${key}=device`},{stored:'device',cookie:`${key}=device`}])for(const systemDark of [true,false]){
    const h=browser({...saved,systemDark,hour:12,fades:false}),resolved=()=>h.attributes['data-home-theme'];
    assert.equal(h.attributes['data-home-theme-preference'],'automatic');assert.equal(resolved(),'light');assert.equal(h.timers(),1,'the clock decides');
    h.media.matches=!systemDark;h.media.dispatchEvent(new Event('change'));assert.equal(resolved(),'light');
    h.window.setGaryHomeTheme('device');assert.equal(h.attributes['data-home-theme-preference'],'automatic','the choice is gone');
    h.window.setGaryHomeTheme('dark');assert.equal(resolved(),'dark');assert.match(h.document.cookie,/gary-home-theme=dark/);assert.equal(h.stored(),'dark');
  }
});

test('a theme change fades once, and changes at once when a fade is unwanted or impossible',()=>{
  const h=browser({stored:'light'}),resolved=()=>h.attributes['data-home-theme'];
  let told=0;h.window.addEventListener('gary-home:theme',()=>{told++;assert.equal(h.window.garyHomeTheme.resolved,resolved());});
  assert.equal(resolved(),'light','the first paint never waits for a fade');assert.equal(h.changes.length,0);
  h.window.setGaryHomeTheme('dark');
  // Saving the choice makes the browser report a cookie change while the fade is still starting.
  h.window.cookieStore.dispatchEvent(Object.assign(new Event('change'),{changed:[{name:key}]}));h.window.dispatchEvent(new Event('focus'));
  assert.equal(h.changes.length,1,'one fade');assert.equal(resolved(),'light');h.frame();assert.equal(resolved(),'dark');assert.equal(told,1);
  h.window.setGaryHomeTheme('light');h.window.setGaryHomeTheme('dark');h.frame();assert.equal(resolved(),'dark','quick changes end on the last choice');
  const evening=browser({stored:'light',hour:20});evening.window.setGaryHomeTheme('dark');evening.window.setGaryHomeTheme('automatic');evening.frame();
  assert.equal(evening.attributes['data-home-theme-preference'],'automatic','a fade that starts late does not bring back an earlier choice');
  h.window.setGaryHomeTheme('automatic');h.frame();h.window.setGaryHomeTheme('light');assert.equal(h.changes.length,0,'the same colours need no fade');assert.equal(h.attributes['data-home-theme-preference'],'light');
  h.document.hidden=true;h.window.setGaryHomeTheme('dark');assert.equal(resolved(),'dark');assert.equal(h.changes.length,0);
  const still=browser({stored:'light',lessMotion:true});still.window.setGaryHomeTheme('dark');assert.equal(still.attributes['data-home-theme'],'dark');assert.equal(still.changes.length,0);
  const older=browser({stored:'light',fades:false});older.window.setGaryHomeTheme('dark');assert.equal(older.attributes['data-home-theme'],'dark');
});

test('the server expects the theme a visitor in Hanoi has at that hour',()=>{
  for(let hour=0;hour<24;hour++){
    const night=browser({hour:(hour+7)%24}).attributes['data-home-theme']==='dark';
    assert.equal(preferences.hanoiAfterDark(new Date(Date.UTC(2026,11,25,hour,59))),night,`${hour}:59 UTC`);
  }
});

test('the phone browser bar matches the header in both themes',()=>{
  const h=browser({stored:'light',fades:false}),css=fs.readFileSync(new URL('../app/public-theme.css',import.meta.url),'utf8');
  assert.deepEqual(h.bars.map(bar=>[bar.name,bar.content]),[['theme-color','#f0f4e7']]);
  h.window.setGaryHomeTheme('dark');assert.equal(h.bars.length,1,'the same tag is used again');
  assert.match(css,new RegExp(`--home-background:${h.bars[0].content};`));
});

test('client navigation keeps the existing Home route theme scope',async t=>{
  const prior=globalThis.document;
  globalThis.document={documentElement:{dataset:{}}};
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  let pathname='/en',renderer;
  const Provider=loadProvider({'next/navigation':{usePathname:()=>pathname}});
  t.after(async()=>{await act(async()=>renderer?.unmount());globalThis.document=prior;delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
  await act(async()=>{renderer=TestRenderer.create(React.createElement(Provider));});
  for (const [route,scope] of [['/account','true'],['/saved','true'],['/login','true'],['/admin','false']]) {
    pathname=route;
    await act(async()=>renderer.update(React.createElement(Provider)));
    assert.equal(document.documentElement.dataset.homePublic,scope);
  }
});
