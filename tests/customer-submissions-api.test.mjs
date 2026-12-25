import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {createRequire} from 'node:module';
import { readJsonBody, BodyReadError } from '../lib/request-body.ts';
import { hostHeaders, publicIntakeHarness, visitorAddressOn, visitorOn } from './helpers/public-intake-harness.mjs';
const require=createRequire(import.meta.url);
function endpoint(valid=true,backend,host='vercel'){
 const intake=publicIntakeHarness({host,backend});
 const records=[];const verified=[];const client={auth:{getUser:async token=>{verified.push(token);return {data:{user:valid?{id:'verified'}:null},error:valid?null:Error()};}},from:()=>{throw new Error('Public clients must not write intake directly.');}};
 function load(file){const m={exports:{}};const source=ts.transpileModule(fs.readFileSync(new URL('../lib/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInThisContext('(function(exports,require,module,process){'+source+'\n})')(m.exports,id=>id==='./request-body'?{readJsonBody,BodyReadError}:id==='./public-intake'?{savePublicIntake:async(...args)=>{records.push({table:args[1]==='feedback'?'feedback_submissions':'property_assistance',record:args[2],userId:args[3]});return intake.savePublicIntake(...args);}}:id==='./server'?{publicSupabase:()=>client}:id==='./visitor-address'?visitorAddressOn(host):['./submissions','./submission-input'].includes(id)?load(id.slice(2)+'.ts'):require(id),m,{env:{}});return m.exports;}
 const {submitCustomerInput}=load('submission-server.ts');
 const send=(kind,fields={},headers={})=>submitCustomerInput(new Request('https://gary.example/api/'+kind,{method:'POST',headers:{'content-type':'application/json',origin:'https://gary.example','x-forwarded-for':'192.0.2.1',...headers},body:JSON.stringify({name:'A Customer',email:'customer@example.invalid',consent:true,...(kind==='feedback'?{rating:4,message:'A helpful property search.'}:{property_id:'c6e53881-53a0-45cf-bdce-7fe020b0a610',helper_name:'A Helper',channel:'zalo',helped_where:'Zalo conversation',helped_on:'2026-01-12'}),...fields})}),kind);
 return {send,records,verified,intake:intake.state.calls};
}
test('both submission endpoints strip forged identity and workflow fields',async()=>{
 for(const kind of ['feedback','assistance']){const {send,records}=endpoint();assert.equal((await send(kind,{user_id:'someone-else',status:'verified',reviewed_by:'forged',credited_staff_id:'forged',internal_notes:'forged'})).status,201);assert.equal(records[0].table,kind==='feedback'?'feedback_submissions':'property_assistance');for(const field of ['user_id','status','reviewed_by','credited_staff_id','internal_notes','website'])assert.ok(!(field in records[0].record));assert.equal(records[0].userId,null);}
});
test('submission validation rejects absent consent, invalid dates, unknown channels and honeypot content',async()=>{
 const {send,records}=endpoint();for(const fields of [{rating:0},{rating:6},{message:'short'},{consent:false},{website:'spam'}])assert.equal((await send('feedback',fields)).status,400);
 for(const fields of [{helped_on:'2026-02-30'},{helped_on:'2999-01-01'},{channel:'unknown'},{helped_time:'27:00'},{helper_name:''},{helped_where:''}])assert.equal((await send('assistance',fields)).status,400);assert.equal(records.length,0);
});
test('bearer sessions are verified and invalid sessions do not become guest submissions',async()=>{
 let e=endpoint();assert.equal((await e.send('feedback',{}, {authorization:'Bearer customer-token'})).status,201);assert.deepEqual(e.verified,['customer-token']);assert.equal(e.records[0].userId,'verified');assert.equal(e.intake[0].args.verified_user,'verified');e=endpoint(false);assert.equal((await e.send('assistance',{}, {authorization:'Bearer expired-token'})).status,401);assert.equal(e.records.length,0);
});
test('cross-origin, malformed credentials and oversized submissions are rejected',async()=>{
 const {send,records}=endpoint();assert.equal((await send('feedback',{}, {origin:'https://other.example'})).status,403);assert.equal((await send('feedback',{}, {authorization:'Basic token'})).status,401);assert.equal((await send('feedback',{}, {'content-length':'20000'})).status,413);assert.equal(records.length,0);
});
test('abuse limits use the platform-owned visitor header independently for each submission type',async()=>{
 for(const host of Object.keys(hostHeaders)){
  const {send}=endpoint(true,undefined,host);for(let i=0;i<5;i++)assert.equal((await send('feedback',{},visitorOn(host,'192.0.2.1','198.51.100.'+i))).status,201);
  assert.equal((await send('feedback',{},visitorOn(host,'192.0.2.1','203.0.113.1'))).status,429);assert.equal((await send('feedback',{},visitorOn(host,'192.0.2.2','203.0.113.1'))).status,201);assert.equal((await send('assistance',{},visitorOn(host,'192.0.2.1','203.0.113.1'))).status,201);
 }
});


test('durable feedback and assistance quota exhaustion returns 429 on a fresh application instance',async()=>{
 for(const kind of ['feedback','assistance']){
  const backend={calls:[],data:null},h=endpoint(true,backend),response=await h.send(kind);
  assert.equal(response.status,429);assert.equal((await response.json()).error,'rate');assert.equal(backend.calls[0].name,'submit_public_intake');assert.equal(backend.calls[0].args.channel,kind);
 }
});
test('trusted intake configuration and database failures keep customer submissions unconfirmed',async()=>{
 for(const kind of ['feedback','assistance'])for(const backend of [{calls:[],unavailable:true},{calls:[],error:{code:'42501',message:'private detail'}},{calls:[],throwError:new Error('private detail')}]){
  const h=endpoint(true,backend),response=await h.send(kind);assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/private detail|"ok":true/);
 }
});
test('bug reports and ideas need only a message and consent, and never carry a rating or a private address',async()=>{
 const only=(kind,fields={})=>({name:undefined,email:undefined,rating:undefined,kind,message:'The map does not open.',...fields});
 let h=endpoint();
 assert.equal((await h.send('feedback',only('bug',{rating:5,publish_consent:true,status:'handled',page:'/en/homes',device:'390×844 · Test browser'}))).status,201);
 assert.equal((await h.send('feedback',only('idea',{email:'customer@example.invalid',page:'/enquiry#private-link'}))).status,201);
 assert.deepEqual(h.records.map(({record})=>record),[
  {kind:'bug',consent:true,email:'',message:'The map does not open.',page:'/en/homes',device:'390×844 · Test browser'},
  {kind:'idea',consent:true,email:'customer@example.invalid',message:'The map does not open.',page:'',device:''}]);
 h=endpoint();
 for(const fields of [only('other'),only('bug',{consent:false}),only('bug',{website:'spam'}),only('bug',{message:'short'}),only('bug',{message:'x'.repeat(2001)}),only('idea',{email:'not an address'}),only('review')])
  assert.equal((await h.send('feedback',fields)).status,400,JSON.stringify(fields).slice(0,90));
 // A page that is not on this site is left out, so staff never see a link that leads away.
 for(const page of ['//example.invalid','/\\example.invalid','https://example.invalid/',null]){const {send,records}=endpoint();assert.equal((await send('feedback',only('bug',{page}))).status,201);assert.equal(records[0].record.page,'');}
 const older=endpoint(true,{calls:[],error:{code:'23502'}}),response=await older.send('feedback',only('bug'));
 assert.equal(response.status,503);assert.equal((await response.json()).error,'unavailable','a database without the update cannot hold it yet');
});
