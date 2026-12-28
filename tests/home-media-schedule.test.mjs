import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import React from 'react';
import TestRenderer,{act} from 'react-test-renderer';
import ts from 'typescript';

const require=createRequire(import.meta.url);
const script=new vm.Script('(function(exports,require){'+ts.transpileModule(readFileSync(new URL('../components/storage-media-controls.tsx',import.meta.url),'utf8'),
  {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText+'\n})');
const textOf=node=>typeof node==='string'?node:node.children.map(textOf).join('');
const rule={enabled:true,retentionHours:48};

test('Studio names the cleanup schedule and keeps its next run right while the page stays open',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.parse('2026-12-28T10:00:00Z')});
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;t.after(()=>{delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
  let vietnamese=false;
  const exports={};
  script.runInContext(vm.createContext({Date,Intl,setTimeout,clearTimeout}))(exports,id=>
    id==='./site-context'?{useSite:()=>({t:(en,vi)=>vietnamese?vi:en,language:vietnamese?'vi':'en'})}:
      id==='./hold-to-confirm'?{HoldToCleanup:'button'}:require(id));
  const open=async policies=>{
    let view;
    await act(async()=>{view=TestRenderer.create(React.createElement(exports.StorageAutomaticCleanup,{loading:false,disabled:false,workerReady:true,workerIssue:'',onChange(){},
      policies:{masterEnabled:true,scheduleActive:true,timeZone:'GMT',detached:rule,referenced:rule,...policies}}));});
    return {text:()=>textOf(view.root),next:()=>view.root.findAllByType('time')[0]?.props.dateTime??null,
      wait:async minutes=>{await act(async()=>{t.mock.timers.tick(minutes*60_000);});},close:()=>act(async()=>view.unmount())};
  };

  let page=await open({schedule:'7 */6 * * *',nextRunAt:'2026-12-28T12:07:00Z'});
  assert.match(page.text(),/Every 6 hours at :07 GMT/);
  assert.equal(page.next(),'2026-12-28T12:07:00.000Z');
  await page.wait(126);assert.equal(page.next(),'2026-12-28T12:07:00.000Z');
  await page.wait(2);assert.equal(page.next(),'2026-12-28T18:07:00.000Z','six hours later, not one');
  await page.wait(6*60);assert.equal(page.next(),'2026-12-29T00:07:00.000Z');
  await page.close();

  page=await open({schedule:'7 * * * *',nextRunAt:'2026-12-28T19:07:00Z'});
  assert.match(page.text(),/Hourly at :07 GMT/);
  await page.wait(60);assert.equal(page.next(),'2026-12-28T20:07:00.000Z');
  await page.close();

  page=await open({schedule:'7 1 * * *',nextRunAt:null});
  assert.match(page.text(),/7 1 \* \* \* · GMT/);assert.equal(page.next(),null);
  await page.close();

  vietnamese=true;
  page=await open({schedule:'7 */6 * * *',nextRunAt:'2026-12-29T00:07:00Z'});
  assert.match(page.text(),/Mỗi 6 giờ vào phút 07 GMT/);
  await page.close();
});
