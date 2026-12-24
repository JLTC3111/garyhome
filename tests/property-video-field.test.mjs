import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url),uid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const video=`https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/listing-videos/${uid}/${uid}/${uid}.mp4`;
async function field(t,video_url,disabled=false){
 const prior=Object.getOwnPropertyDescriptor(globalThis,'IS_REACT_ACT_ENVIRONMENT');globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const cache=new Map(),changes=[];
 function load(file){if(cache.has(file))return cache.get(file).exports;const result={exports:{}};cache.set(file,result);const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;function dep(id){if(id==='./site-context')return {useSite:()=>({t:en=>en})};if(id==='./use-studio-text')return {useStudioText:()=>en=>en};if(id.startsWith('.')||id.startsWith('@/')){const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);return load([base,base+'.ts',base+'.tsx'].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile()));}return require(id);}vm.runInThisContext('(function(exports,require,module){'+js+'\n})')(result.exports,dep,result);return result.exports;}
 const {PropertyVideoField}=load(root+'/components/property-video-field.tsx');let renderer;
 await act(async()=>{renderer=TestRenderer.create(React.createElement(PropertyVideoField,{property:{video_url},disabled,onChange:value=>changes.push(value)}));});
 t.after(async()=>{await act(async()=>renderer.unmount());if(prior)Object.defineProperty(globalThis,'IS_REACT_ACT_ENVIRONMENT',prior);else delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
 return {renderer,root:renderer.root,changes};
}
test('a listing without a video shows nothing, so there is no way to add one',async t=>{
 for(const value of [null,undefined])assert.equal((await field(t,value)).renderer.toJSON(),null);
});
test('an existing video still plays, and staff can remove it but not replace it',async t=>{
 const h=await field(t,video);assert.equal(h.root.findByType('video').props.src,video);assert.equal(h.root.findAllByType('input').length,0);
 await act(async()=>h.root.findByType('button').props.onClick());assert.deepEqual(h.changes,[null]);
});
test('a saved address that cannot play can still be removed',async t=>{
 const h=await field(t,'https://example.com/tour.mp4');assert.equal(h.root.findAllByType('video').length,0);
 await act(async()=>h.root.findByType('button').props.onClick());assert.deepEqual(h.changes,[null]);
});
test('the video cannot be removed while the listing is being saved',async t=>{
 assert.equal((await field(t,video,true)).root.findByType('button').props.disabled,true);
});
