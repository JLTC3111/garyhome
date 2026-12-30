import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { renderToString } from 'react-dom/server';
import ts from 'typescript';
import * as studioHover from '../lib/studio-hover.ts';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
function loader(){
 const modules=new Map();
 function load(file){
  if(modules.has(file))return modules.get(file).exports;
  const loaded={exports:{}};modules.set(file,loaded);
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  const dep=id=>{
   if(!id.startsWith('.'))return require(id);
   const base=path.resolve(path.dirname(file),id);
   const resolved=[base,base+'.ts',base+'.tsx',base+'.js'].find(candidate=>fs.existsSync(candidate)&&fs.statSync(candidate).isFile());
   assert.ok(resolved,`Resolve ${id} from ${file}`);return load(resolved);
  };
  vm.runInThisContext('(function(exports,require,module){'+js+'\n})',{filename:file})(loaded.exports,dep,loaded);
  return loaded.exports;
 }
 return {components:load(root+'/shared/gary-apps/gary-apps.tsx'),catalogue:load(root+'/shared/gary-apps/catalogue.ts')};
}

async function harness(t,kind='menu',initial={}){
 const oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document'),oldAct=Object.getOwnPropertyDescriptor(globalThis,'IS_REACT_ACT_ENVIRONMENT');
 const document=new EventTarget(),listeners=new Set(),add=document.addEventListener.bind(document),remove=document.removeEventListener.bind(document);
 document.addEventListener=(type,handler)=>{listeners.add(handler);add(type,handler);};document.removeEventListener=(type,handler)=>{listeners.delete(handler);remove(type,handler);};
 Object.defineProperty(globalThis,'document',{value:document,writable:true,configurable:true});Object.defineProperty(globalThis,'IS_REACT_ACT_ENVIRONMENT',{value:true,writable:true,configurable:true});
 const {components}=loader(),Component=kind==='menu'?components.GaryAppsMenu:components.GaryAppsDirectory;
 let renderer,follows=0,opens=0;const focus=[],nodes=new Map();
 const props={language:'en',currentApp:'home',onFollow:()=>follows++,onOpen:()=>opens++,...initial};
 const links=()=>renderer.root.findAllByType('a').map(node=>{if(!nodes.has(node.props.href))nodes.set(node.props.href,{href:node.props.href,focus:()=>focus.push(node.props.href)});return nodes.get(node.props.href);});
 const summary={focus:()=>focus.push('summary')},details={querySelectorAll:()=>links(),contains:target=>target===summary||[...nodes.values()].includes(target)};
 await act(async()=>{renderer=TestRenderer.create(React.createElement(Component,props),{createNodeMock:element=>element.type==='details'?details:element.type==='summary'?summary:null});});
 const update=async values=>{Object.assign(props,values);await act(async()=>renderer.update(React.createElement(Component,props)));};
 const toggle=async()=>{await act(async()=>renderer.root.findByType('summary').props.onClick({preventDefault(){}}));};
 const key=async(value,target=summary)=>{let prevented=false;await act(async()=>renderer.root.findByType('details').props.onKeyDown({key:value,target,preventDefault(){prevented=true;},stopPropagation(){}}));return prevented;};
 t.after(async()=>{await act(async()=>renderer.unmount());if(oldDocument)Object.defineProperty(globalThis,'document',oldDocument);else delete globalThis.document;if(oldAct)Object.defineProperty(globalThis,'IS_REACT_ACT_ENVIRONMENT',oldAct);else delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
 return {renderer,props,document,listeners,summary,details,links,focus,update,toggle,key,get follows(){return follows;},get opens(){return opens;}};
}

test('the shared catalogue uses the three confirmed sites and rejects cross-origin overrides',()=>{
 const {catalogue:{GARY_APPS,GARY_GOALS,garyAppHref}}=loader();
 assert.deepEqual(GARY_APPS.map(app=>app.url),['https://garyhome.vn/','https://jobs.garyhome.vn/','https://visa.garyhome.vn/']);
 assert.equal(GARY_APPS.length,3);assert.equal(GARY_GOALS.length,4);assert.equal(GARY_GOALS.find(goal=>goal.id==='travel').app,'jobs');
 assert.equal(garyAppHref('home','/homes','home'),'/homes');assert.equal(garyAppHref('jobs','/#opportunities','home'),'https://jobs.garyhome.vn/#opportunities');assert.equal(garyAppHref('jobs','/#life','jobs'),'/#life');
 for(const bad of ['https://elsewhere.invalid/','//elsewhere.invalid/path','javascript:alert(1)'])assert.throws(()=>garyAppHref('jobs',bad));
});

test('Netlify lets other sites read the shared menu files, as next.config.ts does on other hosts',()=>{
 const text=file=>fs.readFileSync(root+'/'+file,'utf8');
 const netlify=text('netlify.toml').split('[[headers]]').filter(rule=>rule.includes('for = "/shared/gary-apps/v1/*"')).join('');
 const other=text('next.config.ts').match(/source: "\/shared\/gary-apps\/v1\/:asset\*", headers: \[([^\]]*)\]/)[1];
 for(const header of ['Access-Control-Allow-Origin','Cache-Control','X-Content-Type-Options']){
  const value=other.match(new RegExp(`key: "${header}", value: "([^"]+)"`))[1];
  assert.ok(netlify.includes(`${header} = "${value}"`),header);
 }
 assert.match(netlify,/^\s*Cache-Control = "public, max-age=0, must-revalidate"$/m,'manifest.json keeps its name, so browsers must ask for it again each time');
});

test('the directory renders useful server HTML with all three sites and local navigation for the current site',()=>{
 const {components:{GaryAppsDirectory,GaryAppsMenu}}=loader();
 const html=renderToString(React.createElement(React.Fragment,null,React.createElement(GaryAppsDirectory,{language:'en',currentApp:'home'}),React.createElement(GaryAppsMenu,{language:'en',currentApp:'home'})));
 for(const name of ['Gary Home','Gary Jobs','Gary Visa Service','Find a home','Find a job','Obtain a visa','Explore Vietnam'])assert.ok(html.includes(name),name);
 assert.ok(html.includes('href="/en/homes"'));assert.ok(html.includes('href="https://jobs.garyhome.vn/#life"'));assert.ok(html.includes('<details'));assert.ok(html.includes('<summary'));assert.ok(!html.includes('opacity:0'));
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);assert.equal(new Set(ids).size,ids.length);
});

test('Home service navigation follows its explicit locale while external Jobs and Agency destinations remain unchanged',()=>{
 const {components:{GaryAppsDirectory,GaryAppsMenu}}=loader();
 for(const language of ['en','vi']){
  const html=renderToString(React.createElement(React.Fragment,null,React.createElement(GaryAppsDirectory,{language,currentApp:'home'}),React.createElement(GaryAppsMenu,{language,currentApp:'home'})));
  const hrefs=[...html.matchAll(/\bhref="([^"]+)"/g)].map(match=>match[1]);
  for(const href of hrefs.filter(value=>value.startsWith('/')))assert.ok(href===`/${language}`||href.startsWith(`/${language}/`),href);
  assert.ok(hrefs.includes(`/${language}/homes`));assert.ok(hrefs.includes(`/${language}/contact`));assert.ok(hrefs.includes(`/${language}/landlords`));
  assert.ok(hrefs.includes(`/${language}/services#gary-services`),'Keep service-section anchor while switching language');
  for(const href of ['https://jobs.garyhome.vn/','https://jobs.garyhome.vn/#opportunities','https://jobs.garyhome.vn/#life','https://visa.garyhome.vn/','https://visa.garyhome.vn/#services'])assert.ok(hrefs.includes(href),href);
 }
});

test('service links separate same-site navigation from new-tab external destinations and translate every card',async t=>{
 const h=await harness(t,'directory');
 for(const link of h.renderer.root.findAllByType('a'))if(link.props.href.startsWith('/'))assert.equal(link.props.target,undefined);else{assert.equal(link.props.target,'_blank');assert.equal(link.props.rel,'noopener noreferrer');}
 await h.update({language:'vi',currentApp:'jobs'});const content=JSON.stringify(h.renderer.toJSON());assert.match(content,/Tìm việc làm/);assert.match(content,/Du lịch Việt Nam/);assert.match(content,/Hỗ trợ visa/);assert.match(content,/Tìm nơi để gọi là nhà/);
 const cards=h.renderer.root.findAllByType('article');
 assert.deepEqual(cards.map(card=>card.findByType('h3').props.children),['Gary Home','Gary Jobs','Gary Visa Service']);
 assert.deepEqual(cards.map(card=>card.findByProps({className:'gary-app-sector'}).props.children),['Nhà ở & cho thuê','Giảng dạy & tuyển dụng','Visa & hồ sơ']);
 assert.deepEqual(cards.map(card=>card.findByProps({className:'gary-app-mark'}).findByType('svg').props['data-gary-brand-mark']),['home','jobs','visa']);
 assert.deepEqual(cards.map(card=>card.props['data-current']),[false,true,false]);
 assert.equal(cards[1].findByProps({className:'gary-app-current'}).props.children,'Trang hiện tại');
 assert.ok(h.renderer.root.findAllByType('a').some(link=>link.props.href==='/#opportunities'));assert.ok(h.renderer.root.findAllByType('a').some(link=>link.props.href==='https://garyhome.vn/homes'));
});

test('the apps menu preserves its open state through translation, closes outside and cleans up listeners',async t=>{
 const h=await harness(t);assert.equal(h.renderer.root.findByType('details').props.open,false);assert.equal(h.listeners.size,0);
 await h.toggle();assert.equal(h.renderer.root.findByType('summary').props['aria-expanded'],true);assert.equal(h.listeners.size,1);assert.equal(h.opens,1);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Other Services/);
 await h.update({language:'vi'});assert.equal(h.renderer.root.findByType('details').props.open,true);assert.equal(h.renderer.root.findByType('summary').props['aria-label'],'Khám phá các trang và dịch vụ Gary');assert.match(JSON.stringify(h.renderer.toJSON()),/Dịch vụ khác/);assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Our Services|Dịch vụ Gary/);
 const brands=h.renderer.root.findAllByType('strong').filter(node=>node.props.className==='gary-app-name');
 assert.deepEqual(brands.map(node=>node.findByType('span').props.children),['Gary Home','Gary Jobs','Gary Visa Service']);
 const marks=h.renderer.root.findAllByType('svg').filter(node=>node.props['data-gary-brand-mark']);
 assert.deepEqual(marks.map(node=>node.props['data-gary-brand-mark']),['home','jobs','visa']);
 assert.ok(marks.every(node=>node.props['aria-hidden']==='true'&&node.props.viewBox==='0 0 40 40'));
 assert.equal(h.renderer.root.findByProps({className:'gary-app-current'}).props.children,'Trang hiện tại');
 assert.equal(h.renderer.root.findAllByType('a').find(link=>link.props['aria-current']==='true').props.href,'/vi');
 assert.match(JSON.stringify(h.renderer.toJSON()),/Việc làm giảng dạy, tuyển dụng & cuộc sống Việt Nam/);
 await act(async()=>h.document.dispatchEvent(new Event('pointerdown')));assert.equal(h.renderer.root.findByType('details').props.open,false);assert.equal(h.listeners.size,0);
});

test('the apps disclosure supports keyboard navigation, Escape focus restoration and follow callbacks',async t=>{
 const h=await harness(t);assert.equal(await h.key('ArrowDown'),true);assert.equal(h.renderer.root.findByType('details').props.open,true);assert.equal(h.focus.at(-1),'/en');
 await h.key('ArrowDown',h.links()[0]);assert.equal(h.focus.at(-1),'https://jobs.garyhome.vn/');await h.key('End',h.links()[1]);assert.equal(h.focus.at(-1),'/en/services#gary-services');
 await h.key('Escape',h.links()[1]);assert.equal(h.renderer.root.findByType('details').props.open,false);assert.equal(h.focus.at(-1),'summary');
 await h.toggle();await act(async()=>h.renderer.root.findAllByType('a')[1].props.onClick());assert.equal(h.follows,1);assert.equal(h.renderer.root.findByType('details').props.open,false);
});

test('the staff portal apps menu opens when the mouse rests on it, and a click then keeps it open',async t=>{
 const previous=['document','window','IS_REACT_ACT_ENVIRONMENT'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
 t.mock.timers.enable({apis:['setTimeout']});
 const window=Object.assign(new EventTarget(),{setTimeout,clearTimeout,location:new URL('https://staff.garyhome.vn/admin')});
 for(const [key,value] of Object.entries({document:new EventTarget(),window,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
 const {components}=loader(),loaded={exports:{}},others=[];
 const js=ts.transpileModule(fs.readFileSync(root+'/components/service-apps.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 vm.runInThisContext('(function(exports,require,module){'+js+'\n})')(loaded.exports,id=>id==='./site-context'?{useSite:()=>({language:'en'})}:id==='./localized-link'?{__esModule:true,default:'a'}
  :id==='@/lib/site-origin'?{LOCAL_STAFF_HOST:'staff.localhost'}:id==='@/lib/studio-hover'?studioHover:id==='@/shared/gary-apps/gary-apps'?components
  :id==='@/shared/gary-apps/client.js'?{connectGaryApps:()=>({update(){},unmount(){}})}:require(id),loaded);
 let renderer;const summary={closest:selector=>selector==='summary'?summary:null},link={closest:()=>null};
 const shown=()=>renderer.root.findByType('details').props.open;
 // As in a browser, changing the element's own state tells the menu about it.
 const details={contains:target=>target===summary||target===link,get open(){return shown();},set open(value){changes.push(value);}},changes=[];
 const wrapper={querySelector:selector=>selector==='details'?details:null,closest:selector=>selector==='.admin-topbar-actions'?{querySelector:()=>others[0]??null}:null,contains:()=>false};
 await act(async()=>{renderer=TestRenderer.create(React.createElement(loaded.exports.StudioAppsMenu),{createNodeMock:({type,props})=>type==='details'?details:type==='div'&&props.onClickCapture?wrapper:{}});});
 t.after(async()=>{await act(async()=>renderer.unmount());for(const [key,old] of previous)if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
 const portal=renderer.root.findAll(node=>node.type==='div'&&node.props.onClickCapture)[0];
 const wait=ms=>act(async()=>{t.mock.timers.tick(ms);for(const value of changes.splice(0))renderer.root.findByType('details').props.onToggle({currentTarget:{open:value}});});
 const mouse=async(action,ms,{type='mouse',at=50}={})=>{await act(async()=>portal.props['onPointer'+action]({pointerType:type,buttons:0,clientX:at,clientY:20}));await wait(ms);};
 const send=async(type,values)=>{await act(async()=>document.dispatchEvent(Object.assign(new Event(type),values)));await wait(0);};
 // The portal hears a click first, and can keep it from the shared menu.
 const click=(target=summary)=>act(async()=>{let stopped=false;const event={target,preventDefault(){},stopPropagation(){stopped=true;}};portal.props.onClickCapture(event);if(!stopped&&target===summary)renderer.root.findByType('summary').props.onClick(event);});

 await mouse('Enter',119);assert.equal(shown(),false);await mouse('Leave',500);assert.equal(shown(),false,'passing over the icon does not open it');
 await mouse('Enter',500,{type:'touch'});assert.equal(shown(),false);
 await click();await mouse('Leave',500,{type:'touch'});assert.equal(shown(),true,'lifting a finger does not close it');await click();
 await mouse('Enter',120);assert.equal(shown(),true);assert.equal(renderer.root.findByType('summary').props['aria-expanded'],true);
 await click(link);assert.equal(shown(),true);
 await click();assert.equal(shown(),true,'the click does not close what hovering opened');
 await click();assert.equal(shown(),false,'the next click does');
 await mouse('Leave',500);await mouse('Enter',120);await mouse('Leave',119);assert.equal(shown(),true);
 await mouse('Enter',500);assert.equal(shown(),true,'coming back keeps it open');
 await mouse('Leave',120);assert.equal(shown(),false);

 await mouse('Enter',0);await click();assert.equal(shown(),true,'a quick click opens it without waiting');
 await wait(500);await click();assert.equal(shown(),false);
 await mouse('Leave',500);await mouse('Enter',0);await click();await click();await wait(500);assert.equal(shown(),false,'nor does it open again after a double click');
 await mouse('Leave',500);await mouse('Enter',120);await send('pointerdown');assert.equal(shown(),false);
 await click();await click();assert.equal(shown(),false,'a click elsewhere forgets the hover');
 await mouse('Leave',500);await mouse('Enter',120);await send('keydown',{key:'Escape'});assert.equal(shown(),false);
 await mouse('Leave',500);await send('pointermove',{clientX:50,clientY:20});await mouse('Enter',500);assert.equal(shown(),false,'the icon can appear under a mouse that is not moving');
 await mouse('Leave',500);others.push({});await mouse('Enter',120,{at:60});await wait(120);
 assert.equal(shown(),false,'hovering does not cover notifications opened with a click');
 await click();assert.equal(shown(),true);await mouse('Leave',120);assert.equal(shown(),false);
});

test('focus stays inside an open apps menu but tabbing away closes the disclosure',async t=>{
 const h=await harness(t);await h.toggle();
 await act(async()=>h.renderer.root.findByType('details').props.onBlur({currentTarget:h.details,relatedTarget:h.links()[0]}));assert.equal(h.renderer.root.findByType('details').props.open,true);
 await act(async()=>h.renderer.root.findByType('details').props.onBlur({currentTarget:h.details,relatedTarget:{}}));assert.equal(h.renderer.root.findByType('details').props.open,false);
});

test('touch blur without a focused destination keeps service links available until they are followed',async t=>{
 const h=await harness(t);
 for(const href of ['https://jobs.garyhome.vn/','/en/services#gary-services']){
  await h.toggle();
  await act(async()=>h.renderer.root.findByType('details').props.onBlur({currentTarget:h.details,relatedTarget:null}));
  assert.equal(h.renderer.root.findByType('details').props.open,true,'touch blur must not hide the tapped link before click');
  const link=h.renderer.root.findAllByType('a').find(node=>node.props.href===href);
  assert.ok(link,href);await act(async()=>link.props.onClick());
  assert.equal(h.renderer.root.findByType('details').props.open,false);
 }
 assert.equal(h.follows,2);
});
