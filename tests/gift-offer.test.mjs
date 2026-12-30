import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const require=createRequire(import.meta.url),root=new URL('../components/',import.meta.url);
const Foldout=()=>null;
async function offer(t,{language='en',reduced=false,failed=false,xmas='on',at='2026-12-24T12:00:00+07:00',page='complete'}={}){
 let frames=[],quiet=[],now=0;const log={idle:0,opening:0,created:0,disposed:0,focused:[]};
 const clock=Date.now,stored=new Map([['gary-home-festive-motion',xmas]]);Date.now=()=>Date.parse(at);
 const globals={IS_REACT_ACT_ENVIRONMENT:true,window:Object.assign(new EventTarget(),{matchMedia:()=>({matches:reduced})}),localStorage:{getItem:key=>stored.get(key)??null},document:{readyState:page,createElement:()=>({style:{},setAttribute(){},remove(){}})},requestIdleCallback:job=>quiet.push(job),
  requestAnimationFrame:job=>frames.push(job),cancelAnimationFrame(){frames=[];},ResizeObserver:class{observe(){}disconnect(){}}};
 const previous=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
 for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
 const scene={GIFT_TIMES:{pop:.55,end:1.75},createGiftScene(){if(failed)throw Error('no WebGL');log.created++;return {resize(){},idle(){log.idle++;},opening(){log.opening++;},dispose(){log.disposed++;}};}};
 const load=name=>{const m={exports:{}};const code=ts.transpileModule(fs.readFileSync(new URL(name+(name==='use-festive-motion'?'.ts':'.tsx'),root),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  const dep=id=>id==='next/dynamic'?{__esModule:true,default:()=>Foldout}:id==='./site-context'?{useSite:()=>({language,t:(en,vi)=>language==='vi'?vi:en})}:id==='./localized-link'?{__esModule:true,default:({children,...props})=>React.createElement('a',props,children)}:id==='./gift-scene'?scene:id==='./gift-box'||id==='./use-festive-motion'?load(id.slice(2)):require(id);
  vm.runInThisContext('(function(exports,require,module){'+code+'\n})')(m.exports,dep,m);return m.exports;};
 let renderer;const {GiftOffer}=load('gift-offer'),settle=()=>new Promise(resolve=>setImmediate(resolve));
 await act(async()=>{renderer=TestRenderer.create(React.createElement(GiftOffer),{createNodeMock:node=>({style:{},offsetWidth:150,appendChild(){},focus(){log.focused.push(node.props.className);}})});await settle();});
 const rest=()=>act(async()=>{for(const job of quiet.splice(0))job();await settle();});if(page==='complete')await rest();
 t.after(async()=>{Date.now=clock;await act(async()=>renderer.unmount());for(const [key,old] of previous)if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
 return {log,rest,loaded:()=>act(async()=>{window.dispatchEvent(new Event('load'));await settle();}),setTime:value=>{at=value;},switch:value=>act(async()=>{stored.set('gary-home-festive-motion',value);window.dispatchEvent(new Event('gary-home:festive-motion'));await settle();}),foldout:()=>renderer.root.findAllByType(Foldout)[0],stage:()=>renderer.root.findAllByProps({className:'gift-card-stage'}).length,box:()=>renderer.root.findAllByProps({className:'gift-box-open'})[0],content:()=>renderer.root.findByProps({className:'gift-box-content'}),close:()=>act(async()=>{renderer.root.findByProps({className:'gift-card-close'}).props.onClick();await settle();}),ends:()=>{const time=renderer.root.findByType('time');return [...time.parent.children.map(part=>part===time?time.children.join(''):part)].join('')+' | '+time.props.dateTime;},json:()=>JSON.stringify(renderer.toJSON()),pending:()=>frames.length,
  play:()=>act(async()=>{for(let i=0;i<400&&frames.length;i++){const job=frames.shift();job(now+=30);}})};
}
/** The folding card with a stand-in for the 3D renderer, the clock and the pointer. */
async function card(t,{reduced=false}={}){
 let frames=[],now=0,ids=0,resized;const timers=new Map(),log={drawn:0,widths:[]},THREE=require('three');
 const context=new Proxy({},{get:(_,key)=>key==='createLinearGradient'?()=>({addColorStop(){}}):()=>{},set:()=>true}),canvas=()=>({width:300,height:200,getContext:()=>context});
 class WebGLRenderer{
  domElement={setAttribute(){},remove(){}};shadowMap={};capabilities={getMaxAnisotropy:()=>1};
  setClearColor(){}setRenderTarget(){}setPixelRatio(){}setSize(){}dispose(){}forceContextLoss(){}
  render(scene,camera){
   scene.updateMatrixWorld();camera.updateMatrixWorld();if(!camera.isPerspectiveCamera)return;
   const edge=scene.children.find(item=>item.isGroup).children[0].geometry.getAttribute('position');log.drawn++;log.widths.push(edge.getX(edge.count-1)-edge.getX(0));
  }
 }
 const host=Object.assign(new EventTarget(),{clientWidth:300,clientHeight:200,appendChild(){},setAttribute(){},setPointerCapture(){},classList:{add(){},remove(){},toggle(){}},getBoundingClientRect:()=>({left:0,top:0,width:300,height:200})});
 const globals={IS_REACT_ACT_ENVIRONMENT:true,window:{devicePixelRatio:1,matchMedia:()=>({matches:reduced}),setTimeout:job=>{timers.set(++ids,job);return ids;},clearTimeout:id=>timers.delete(id)},document:{createElement:canvas},
  requestAnimationFrame:job=>frames.push(job),cancelAnimationFrame(){frames=[];},ResizeObserver:class{constructor(job){resized=job;}observe(){}disconnect(){}}};
 const previous=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
 for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
 const m={exports:{}},code=ts.transpileModule(fs.readFileSync(new URL('foldout.tsx',root),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInThisContext('(function(exports,require,module){'+code+'\n})')(m.exports,id=>id==='three'?{...THREE,WebGLRenderer}:require(id),m);
 let renderer;await act(async()=>{renderer=TestRenderer.create(React.createElement(m.exports.Foldout,{image:canvas(),cover:canvas(),label:'card'}),{createNodeMock:()=>host});});
 t.after(async()=>{await act(async()=>renderer.unmount());for(const [key,old] of previous)if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
 return {log,resize:()=>resized(),pending:()=>frames.length,width:()=>log.widths.at(-1),
  play:()=>{let count=0;while(frames.length&&count<3000){frames.shift()(now+=1000/60);count++;}return count/60;},
  timers:()=>{const jobs=[...timers.values()];timers.clear();for(const job of jobs)job();},
  send:(type,values)=>host.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),{pointerId:1,button:0,clientX:150,clientY:100,...values}))};
}
test('the gift opens into the 30% service fee card and closing it wraps the box again',async t=>{
 const h=await offer(t);assert.equal(h.content().props.inert,true);
 await act(async()=>h.box().props.onClick());assert.equal(h.box(),undefined);assert.equal(h.content().props.inert,true);
 await h.play();assert.ok(h.log.opening>10);assert.equal(h.content().props.inert,false);assert.equal(h.log.disposed,1);assert.deepEqual(h.log.focused,['gift-box-content']);
 assert.match(h.json(),/30% off/);assert.match(h.json(),/our service fee/);assert.equal(h.ends(),'Offer ends 30 January 2027 | 2027-01-30');
 await h.close();assert.ok(h.box());assert.equal(h.content().props.inert,true);assert.equal(h.log.focused.at(-1),'gift-box-open');
});
test('the gift and its 3D library wait until the page has loaded and is quiet',async t=>{
 const h=await offer(t,{page:'loading'});await h.rest();assert.equal(h.json(),'null');
 await h.loaded();assert.equal(h.json(),'null');assert.equal(h.log.created,0);
 await h.rest();assert.ok(h.box());assert.equal(h.log.created,1);
 await h.switch('off');await h.switch('on');assert.ok(h.box(),'switching Xmas on again needs no second wait');
});
test('a page that never finishes loading still gets its gift',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const h=await offer(t,{page:'loading'});
 await act(async()=>t.mock.timers.tick(7999));assert.equal(h.json(),'null');
 await act(async()=>t.mock.timers.tick(1));assert.ok(h.box());
});
test('the open card unfolds and then rests a few seconds after the last touch, instead of drawing forever',async t=>{
 const h=await card(t);assert.ok(h.play()<7);assert.equal(h.pending(),0);assert.ok(h.width()<.9,'still folded');
 h.timers();h.timers();assert.ok(h.play()<7);assert.equal(h.pending(),0);
 const open=()=>{const [before,after]=h.log.widths.slice(-2);assert.ok(Math.abs(after-before)<1e-4,'nothing moved when it stopped');return after>1.4;};
 assert.equal(open(),true,'fully open');
 for(const wake of [()=>h.send('pointermove'),()=>h.send('pointerleave'),()=>h.resize()]){wake();assert.equal(h.pending(),1);assert.ok(h.play()<7);assert.equal(h.pending(),0);}
 h.send('keydown',{key:'Enter'});h.play();h.timers();h.play();assert.equal(open(),false,'Enter folds it');
 h.send('pointerdown');h.send('pointerup');h.play();h.timers();h.play();assert.equal(open(),true,'a click unfolds it');
});
test('with reduced motion the card is open at once and draws one frame for each change',async t=>{
 const h=await card(t,{reduced:true});h.play();assert.equal(h.log.drawn,1);assert.ok(h.width()>1.4);assert.equal(h.pending(),0);
 h.send('keydown',{key:'Enter'});h.play();h.timers();h.play();assert.equal(h.log.drawn,3);assert.ok(h.width()<.9);assert.equal(h.pending(),0);
});
test('the waiting box stops rendering after a short sway and wakes on hover',async t=>{
 const h=await offer(t);await h.play();assert.equal(h.pending(),0);assert.ok(h.log.idle>100);
 await act(async()=>h.box().props.onPointerEnter());assert.equal(h.pending(),1);
});
test('reduced motion skips the animation and Vietnamese visitors get a translated card',async t=>{
 const h=await offer(t,{reduced:true,language:'vi'});assert.equal(h.pending(),0);
 await act(async()=>h.box().props.onClick());assert.equal(h.log.opening,0);assert.equal(h.content().props.inert,false);assert.match(h.json(),/Giảm 30%/);assert.equal(h.ends(),'Ưu đãi đến hết ngày 30/1/2027 | 2027-01-30');
});
test('without WebGL a gift icon still opens the card',async t=>{
 const h=await offer(t,{failed:true});assert.match(h.json(),/lucide-gift/);assert.equal(h.content().props.inert,true);
 await act(async()=>h.box().props.onClick());assert.equal(h.content().props.inert,false);
});
test('the shared public shell mounts the gift, unless the whole season is turned off',()=>assert.match(fs.readFileSync(new URL('site-shell.tsx',root),'utf8'),/\{HOME_FESTIVE_LIGHTS_ENABLED&&<GiftOffer\/>\}<\/>;/));
test('the Xmas switch removes the gift, open or closed, and brings back a wrapped box',async t=>{
 const h=await offer(t,{reduced:true,xmas:'off'});assert.equal(h.json(),'null');
 await h.switch('on');assert.ok(h.box());
 await act(async()=>h.box().props.onClick());assert.ok(h.foldout());
 await h.switch('off');assert.equal(h.json(),'null');
 await h.switch('on');assert.equal(h.content().props.inert,true);assert.equal(h.foldout(),undefined);
 await act(async()=>h.box().props.onClick());await h.close();const moves=h.log.focused.length;
 await h.switch('off');assert.equal(h.log.disposed,h.log.created,'no 3D scene stays behind');
 await h.switch('on');assert.ok(h.box());assert.equal(h.log.focused.length,moves,'the focus stays on the switch');
});
test('the gift has no end date of its own, so only the Xmas switch removes it',async t=>{
 const h=await offer(t,{at:'2027-03-01T12:00:00+07:00'});assert.ok(h.box());
 await h.switch('off');assert.equal(h.json(),'null');
 await h.switch('on');assert.ok(h.box());
});
for(const [language,ends,ended,invitation] of [['en','Offer ends 30 January 2027','Offer ended 30 January 2027',/to use this offer/],['vi','Ưu đãi đến hết ngày 30/1/2027','Ưu đãi đã kết thúc ngày 30/1/2027',/để sử dụng ưu đãi/]])test(`from 31 January the card says the offer has ended and stops inviting people to use it (${language})`,async t=>{
 const h=await offer(t,{language,reduced:true,at:'2027-01-30T23:59:59+07:00'});
 await act(async()=>h.box().props.onClick());assert.equal(h.ends(),ends+' | 2027-01-30');assert.match(h.json(),invitation);
 await h.close();h.setTime('2027-01-31T00:00:00+07:00');
 await act(async()=>h.box().props.onClick());assert.equal(h.ends(),ended+' | 2027-01-30');assert.doesNotMatch(h.json(),invitation);assert.match(h.json(),/\/contact/);
});
test('the folding card mounts only once opened, unmounts on close and leaves the offer text if 3D fails',async t=>{
 const h=await offer(t,{reduced:true});assert.equal(h.foldout(),undefined);
 await act(async()=>h.box().props.onClick());assert.ok(h.foldout());
 await h.close();assert.equal(h.foldout(),undefined);
 await act(async()=>h.box().props.onClick());await act(async()=>h.foldout().props.onUnavailable());
 assert.equal(h.stage(),0);assert.match(h.json(),/30% off/);assert.match(h.json(),/\/contact/);
});
test('the folded card keeps its left panel in front and its right panel behind the sheet',()=>{
 const m={exports:{}},source=fs.readFileSync(new URL('foldout.tsx',root),'utf8').replace('function buildSheet','export function buildSheet');
 vm.runInThisContext('(function(exports,require,module){'+ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText+'\n})')(m.exports,require,m);
 const width=.59,sheet=m.exports.buildSheet(width,null,null),position=sheet.front.geometry.getAttribute('position');
 for(const angle of [Math.PI,Math.PI*.75,Math.PI/2]){
  sheet.shape([angle,angle],[0,0]);
  assert.ok(position.getZ(0)>0);assert.ok(position.getZ(position.count-1)<0);
 }
 sheet.shape([0,0],[0,0]);assert.ok(Math.abs(position.getX(position.count-1)-position.getX(0)-sheet.total)<1e-6);
});
test('the gift glows teal by day and gold at night, and only while it waits to be opened',()=>{
 const css=fs.readFileSync(new URL('../app/gift-offer.css',import.meta.url),'utf8'),glow=css.split('\n').filter(line=>/\.gift-box\S*::before/.test(line));
 assert.equal(glow.length,2);assert.match(css,/^\.gift-box\{--gift-glow:#1fb5c9;/m);assert.match(css,/^html\[data-home-theme="dark"\] \.gift-box\{--gift-glow:var\(--home-gold\);/m);
 assert.match(glow[0],/^\.gift-box::before\{[^}]*opacity:0;/);assert.match(glow[1],/^\.gift-box\[data-phase="closed"\]::before\{opacity:1\}/);
});
test('the contact button snows on hover and keyboard focus, and holds still for reduced motion',()=>{
 const css=fs.readFileSync(new URL('../app/gift-offer.css',import.meta.url),'utf8');
 assert.match(fs.readFileSync(new URL('../components/gift-offer.tsx',import.meta.url),'utf8'),/className="button gift-card-contact" href="\/contact"/);
 for(const state of ['hover','focus-visible'])assert.match(css,new RegExp('\\.gift-card-contact:'+state+'::before[^}]*animation-play-state:running'));
 assert.match(css,/prefers-reduced-motion:reduce\)\{\.gift-card-contact::before,\.gift-card-contact::after\{animation:none/);
});
