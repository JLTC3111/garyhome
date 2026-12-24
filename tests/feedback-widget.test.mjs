import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const require=createRequire(import.meta.url),read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
const Form=()=>null;
async function widget(t){
 const listeners=()=>{const target=new EventTarget();target.setTimeout=()=>0;target.clearTimeout=()=>{};return target;};
 class Node{}
 const globals={window:listeners(),document:new EventTarget(),Node,cancelAnimationFrame(){},IS_REACT_ACT_ENVIRONMENT:true};
 const previous=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
 for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
 let language='en';const m={exports:{}};
 const dep=id=>id==='./site-context'?{useSite:()=>({t:(en,vi)=>language==='vi'?vi:en})}:id==='./customer-submission-form'?{CustomerSubmissionForm:Form}:id==='./localized-link'?{__esModule:true,default:({children,...props})=>React.createElement('a',props,children)}:require(id);
 const code=ts.transpileModule(read('components/feedback-widget.tsx'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 vm.runInThisContext('(function(exports,require,module){'+code+'\n})')(m.exports,dep,m);
 let renderer;await act(async()=>{renderer=TestRenderer.create(React.createElement(m.exports.FeedbackWidget));});
 t.after(async()=>{await act(async()=>renderer.unmount());for(const [key,old] of previous)if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
 return {root:renderer.root,globals,Node,flap:()=>renderer.root.findByType('button'),panel:()=>renderer.root.findByProps({role:'dialog'}),
  async language(value){language=value;await act(async()=>renderer.update(React.createElement(m.exports.FeedbackWidget)));}};
}
test('feedback drawer reuses the moderated form, keeps it mounted after closing and translates its tab',async t=>{
 const h=await widget(t);
 assert.equal(h.panel().props.inert,true);assert.equal(h.root.findAllByType(Form).length,0);
 await act(async()=>h.flap().props.onClick());
 assert.equal(h.flap().props['aria-expanded'],true);assert.equal(h.panel().props.inert,false);assert.equal(h.root.findByType(Form).props.kind,'feedback');
 await act(async()=>h.globals.window.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'})));
 assert.equal(h.panel().props.inert,true);assert.equal(h.root.findAllByType(Form).length,1);
 await act(async()=>h.flap().props.onClick());
 const press=new Event('pointerdown');Object.defineProperty(press,'target',{value:new h.Node()});
 await act(async()=>h.globals.document.dispatchEvent(press));assert.equal(h.flap().props['aria-expanded'],false);
 await h.language('vi');assert.equal(h.flap().props['aria-label'],'Mở biểu mẫu phản hồi');
});
test('the drawer leaves the feedback links alone and is absent from the feedback page',()=>{
 const shell=read('components/site-shell.tsx');
 assert.match(shell,/header-feedback" href="\/feedback"/);
 assert.match(shell,/path!=="\/feedback"&&<FeedbackWidget\/>/);
});
