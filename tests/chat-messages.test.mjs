import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
import {isEmojiMessage,linkParts} from '../lib/chat-text.ts';
const require=createRequire(import.meta.url);
const links=message=>linkParts(message).filter(part=>typeof part!=='string').map(part=>part.href);
test('web addresses, emails and phone numbers become links without changing the text',()=>{
 for(const text of ['See https://garyhome.com/homes?id=1&x=(a), or www.garyhome.com.','Mail lan.tran@example.com.vn!','Call 0356 175 046 or +84 356 175 046'])assert.equal(linkParts(text).map(part=>part.text??part).join(''),text);
 assert.deepEqual(links('See https://garyhome.com/homes, or (www.garyhome.com).'),['https://garyhome.com/homes','https://www.garyhome.com/']);
 assert.deepEqual(links('lan@example.com, 0356.175.046, +84 356 175 046'),['mailto:lan@example.com','tel:0356175046','tel:+84356175046']);
 assert.deepEqual(links('Rent 15000000 or 15.000.000 on 03-05-2026 10:30, room 0123, javascript:alert(1), data:text/html,x'),[]);
});
test('only one to three emojis on their own are enlarged',()=>{
 for(const text of ['👍','❤️',' 🙏 😊 ','🛏️🏠🔑','👩‍👧','👍🏽','🇻🇳'])assert.equal(isEmojiMessage(text),true,text);
 for(const text of ['👍👍👍👍','OK 👍','123','#',''])assert.equal(isEmojiMessage(text),false,text);
});
async function render(t,props){
 const cache=new Map(),load=file=>{if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);
  const dep=id=>id==='./site-context'?{useSite:()=>({t:en=>en,language:'en'})}:id==='./content-image'?{ContentImage:p=>React.createElement('img',p)}:id==='@/lib/chat-text'?{isEmojiMessage,linkParts}:require(id);
  vm.runInThisContext('(function(exports,require,module){'+ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText+'\n})')(m.exports,dep,m);return m.exports;};
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;const {ChatMessages}=load(new URL('../components/chat-messages.tsx',import.meta.url).pathname);let r;
 await act(async()=>{r=TestRenderer.create(React.createElement(ChatMessages,props));});t.after(()=>act(async()=>r.unmount()));
 return {rows:()=>r.root.findAllByType('li'),root:r.root,update:next=>act(async()=>r.update(React.createElement(ChatMessages,{...props,...next})))};
}
test('messages group by sender, time and Hanoi day, and only new arrivals animate',async t=>{
 const now=Date.now(),at=minutes=>new Date(now-minutes*60000).toISOString(),old=new Date(now-10*864e5);
 const messages=[{id:'a',sender:'guest',message:'Hello',created_at:old.toISOString()},{id:'b',sender:'guest',message:'Is it free?',created_at:new Date(+old+60000).toISOString()},{id:'c',sender:'team',author_name:'Mai',message:'Yes',created_at:at(.2)}];
 const h=await render(t,{messages,viewer:'customer'}),flags=key=>h.rows().map(row=>!!row.props[key]);
 assert.deepEqual(flags('data-first'),[true,false,true].map((value,index)=>index===1&&h.rows()[1].findAllByProps({className:'chat-day'}).length?true:value));
 assert.deepEqual(flags('data-own'),[true,true,false]);assert.equal(h.rows()[2].findAllByProps({className:'chat-avatar'}).length,1);
 assert.deepEqual(h.rows()[2].findByType('strong').children,['Gary Home team'],'customers do not see staff names');
 assert.deepEqual(h.rows()[2].findByProps({className:'chat-day'}).findByType('span').children,['Today']);
 assert.deepEqual(flags('data-new'),[false,false,false]);
 await h.update({messages:[...messages,{id:'d',sender:'team',author_name:'Mai',message:'👍',created_at:at(.1)}]});
 assert.deepEqual(flags('data-new'),[false,false,false,true]);assert.equal(h.rows()[3].findByType('p').props['data-emoji'],true);
 await h.update({messages,viewer:'staff',customerName:'Lan'});
 assert.deepEqual(flags('data-own'),[false,false,true]);assert.deepEqual([h.rows()[0],h.rows()[2]].map(row=>row.findByType('strong').children[0]),['Lan','Mai']);
});
