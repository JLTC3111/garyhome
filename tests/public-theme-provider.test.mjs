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

function browser({stored=null,cookie='',systemDark=false,hour=12,hostname='www.garyhome.vn',storageBlocked=false}={}) {
  const media = new EventTarget(), document = new EventTarget(), window = new EventTarget();
  const attributes = {}, cookieWrites = [], scheduled = new Map();
  let timer = 0;
  media.matches = systemDark;
  document.documentElement = {dataset:{},style:{},setAttribute(name,value){attributes[name]=value;}};
  Object.defineProperty(document,'cookie',{get:()=>cookie,set:value=>{cookie=value;cookieWrites.push(value);}});
  window.location = {hostname,protocol:hostname==='localhost'?'http:':'https:'};
  window.cookieStore = new EventTarget();
  window.matchMedia = () => media;
  window.setTimeout = fn => {scheduled.set(++timer,fn);return timer;};
  window.clearTimeout = id => scheduled.delete(id);
  const Date = class {getHours(){return hour;}static now(){return 0;}};
  vm.runInNewContext(preferences.HOME_THEME_PREFERENCE_BOOTSTRAP,{window,document,Event,Date,localStorage:{
    getItem(name){assert.equal(name,key);if(storageBlocked)throw Error('Storage unavailable');return stored;},
    setItem(name,value){assert.equal(name,key);if(storageBlocked)throw Error('Storage unavailable');stored=value;},
  }});
  return {window,document,media,attributes,cookieWrites,stored:()=>stored,timers:()=>scheduled.size,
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
  const h=browser({stored:'system',systemDark:true,hour:12});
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
    const h=browser({hostname,stored:'light'});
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

test('client navigation keeps the existing Home route theme scope',async t=>{
  const prior=globalThis.document;
  globalThis.document={documentElement:{dataset:{}}};
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  let pathname='/en',renderer;
  const Provider=loadProvider({'next/navigation':{usePathname:()=>pathname}});
  t.after(async()=>{await act(async()=>renderer?.unmount());globalThis.document=prior;delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
  await act(async()=>{renderer=TestRenderer.create(React.createElement(Provider));});
  for (const [route,scope] of [['/account','true'],['/saved','true'],['/admin','false']]) {
    pathname=route;
    await act(async()=>renderer.update(React.createElement(Provider)));
    assert.equal(document.documentElement.dataset.homePublic,scope);
  }
});
