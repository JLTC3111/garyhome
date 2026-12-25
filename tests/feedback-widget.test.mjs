import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const require=createRequire(import.meta.url),read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
let mounts=0;
/** Draws a number that changes only when the form is made again, which is when a draft would be lost. */
const Form=()=>React.useState(()=>++mounts)[0];
const Tabs=()=>null;
async function widget(t){
 const listeners=()=>{const target=new EventTarget();target.setTimeout=()=>0;target.clearTimeout=()=>{};return target;};
 class Node{}
 const globals={window:listeners(),document:new EventTarget(),Node,cancelAnimationFrame(){},IS_REACT_ACT_ENVIRONMENT:true};
 const previous=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
 for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
 let language='en';const m={exports:{}};
 const dep=id=>id==='./site-context'?{useSite:()=>({t:(en,vi)=>language==='vi'?vi:en})}:id==='./customer-submission-form'?{CustomerSubmissionForm:Form}:id==='./react-bits/rubber-segment'?{__esModule:true,default:Tabs}:id==='./localized-link'?{__esModule:true,default:({children,...props})=>React.createElement('a',props,children)}:require(id);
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
test('a mouse resting on the tab opens the drawer, a click outside closes it, and touch or passing pointers do not open it',async t=>{
 let now=10000;t.mock.method(performance,'now',()=>now);
 const h=await widget(t),timers=new Map();let next=0;
 h.globals.window.setTimeout=(run,ms)=>{timers.set(++next,{run,ms});return next;};h.globals.window.clearTimeout=id=>timers.delete(id);
 const flush=()=>act(async()=>{const due=[...timers.values()];timers.clear();due.forEach(timer=>timer.run());});
 const enter=(pointerType='mouse',buttons=0)=>act(async()=>h.flap().props.onPointerEnter({pointerType,buttons})),open=()=>h.flap().props['aria-expanded'];
 await enter('touch');await enter('mouse',1);await flush();assert.equal(open(),false);
 await enter();await act(async()=>h.flap().props.onPointerLeave());await flush();assert.equal(open(),false,'crossing the tab does not open it');
 await enter();await flush();assert.equal(open(),true);assert.equal(timers.size,0,'hover does not move the typing cursor');
 await act(async()=>h.flap().props.onClick());assert.equal(open(),true,'a click right after hovering keeps it open');
 const press=new Event('pointerdown');Object.defineProperty(press,'target',{value:new h.Node()});
 await act(async()=>h.globals.document.dispatchEvent(press));assert.equal(open(),false);
 await enter();await flush();assert.equal(open(),false,'the closing tab passing under the pointer does not reopen it');
 now+=1000;await enter();await flush();assert.equal(open(),true);
 now+=1000;await act(async()=>h.flap().props.onClick());assert.equal(open(),false);
 assert.equal(h.root.findByType(Form).props.noAutofill,true);
});
test('Bugs and Ideas share one message, keep the review draft, and start empty after sending',async t=>{
 const h=await widget(t),tabs=()=>h.root.findByType(Tabs).props,choose=value=>act(async()=>tabs().onChange(value));
 const forms=()=>h.root.findAllByProps({className:'feedback-widget-form'}).map(({props,children:[form]})=>[props.hidden?'hidden':'shown',form.props.note,Number(form.children[0])]);
 assert.deepEqual(tabs().items.map(item=>[item.value,item.label]),[['review','Review'],['bug','Bugs'],['idea','Ideas']]);
 await act(async()=>h.flap().props.onClick());assert.equal(tabs().value,'review');
 const [[,,review]]=forms();assert.deepEqual(forms(),[['shown',undefined,review]],'the review form comes first, as before');
 await choose('bug');const note=forms()[1][2];assert.notEqual(note,review);
 assert.deepEqual(forms(),[['hidden',undefined,review],['shown','bug',note]]);
 await choose('idea');assert.deepEqual(forms(),[['hidden',undefined,review],['shown','idea',note]]);
 await choose('review');assert.deepEqual(forms().map(([state,,form])=>[state,form]),[['shown',review],['hidden',note]]);
 await choose('bug');assert.equal(forms()[1][2],note,'nothing typed is lost while looking at the other tabs');
 h.root.findAllByType(Form)[1].props.onSent();await choose('idea');
 assert.deepEqual(forms().map(([state])=>state),['hidden','shown']);assert.equal(forms()[0][2],review);assert.notEqual(forms()[1][2],note);
 await h.language('vi');assert.deepEqual(tabs().items.map(item=>item.label),['Đánh giá','Báo lỗi','Ý tưởng']);assert.equal(tabs()['aria-label'],'Loại phản hồi');
});
test('the drawer leaves the feedback links alone and is absent from the feedback page',()=>{
 const shell=read('components/site-shell.tsx');
 assert.match(shell,/header-feedback" href="\/feedback"/);
 assert.match(shell,/path!=="\/feedback"&&<FeedbackWidget\/>/);
});
test('hovering a star previews the rating with a glow in the widget only',()=>{
 const css=read('app/feedback-widget.css'),rules=css.split('\n').filter(line=>line.includes('.feedback-rating'));
 assert.ok(rules.length&&rules.every(line=>line.includes('.feedback-widget .feedback-rating')));
 assert.match(css,/label:is\(:hover,:has\(~ label:hover\)\) svg\{fill:currentColor;filter:drop-shadow/);
 assert.match(css,/label:hover~label svg\{fill:none;filter:none\}/);
});
