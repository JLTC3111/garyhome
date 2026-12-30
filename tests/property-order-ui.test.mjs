import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';import {createClient} from '@supabase/supabase-js';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
// GH-01 is the newest home and GH-04 the oldest.
const homes=JSON.parse(fs.readFileSync(root+'/data/properties.json','utf8')).slice(0,4).map((home,i)=>({...home,published_at:`2026-12-0${4-i}T00:00:00Z`}));
const ids=(...numbers)=>numbers.map(number=>homes[number-1].id),codes=(...numbers)=>numbers.map(number=>'GH-0'+number);

// The real SDK against answers like the live database gives. save_property_order refuses homes
// that are not public, and a save that does not start from the order it has now.
function database(server){
 return createClient('https://card-order-test.invalid','sb_publishable_test',{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:async(input,init)=>{
  const url=new URL(input),name=url.pathname.split('/').at(-1);server.calls.push(name);
  if(server.down)return Response.json({code:'XX000',message:'Unavailable'},{status:500});
  if(name==='property_display_orders'){assert.equal(url.searchParams.get('scope'),'eq.home');return Response.json([{property_ids:server.order}]);}
  if(name==='home_public_properties')return Response.json(server.listed.slice(Number(url.searchParams.get('offset')||0)).map(id=>({id,updated_at:'2026-12-01T00:00:00Z'})));
  assert.equal(name,'save_property_order');
  const input_=JSON.parse(init.body);server.saves.push(input_);
  if(input_.ordered_property_ids.length>500||input_.ordered_property_ids.some(id=>!server.listed.includes(id)))return Response.json({code:'23514',message:'Choose current public rental listings with no duplicates.'},{status:400});
  if(input_.expected_property_ids.join()!==server.order.join())return Response.json({code:'PT409',message:'This order changed. Refresh the page before saving.'},{status:409});
  server.order=input_.ordered_property_ids;
  if(server.loseAnswer){server.loseAnswer=false;throw new TypeError('Failed to fetch');}
  return new Response(null,{status:204});
 }}});
}
function load(name,stubs){
 const cache=new Map();
 return (function read(file){
  if(cache.has(file))return cache.get(file).exports;
  if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'));
  const result={exports:{}};cache.set(file,result);
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  const dependency=id=>{
   if(id in stubs)return stubs[id];
   if(!id.startsWith('.')&&!id.startsWith('@/'))return require(id);
   const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);
   return read([base,base+'.ts',base+'.tsx'].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile()));
  };
  vm.runInThisContext('(function(exports,require,module){'+js+'\n})',{filename:file})(result.exports,dependency,result);return result.exports;
 })(path.join(root,name));
}
/** One page view. `page` is the order in the site's copy of the page, and `server.order` is the one that is saved. */
async function harness(t,{role='owner',page=[],server={},properties=homes,browser=new Map()}={}){
 Object.assign(server,{order:[],listed:homes.map(home=>home.id),calls:[],saves:[],...server});
 const values={IS_REACT_ACT_ENVIRONMENT:true,localStorage:{getItem:key=>browser.get(key)??null,setItem:(key,value)=>browser.set(key,value)}};
 const before=Object.keys(values).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
 for(const [key,value] of Object.entries(values))Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
 const db=database(server),site={user:role?{id:'account'}:null,staffRole:role,editorTask:async job=>job(db,new AbortController().signal)};
 const {PropertyOrderControls}=load('components/property-order-controls.tsx',{'./site-context':{useSite:()=>site},'next/image':{__esModule:true,default:props=>React.createElement('img',props)}});
 let renderer,setLanguage;
 function Page(){
  const [language,changeLanguage]=React.useState('en'),[orders,setOrders]=React.useState({home:page});setLanguage=changeLanguage;
  Object.assign(site,{language,t:(en,vi)=>language==='vi'?vi:en,content:{properties,neighbourhoods:[],propertyOrders:orders},setPropertyOrder:(scope,order)=>setOrders(previous=>({...previous,[scope]:order}))});
  return React.createElement(PropertyOrderControls,{scope:'home',properties});
 }
 await act(async()=>{renderer=TestRenderer.create(React.createElement(Page));});
 t.after(async()=>{await act(async()=>renderer.unmount());for(const [key,value] of before){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}});
 const button=label=>renderer.root.findAllByType('button').find(node=>node.props['aria-label']===label||node.children.includes(label));
 return {renderer,server,browser,button,
  press:label=>act(async()=>button(label).props.onClick()),
  rows:()=>renderer.root.findAllByType('li').map(row=>row.findByType('strong').children.join('')),
  shown:()=>site.content.propertyOrders.home,
  alert:()=>renderer.root.findAllByProps({role:'alert'}).map(node=>node.children.join('')).join(),
  status:()=>renderer.root.findAllByProps({role:'status'}).map(node=>node.children.join('')).join(),
  language:value=>act(async()=>setLanguage(value))};
}

test('card ordering is hidden from customers and ordinary staff',async t=>{
 for(const role of ['editor',null]){const h=await harness(t,{role});assert.equal(h.renderer.toJSON(),null);assert.deepEqual(h.server.calls,[]);}
});
test('a manager can rearrange with arrows, retain the draft through translation and save the correct scope',async t=>{
 const h=await harness(t,{role:'manager'});await h.press('Arrange cards');assert.deepEqual(h.rows(),codes(1,2,3,4));
 await h.press('Move GH-04 up');await h.press('Move GH-01 down');assert.deepEqual(h.rows(),codes(2,1,4,3));
 await h.language('vi');assert.deepEqual(h.rows(),codes(2,1,4,3));await h.press('Lưu thứ tự');
 assert.deepEqual(h.server.saves,[{order_scope:'home',ordered_property_ids:ids(2,1,4,3),expected_property_ids:[]}]);
 assert.deepEqual(h.shown(),ids(2,1,4,3));assert.deepEqual(h.rows(),[]);assert.match(h.status(),/^Đã lưu thứ tự tin đăng\./);
});
test('arranging starts from the saved order, although the page came from an older copy',async t=>{
 const h=await harness(t,{page:ids(1,2,3,4),server:{order:ids(3,1,2,4)}});
 await h.press('Arrange cards');assert.deepEqual(h.rows(),codes(3,1,2,4));assert.deepEqual(h.shown(),ids(3,1,2,4),'the page behind it catches up too');
 await h.press('Move GH-04 up');await h.press('Save order');
 assert.equal(h.alert(),'');assert.match(h.status(),/^Card order saved\./);assert.deepEqual(h.server.order,ids(3,1,4,2));
 await h.press('Arrange cards');await h.press('Reset to newest first');assert.deepEqual(h.server.order,[]);assert.deepEqual(h.shown(),[]);
});
test('a refresh keeps the order saved in this browser on show until the site’s copy has it',async t=>{
 const first=await harness(t,{page:ids(1,2,3,4),server:{order:ids(1,2,3,4)}});assert.deepEqual(first.server.calls,[],'opening a page asks the database nothing');
 await first.press('Arrange cards');await first.press('Move GH-02 up');await first.press('Save order');
 const {browser}=first,saved={order:first.server.order};
 const old=await harness(t,{browser,page:ids(1,2,3,4),server:{...saved}});assert.deepEqual(old.shown(),ids(2,1,3,4));assert.deepEqual(old.server.calls,['property_display_orders']);
 const renewed=await harness(t,{browser,page:ids(2,1,3,4),server:{...saved}});assert.deepEqual(renewed.server.calls,[]);
 const elsewhere=await harness(t,{browser,page:ids(4,3,2,1),server:{order:ids(4,3,2,1)}});assert.deepEqual(elsewhere.shown(),ids(4,3,2,1),'a newer order from a colleague wins');
 const unreachable=await harness(t,{browser,page:ids(1,2,3,4),server:{down:true}});assert.deepEqual(unreachable.shown(),ids(1,2,3,4));assert.equal(unreachable.alert(),'');
});
test('an order saved by someone else meanwhile keeps the arrangement and offers both, without a refresh',async t=>{
 for(const choice of ['Save order','Load the saved order']){
  const h=await harness(t,{page:ids(1,2,3,4),server:{order:ids(1,2,3,4)}});await h.press('Arrange cards');await h.press('Move GH-02 up');
  assert.equal(h.button('Load the saved order'),undefined);h.server.order=ids(4,1,2,3);await h.press('Save order');
  assert.match(h.alert(),/changed while you were arranging/);assert.doesNotMatch(h.alert(),/refresh/i);assert.deepEqual(h.rows(),codes(2,1,3,4));assert.deepEqual(h.server.order,ids(4,1,2,3));
  await h.press(choice);assert.equal(h.alert(),'');
  if(choice==='Save order')assert.deepEqual(h.server.order,ids(2,1,3,4));
  else{assert.deepEqual(h.rows(),codes(4,1,2,3));await h.press('Move GH-01 up');await h.press('Save order');assert.deepEqual(h.server.order,ids(1,4,2,3));}
 }
});
test('a save whose answer got lost counts as saved on the next try',async t=>{
 const h=await harness(t);await h.press('Arrange cards');await h.press('Move GH-02 up');h.server.loseAnswer=true;await h.press('Save order');
 assert.match(h.alert(),/Couldn’t confirm the save/);assert.doesNotMatch(h.alert(),/refresh/i);assert.deepEqual(h.rows(),codes(2,1,3,4));
 await h.press('Save order');assert.equal(h.alert(),'');assert.match(h.status(),/^Card order saved\./);assert.deepEqual(h.shown(),ids(2,1,3,4));
});
test('homes this page does not know keep their place, and hidden homes do not block the save',async t=>{
 // GH-04 was published and put first after this page's copy was made.
 const h=await harness(t,{properties:homes.slice(0,3),page:ids(1,2,3),server:{order:ids(4,1,2,3)}});await h.press('Arrange cards');assert.deepEqual(h.rows(),codes(1,2,3));
 await h.press('Move GH-03 up');await h.press('Save order');assert.deepEqual(h.server.order,ids(4,1,3,2));
 h.server.listed=ids(1,3,4);await h.press('Arrange cards');await h.press('Move GH-01 down');await h.press('Save order');
 assert.equal(h.alert(),'');assert.deepEqual(h.server.order,ids(4,3,1));
});
test('the first 500 places are saved when there are more homes than the database keeps',async t=>{
 const many=Array.from({length:503},(_,i)=>({...homes[0],id:'home-'+i,listing_code:'M-'+i,published_at:new Date(Date.UTC(2026,11,1)-i*1000).toISOString()}));
 const h=await harness(t,{properties:many,server:{listed:many.map(home=>home.id)}});await h.press('Arrange cards');await h.press('Move M-1 up');await h.press('Save order');
 assert.equal(h.alert(),'');assert.deepEqual(h.server.order,['home-1','home-0',...many.slice(2,500).map(home=>home.id)]);
});
test('ordering stays closed and says why when the saved order cannot be read',async t=>{
 const h=await harness(t,{page:ids(1,2,3,4),server:{order:ids(2,1,3,4),down:true}});await h.press('Arrange cards');
 assert.deepEqual(h.rows(),[]);assert.match(h.alert(),/Couldn’t load the saved order/);
 h.server.down=false;await h.press('Arrange cards');assert.equal(h.alert(),'');assert.deepEqual(h.rows(),codes(2,1,3,4));
});
