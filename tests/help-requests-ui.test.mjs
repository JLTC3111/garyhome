import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const request={id:'r1',reference:'GARY-000000000001',kind:'help',name:'Taylor',email:'',phone:'+84 912 345 678',message:'I need a home near the lake.',services:[],representative:'',rating:null,status:'new',staff_note:'',updated_by_name:'',created_at:'2026-12-30T03:00:00Z',updated_at:'2026-12-30T03:00:00Z'};
const reply={...request,id:'r2',kind:'reply',name:'',email:'reply@example.invalid',phone:'',message:'',services:['home','job'],representative:'Jamie Example',rating:5,created_at:'2026-12-30T02:00:00Z',updated_at:'2026-12-30T02:00:00Z'};
const finished={...request,id:'r3',name:'Older Customer',status:'done',staff_note:'Found a home.',updated_by_name:'The editor',created_at:'2026-12-30T04:00:00Z',updated_at:'2026-12-30T05:00:00Z'};
const words=node=>typeof node==='string'?node:(node?.children??[]).map(words).join('');

async function harness(t,{rows=[],demo=false}={}){
 const kept=new Map(),set=(key,value)=>{kept.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});};
 const page=Object.assign(new EventTarget(),{hidden:false,activeElement:null,querySelector:()=>({})});
 set('IS_REACT_ACT_ENVIRONMENT',true);set('document',page);set('window',new EventTarget());
 set('FormData',class{constructor(values){this.get=name=>values[name]??null;}});
 const state={rows,language:'en',reads:0,writes:[],notices:[],failure:null,live:null,moves:[]};
 const db={
  from(table){assert.equal(table,'help_requests');const filters=[];let values;
   const q={select:()=>q,order:()=>q,limit:()=>q,update:next=>{values=next;return q;},eq:(...filter)=>{filters.push(filter);return q;},abortSignal:()=>q,
    maybeSingle:async()=>{state.writes.push({values,filters});if(state.failure)return {data:null,error:state.failure};
     const row=state.rows.find(item=>filters.every(([key,value])=>item[key]===value));if(!row)return {data:null,error:null};
     Object.assign(row,values,{updated_by_name:'The editor',updated_at:'2026-12-30T06:00:00Z'});return {data:{...row},error:null};},
    then:(resolve,reject)=>{state.reads++;return Promise.resolve(state.failure?{data:null,error:state.failure}:{data:state.rows.map(row=>({...row})),error:null}).then(resolve,reject);}};
   return q;},
  rpc:()=>({abortSignal:async()=>({data:{items:[],unread_count:0},error:null})}),
  channel:()=>{const channel={on:(_type,_filter,callback)=>{state.live=callback;return channel;},subscribe:()=>channel};return channel;},removeChannel:async()=>'ok',
 };
 const site={user:{id:'staff'},demo,client:db,get language(){return state.language;},t:(en,vi)=>state.language==='vi'?vi:en,notice:text=>state.notices.push(text),editorTask:async job=>job(db,new AbortController().signal)};
 const modules=new Map();function load(file){if(modules.has(file))return modules.get(file).exports;const m={exports:{}};modules.set(file,m);
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  const dep=id=>{if(id==='./site-context')return {useSite:()=>site};if(id==='./select-field')return {SelectField:'select'};if(id==='react-dom')return {createPortal:children=>children};if(id==='./swipe-toast')return {SwipeToast:'swipe-toast'};if(id==='./staff-avatar-image')return {StaffAvatarImage:()=>null};
   if(id.startsWith('.')||id.startsWith('@/')){const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);return load([base,base+'.ts',base+'.tsx'].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile()));}return require(id);};
  vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(m.exports,dep,m);return m.exports;}
 // Only an opened request and its row are moved to; every other element stays absent, as before.
 const createNodeMock=({type,props})=>type==='h3'||props.className?.startsWith('submission-record ')?Object.fromEntries(['focus','scrollIntoView'].map(step=>[step,(...given)=>{state.moves.push([type,step,...given]);}])):null;
 let renderer;const settle=async action=>act(async()=>{action?.();await new Promise(resolve=>setTimeout(resolve,5));});
 const show=async(file,name,props={})=>{const Component=load(root+'/components/'+file+'.tsx')[name];await act(async()=>{if(renderer)renderer.update(React.createElement(Component,props));else renderer=TestRenderer.create(React.createElement(Component,props),{createNodeMock});});await settle();return renderer.root;};
 t.after(async()=>{await act(async()=>renderer?.unmount());for(const[key,descriptor]of kept){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 const list=()=>renderer.root.findByProps({className:'submission-records'}).findAllByType('button').map(button=>[words(button.findByType('strong')),words(button.findByProps({className:'status-badge'}))]);
 return {state,site,show,settle,list,text:()=>words(renderer.root),get root(){return renderer.root;},form:()=>renderer.root.findAllByType('form')[0],
  open:index=>settle(()=>renderer.root.findByProps({className:'submission-records'}).findAllByType('button')[index].props.onClick()),
  save:values=>settle(()=>renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:values}))};
}

test('requests that still need someone come first, and a filter shows one status',async t=>{
 const h=await harness(t,{rows:[finished,request,reply].map(row=>({...row}))});await h.show('help-requests','HelpRequests');
 assert.deepEqual(h.list(),[['Taylor','New'],['Anonymous','New'],['Older Customer','Done']]);
 assert.match(h.text(),/I need a home near the lake\./);assert.match(h.text(),/Left feedback and wants a reply/,'said when there is no message');
 const filter=value=>h.settle(()=>h.root.findAllByType('select').find(select=>select.props.onValueChange).props.onValueChange(value));
 await filter('done');assert.deepEqual(h.list(),[['Older Customer','Done']]);
 await filter('in_progress');assert.deepEqual(h.list(),[]);assert.match(h.text(),/No requests with this status/);
 await filter('');h.state.language='vi';await h.settle(()=>h.root.findByProps({className:'text-link'}).props.onClick());
 assert.deepEqual(h.list()[1],['Ẩn danh','Mới']);assert.match(h.text(),/Yêu cầu hỗ trợ/);
});
test('a request shows how to reach the customer and saves only the status and the note',async t=>{
 const h=await harness(t,{rows:[{...request},{...reply}]});await h.show('help-requests','HelpRequests');
 await h.open(0);
 assert.deepEqual(h.form().findAllByType('a').map(link=>[link.props.href,words(link)]),[['tel:+84912345678','+84 912 345 678']]);
 assert.match(words(h.form()),/Reference: GARY-000000000001/);assert.doesNotMatch(words(h.form()),/Service|Helped by|Rating|Last changed|undefined|null/);
 await h.open(1);
 assert.deepEqual(h.form().findAllByType('a').map(link=>link.props.href),['mailto:reply@example.invalid']);
 assert.match(words(h.form()),/No message was left\..*Service: Housing, Jobs\nHelped by: Jamie Example\nRating: 5 \/ 5/s);
 await h.open(0);await h.save({status:'done',staff_note:' Viewing on Friday. '});
 assert.deepEqual(h.state.writes,[{values:{status:'done',staff_note:'Viewing on Friday.'},filters:[['id','r1'],['updated_at',request.updated_at]]}]);
 assert.deepEqual(h.list(),[['Anonymous','New'],['Taylor','Done']]);assert.match(words(h.form()),/Last changed by: The editor/);
 assert.equal(h.state.reads,1,'saving does not read the whole list again');assert.equal(h.state.notices.length,1);
});
test('a colleague’s change is not overwritten, and failures are said',async t=>{
 const h=await harness(t,{rows:[{...request}]});await h.show('help-requests','HelpRequests');await h.open(0);
 Object.assign(h.state.rows[0],{status:'in_progress',staff_note:'Mine.',updated_at:'2026-12-30T05:30:00Z'});
 await h.save({status:'done',staff_note:'Also mine.'});
 assert.match(words(h.root.findByProps({role:'alert'})),/nothing was saved/);assert.equal(h.state.rows[0].staff_note,'Mine.');assert.equal(h.state.notices.length,0);
 await h.settle(()=>h.root.findByProps({className:'text-link'}).props.onClick());assert.equal(h.root.findAllByProps({role:'alert'}).length,0);assert.equal(h.form().findByType('textarea').props.defaultValue,'Mine.');
 h.state.failure=Error('Disconnected');await h.save({status:'done',staff_note:''});assert.match(words(h.root.findByProps({role:'alert'})),/Couldn’t confirm/);
});
test('a list that did not load is not shown as empty, and the preview reads nothing',async t=>{
 await t.test('failed',async t=>{const h=await harness(t);h.state.failure=Error('Disconnected');await h.show('help-requests','HelpRequests');assert.ok(h.root.findByProps({role:'alert'}));assert.doesNotMatch(h.text(),/will appear here/);});
 await t.test('empty',async t=>{const h=await harness(t);await h.show('help-requests','HelpRequests');assert.match(h.text(),/Requests from Connect will appear here/);});
 await t.test('preview',async t=>{const h=await harness(t,{demo:true});await h.show('help-requests','HelpRequests');assert.equal(h.state.reads,0);assert.match(h.text(),/connected Studio/);});
});
test('a notice opens its own request, also when that request is newer than the list',async t=>{
 const h=await harness(t,{rows:[{...request}]});const first={id:'r1'};await h.show('help-requests','HelpRequests',{open:first});
 assert.match(words(h.form()),/Taylor/);
 h.state.rows.unshift({...reply});await h.show('help-requests','HelpRequests',{open:{id:'r2'}});
 assert.match(words(h.form()),/Anonymous/);assert.equal(h.state.reads,2);
 await h.open(0);await h.show('help-requests','HelpRequests',{open:{id:'r2'}});assert.match(words(h.form()),/Anonymous/);
});
test('staff online see a new help request at once and can open it',async t=>{
 const h=await harness(t),opened=[];
 await h.show('studio-notifications','StudioNotifications',{embedded:false,navigate:(...target)=>opened.push(target),children:()=>null});
 const arrive=(id,category,action)=>h.settle(()=>h.state.live({new:{id,category,action,details:{record_id:'r1'},created_at:request.created_at}}));
 await arrive('n1','help','help.received');await arrive('n2','help','help.status_changed');await arrive('n3','feedback','feedback.received');
 const [toast,...others]=h.root.findAllByType('swipe-toast');assert.equal(others.length,0);assert.equal(words(toast),'New help request');
 await h.settle(()=>toast.props.action.run());assert.deepEqual(opened,[['help','r1']]);
});

test('an opened request comes into view, and closing it leads back to its row',async t=>{
 const shown=[['h3','focus',{preventScroll:true}],['h3','scrollIntoView',{block:'start'}]];
 const h=await harness(t,{rows:[{...request},{...reply}]});await h.show('help-requests','HelpRequests');assert.deepEqual(h.state.moves,[]);
 await h.open(1);assert.deepEqual(h.state.moves.splice(0),shown);
 await h.settle(()=>h.form().findAllByType('button').at(-1).props.onClick());assert.deepEqual(h.state.moves.splice(0),[['button','focus']]);
 // A notice opens its request before the list is there.
 await h.show('help-requests','HelpRequests',{open:{id:'r1'}});assert.deepEqual(h.state.moves,shown);
});

test('a long list grows with the page and shows twenty rows at a time',async t=>{
 const h=await harness(t,{rows:Array.from({length:45},(_,index)=>({...request,id:'r'+index}))});await h.show('help-requests','HelpRequests');
 const more=()=>h.root.findAllByProps({className:'button button-outline submission-show-more'})[0];
 for(const [rows,label] of [[20,'Show more · 25'],[40,'Show more · 5']]){assert.equal(h.list().length,rows);assert.equal(words(more()),label);await h.settle(()=>more().props.onClick());}
 assert.equal(h.list().length,45);assert.equal(more(),undefined);
 const box=fs.readFileSync(root+'/app/customer-experience.css','utf8').match(/\.submission-records\{([^}]*)\}/)[1];
 assert.doesNotMatch(box,/overflow|height/,'a scrollbar of its own would stop the page from scrolling');
});
