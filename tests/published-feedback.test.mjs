import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';import {setTimeout as delay} from 'node:timers/promises';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
async function harness(t,compact=true){
 const old=new Map(),browser=new EventTarget(),page=Object.assign(new EventTarget(),{visibilityState:'visible'}),network={onLine:true},intervals=new Map();let next=0;
 const set=(key,value)=>{old.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});};
 set('IS_REACT_ACT_ENVIRONMENT',true);set('window',browser);set('document',page);set('navigator',network);set('setInterval',(fn,ms)=>{const id=++next;intervals.set(id,{fn,ms});return id;});set('clearInterval',id=>intervals.delete(id));
 const state={rows:[],reads:[],subscriptions:[],removed:[],error:false,language:'en'};
 const db={from(table){let fields,limit;const q={select:value=>{fields=value;return q;},order:()=>q,limit:value=>{limit=value;return q;},abortSignal:()=>q,then:(resolve,reject)=>{state.reads.push({table,fields,limit});return Promise.resolve(state.error?{data:null,error:Error('Disconnected')}:{data:state.rows.slice(0,limit),error:null}).then(resolve,reject);}};return q;},channel(name){const entry={name,callback:null,filter:null,active:true};state.subscriptions.push(entry);const c={on(_type,filter,callback){entry.filter=filter;entry.callback=callback;return c;},subscribe(){return c;}};entry.channel=c;return c;},removeChannel(channel){state.removed.push(channel);state.subscriptions.find(entry=>entry.channel===channel).active=false;return Promise.resolve('ok');}};
 const site={publicClient:db,content:{properties:[]},get language(){return state.language;},t:(en,vi)=>state.language==='vi'?vi:en,accountTask:()=>{throw Error('Public reviews must not acquire an auth session');}};
 const modules=new Map();function load(file){if(modules.has(file))return modules.get(file).exports;const m={exports:{}};modules.set(file,m);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;const dep=id=>{if(id==='next/navigation')return {usePathname:()=>'/'+state.language+'/feedback'};if(id==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};if(id==='./site-context')return {useSite:()=>site};if(id.startsWith('.')||id.startsWith('@/')){const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);return load([base,base+'.ts',base+'.tsx'].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile()));}return require(id);};vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(m.exports,dep,m);return m.exports;}
 const {PublishedFeedback}=load(root+'/components/published-feedback.tsx');let renderer;await act(async()=>{renderer=TestRenderer.create(React.createElement(PublishedFeedback,{compact}));await delay(150);});const settle=async action=>act(async()=>{action?.();await delay(160);});const emit=()=>{for(const sub of state.subscriptions.filter(s=>s.active))sub.callback();};
 t.after(async()=>{await act(async()=>renderer.unmount());for(const[key,descriptor]of old){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});return {state,site,renderer,browser,page,network,intervals,settle,emit};
}
const review={id:'review-1',name:'Approved Customer',rating:5,message:'An approved review published with permission.',property_id:null,staff_reply:'Thank you.',published_at:'2026-10-26T06:00:00Z'};
test('published reviews appear on live approval, disappear on withdrawal and never read private submissions',async t=>{
 const h=await harness(t);await h.settle();assert.equal(h.renderer.root.findAllByProps({className:'feedback-review'}).length,0);h.state.rows=[review];await h.settle(h.emit);assert.match(JSON.stringify(h.renderer.toJSON()),/An approved review published/);assert.equal(h.state.subscriptions[0].filter.table,'feedback_public');assert.ok(h.state.reads.every(read=>read.table==='feedback_public'&&!/email|user_id|consent/.test(read.fields)));const count=h.state.reads.length;
 const card=h.renderer.root.findByProps({className:'feedback-review'});
 assert.equal(card.findByType('header').findByType('strong').children.join(''),review.name);
 assert.equal(card.findByType('time').props.dateTime,review.published_at);
 assert.equal(card.findByProps({role:'img'}).props['aria-label'],'5 out of 5 stars');
 const reply=card.findByProps({className:'feedback-staff-reply'});
 assert.equal(reply.findByType('svg').props['aria-hidden'],'true');
 assert.equal(reply.findByType('p').children.join(''),review.staff_reply);
 h.state.language='vi';await act(async()=>h.renderer.update(React.createElement(h.renderer.root.type,h.renderer.root.props)));assert.equal(h.state.reads.length,count);h.state.rows=[];await h.settle(h.emit);assert.equal(h.renderer.root.findAllByProps({className:'feedback-review'}).length,0);
});
test('feedback recovery pauses while hidden or offline and resumes without an auth lock or repeated writes',async t=>{
 const h=await harness(t);await h.settle();const before=h.state.reads.length;h.page.visibilityState='hidden';await h.settle(()=>h.page.dispatchEvent(new Event('visibilitychange')));assert.equal(h.intervals.size,0);assert.ok(h.state.removed.length>0);h.state.rows=[review];await h.settle(h.emit);assert.equal(h.state.reads.length,before);
 h.page.visibilityState='visible';await h.settle(()=>h.page.dispatchEvent(new Event('visibilitychange')));assert.match(JSON.stringify(h.renderer.toJSON()),/Approved Customer/);assert.equal(h.intervals.size,1);h.network.onLine=false;await h.settle(()=>h.browser.dispatchEvent(new Event('offline')));assert.equal(h.intervals.size,0);h.network.onLine=true;await h.settle(()=>h.browser.dispatchEvent(new Event('online')));assert.equal(h.intervals.size,1);
});
test('a failed public refresh retains the approved snapshot and allows explicit retry',async t=>{
 const h=await harness(t);await h.settle();h.state.error=true;await h.settle(h.emit);assert.ok(h.renderer.root.findByProps({role:'status'}));h.state.error=false;h.state.rows=[review];await h.settle(()=>h.renderer.root.findAllByType('button').find(button=>button.children.some(child=>child==='Refresh reviews')).props.onClick());assert.match(JSON.stringify(h.renderer.toJSON()),/Approved Customer/);
});

test('review links use the feedback index and omit unpublished listings',async t=>{
 const h=await harness(t,false);
 const property={id:'home',slug:'sample-home',listing_code:'GH-000001',status:'published',listing_type:'rent',availability:'available'};
 h.site.content.feedbackProperties=[property,{...property,id:'draft',status:'draft'}];
 for(const language of ['en','vi']){
  h.state.language=language;
  h.state.rows=[{...review,id:'review-'+language,property_id:'home'},{...review,id:'hidden-'+language,property_id:'draft'}];
  await h.settle(h.emit);
  const links=h.renderer.root.findAllByType('a');
  assert.equal(links.length,1);assert.equal(links[0].props.href,'/'+language+'/homes/sample-home');
  assert.equal(links[0].children.join(''),property.listing_code);
 }
});
