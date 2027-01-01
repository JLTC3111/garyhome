import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import React from 'react';
import TestRenderer,{act} from 'react-test-renderer';
import ts from 'typescript';

const require=createRequire(import.meta.url);
const entry=(category,index)=>({id:`${category}-${index}`,category,media_kind:category==='feedback'?'screenshot':'photo',published:true,sort_order:index,image_url:`/${category}-${index}.webp`,caption_en:`${category} ${index}`,caption_vi:''});
const activities=[...Array.from({length:16},(_,index)=>entry('customers',index)),entry('feedback',0),entry('team',0)];
const Switch=()=>null,Reviews=()=>null,Rating=()=>null,Link=()=>null,Empty=()=>null;

/** The section on a page whose header is 139px high. The switch floats 12px below it, is 48px high and has 25px under it. */
async function section(t,props={}){
 const page={language:'en',header:{offsetHeight:139},top:'151px',panel:400,scrolls:[],style:{},observers:[]};
 const globals={
  IS_REACT_ACT_ENVIRONMENT:true,document:{querySelector:selector=>selector==='.site-header'?page.header:null},
  window:{scrollBy:options=>page.scrolls.push(options)},getComputedStyle:()=>({top:page.top,marginBottom:'25px'}),
  ResizeObserver:class{constructor(run){this.run=run;page.observers.push(this);}observe(node){this.node=node;}disconnect(){this.closed=true;}},
 };
 const previous=Object.keys(globals).map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]);
 for(const [name,value] of Object.entries(globals))Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
 const modules={
  './site-context':{useSite:()=>({t:(en,vi)=>page.language==='vi'?vi:en,language:page.language,content:{activities}})},
  './react-bits/rubber-segment':{__esModule:true,default:Switch},'./published-feedback':{PublishedFeedback:Reviews},'./feedback-ratings':{FeedbackRatingCard:Rating},
  './property-gallery':{PropertyGallery:Empty},'./listing-author':{ListingAuthorCard:Empty},'./content-image':{ContentImage:Empty},
  './localized-link':{__esModule:true,default:Link},'@/lib/activity-photos':{activityPhoto(){}},'@/lib/asset-origin':{assetUrl:path=>path},
 };
 const code=ts.transpileModule(fs.readFileSync(new URL('../components/activities.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const loaded={exports:{}};vm.runInThisContext('(function(exports,require,module){'+code+'\n})')(loaded.exports,id=>modules[id]??require(id),loaded);
 const draw=()=>React.createElement(loaded.exports.Activities,props),nodes={
  'activity-switch':{offsetHeight:48,style:{setProperty:(name,value)=>{page.style[name]=value;}}},
  'activity-panel':{getBoundingClientRect:()=>({top:page.panel})},
 };
 let renderer;await act(async()=>{renderer=TestRenderer.create(draw(),{createNodeMock:element=>nodes[element.props.className]??null});});
 t.after(async()=>{
  await act(async()=>renderer.unmount());assert.ok(page.observers.every(observer=>observer.closed));
  for(const [name,old] of previous)if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];
 });
 const tabs=()=>renderer.root.findByType(Switch).props;
 return {page,tabs,root:renderer.root,panel:()=>renderer.root.findByProps({className:'activity-panel'}),
  choose:value=>act(async()=>tabs().onChange(value,tabs().items.findIndex(item=>item.value===value))),
  redraw:()=>act(async()=>renderer.update(draw()))};
}

test('the three tabs are one switch, the middle one says Reviews in both languages, and links to it still work',async t=>{
 const h=await section(t,{initialCategory:'feedback',full:true}),labels=()=>h.tabs().items.map(item=>item.label);
 assert.deepEqual(h.tabs().items.map(item=>item.value),['customers','feedback','team']);assert.deepEqual(labels(),['Customers','Reviews','Our team']);
 assert.equal(h.tabs().value,'feedback');assert.equal(h.root.findAllByType(Reviews).length,1);
 h.page.language='vi';await h.redraw();assert.deepEqual(labels(),['Khách hàng','Đánh giá','Đội ngũ']);
});

test('the heading carries the average, and nothing leads to a second copy of the photos',async t=>{
 const h=await section(t),heading=()=>h.root.findByType('h2').children.join('');
 assert.equal(heading(),'The people behind our work, and the people we work for');
 assert.equal(h.root.findByProps({className:'section-heading'}).findAllByType(Rating).length,1);
 assert.equal(h.root.findAllByType(Link).length,0);
 const more=h.root.findByProps({className:'button button-outline activity-show-more'});await act(async()=>more.props.onClick());await act(async()=>more.props.onClick());
 assert.equal(h.root.findAllByType('figure').length,16,'the homepage itself can show every photo');
 await h.choose('feedback');assert.equal(h.root.findByType(Reviews).props.testimonials,true);
 h.page.language='vi';await h.redraw();assert.equal(heading(),'Đội ngũ và khách hàng của chúng tôi');
});

test('a tab chosen far down the photos starts at its top and comes in from its own side',async t=>{
 const h=await section(t),photos=()=>h.root.findAllByType('figure').length;
 assert.equal(photos(),6);assert.equal(h.panel().props['data-from'],undefined);
 await h.choose('team');assert.equal(photos(),1);assert.equal(h.panel().props['data-from'],'right');
 assert.deepEqual(h.page.scrolls,[],'nothing moves while the start of the tab is in view');
 h.page.panel=-900;await h.choose('customers');assert.equal(h.panel().props['data-from'],'left');
 assert.deepEqual(h.page.scrolls,[{top:-900-(151+48+25),behavior:'instant'}]);
 h.page.top='auto';await h.choose('feedback');assert.equal(h.page.scrolls.length,1,'a switch that keeps its place never moves the page');
});

test('the switch stays below the header when its height changes',async t=>{
 const h=await section(t),[observer]=h.page.observers;assert.equal(observer.node,h.page.header);
 observer.run();assert.equal(h.page.style['--header-height'],'139px');
 h.page.header.offsetHeight=182;observer.run();assert.equal(h.page.style['--header-height'],'182px');
});
