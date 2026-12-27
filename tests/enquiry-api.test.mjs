import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { readJsonBody, BodyReadError } from '../lib/request-body.ts';
import { hostHeaders, publicIntakeHarness, visitorAddressOn, visitorOn } from './helpers/public-intake-harness.mjs';
import * as guestEnquiries from '../lib/guest-enquiries.ts';
import * as requests from '../lib/requests.ts';
import { customerSummaries } from '../lib/customer-data.ts';

const require = createRequire(import.meta.url);
function endpoint({ validToken = true, host = 'netlify', backend } = {}) {
  const intake=publicIntakeHarness({host,backend});
  const calls = { tokens: [], verified: [], records: [], intake:intake.state.calls };
  const client = {
    auth: { getUser: async token => { calls.verified.push(token); return validToken ? { data: { user: { id: 'verified-customer' } }, error: null } : { data: { user: null }, error: new Error('Invalid token') }; } },
    from: () => { throw new Error('Public clients must not write intake directly.'); },
  };
  const source = fs.readFileSync(new URL('../app/api/enquiries/route.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const loadedModule = { exports: {} };
  vm.runInThisContext('(function(exports,require,module,process){' + compiled + '\n})')(loadedModule.exports, id => id === '@/lib/request-body' ? { readJsonBody, BodyReadError } : id === '@/lib/public-intake' ? { savePublicIntake: async (...args) => { calls.records.push(args[2]); return intake.savePublicIntake(...args); } } : id === '@/lib/visitor-address' ? visitorAddressOn(host) : id === '@/lib/guest-enquiries' ? guestEnquiries : id === '@/lib/server' ? { publicSupabase: token => { calls.tokens.push(token); return client; } } : require(id), loadedModule, { env: {} });
  const send = (overrides = {}, headers = {}) => loadedModule.exports.POST(new Request('https://gary.example/api/enquiries', {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'https://gary.example', ...headers },
    body: JSON.stringify({ name: 'A Customer', email: 'customer@example.invalid', message: 'Please help me find a home.', consent: true, ...overrides }),
  }));
  return { send, calls, POST: loadedModule.exports.POST };
}

test('guest enquiry input cannot choose identity or internal workflow fields', async () => {
  const { send, calls } = endpoint();
  const response = await send({ user_id: 'another-customer', notes: 'Forged staff note', status: 'scheduled', customer_update: 'Fake confirmation' });
  assert.equal(response.status, 201);assert.equal(calls.verified.length, 0);
  for (const field of ['user_id','notes','status','customer_update']) assert.ok(!(field in calls.records[0]));
  const {guest}=await response.json();
  assert.equal(calls.intake[0].name,'submit_guest_enquiry');
  assert.match(guest.token,guestEnquiries.GUEST_ENQUIRY_TOKEN_PATTERN);
  assert.equal(calls.intake[0].args.link_digest,await guestEnquiries.guestEnquiryDigest(guest.token));
  assert.ok(!JSON.stringify(calls.intake[0]).includes(guest.token));
  assert.equal(response.headers.get('cache-control'),'no-store');
});

test('guest enquiries require email and can omit name and phone while receiving distinct private links', async () => {
  const {send,calls}=endpoint();
  const first=await send({name:undefined,phone:undefined,guest_key_digest:'forged',guest_thread:false});
  const second=await send({name:' ',phone:''});
  assert.equal(first.status,201);assert.equal(second.status,201);
  assert.notEqual((await first.json()).guest.token,(await second.json()).guest.token);
  for(const record of calls.records){assert.equal(record.name,'');assert.equal(record.email,'customer@example.invalid');assert.equal(record.phone,'');assert.ok(!('guest_key_digest' in record));assert.ok(!('guest_thread' in record));}
  for(const email of [undefined,'',' ','invalid'])assert.equal((await send({email})).status,400);
  assert.equal((await send({email:''},{authorization:'Bearer customer-session-token'})).status,400);
  assert.equal(calls.records.length,2);
});

test('live chat accepts a short greeting only with required email and uses the trusted chat intake RPC',async()=>{
  const {send,calls}=endpoint();
  assert.equal((await send({source:'chat',email:'',message:'Hi'})).status,400);
  assert.equal((await send({message:'Hi'})).status,400);
  const response=await send({source:'chat',message:'Hi',name:'',user_id:'forged'});
  assert.equal(response.status,201);const result=await response.json();assert.ok(result.enquiry_id&&result.guest.id===result.enquiry_id);
  assert.equal(calls.intake[0].name,'submit_home_chat');assert.equal(calls.intake[0].args.verified_user,null);
  assert.equal(calls.intake[0].args.link_digest,await guestEnquiries.guestEnquiryDigest(result.guest.token));
  assert.ok(!('user_id' in calls.intake[0].args.details));
  const account=await send({source:'chat',message:'Hi',name:''},{authorization:'Bearer account-token'});
  assert.equal(account.status,201);assert.equal((await account.json()).guest,undefined);
  assert.equal(calls.intake[1].name,'submit_home_chat');assert.equal(calls.intake[1].args.verified_user,'verified-customer');assert.equal(calls.intake[1].args.link_digest,null);
});

test('customer summaries group each private guest conversation by reference while retaining existing account and legacy guest history',()=>{
  const base={name:'Guest',phone:'',created_at:'2026-12-17T06:00:00Z'};
  const rows=customerSummaries([], [
    {...base,id:'anonymous-1',email:'',guest_thread:true}, {...base,id:'anonymous-2',email:'',guest_thread:true},
    {...base,id:'guest-with-email',email:'shared@example.invalid',guest_thread:true},
    {...base,id:'legacy-1',email:'shared@example.invalid'}, {...base,id:'legacy-2',email:'shared@example.invalid'},
    {...base,id:'account-1',user_id:'customer',email:'shared@example.invalid'}, {...base,id:'account-2',user_id:'customer',email:'other@example.invalid'},
  ], []);
  assert.equal(rows.length,5);
  assert.equal(rows.find(row=>row.customer_key==='guest:shared@example.invalid').enquiries.length,2);
  assert.equal(rows.find(row=>row.customer_key==='user:customer').enquiries.length,2);
  assert.equal(rows.filter(row=>row.customer_key.startsWith('guest-enquiry:')).length,3);
});

test('signed-in enquiries pass verified ownership separately from untrusted contact details', async () => {
  const { send, calls } = endpoint();
  const response = await send({}, { authorization: 'Bearer customer-session-token' });
  assert.equal(response.status, 201);assert.deepEqual(calls.tokens, ['customer-session-token']);
  assert.deepEqual(calls.verified, ['customer-session-token']);assert.ok(!('user_id' in calls.records[0]));assert.equal(calls.intake[0].args.verified_user,'verified-customer');
});

test('invalid sessions are rejected instead of silently submitting as a guest', async () => {
  const { send, calls } = endpoint({ validToken: false });
  assert.equal((await send({}, { authorization: 'Bearer invalid-token' })).status, 401);
  assert.equal(calls.records.length, 0);
});

test('malformed authorization and cross-origin requests never reach the database', async () => {
  const { send, calls } = endpoint();
  assert.equal((await send({}, { authorization: 'Basic credentials' })).status, 401);
  assert.equal((await send({}, { origin: 'https://another.example' })).status, 403);
  assert.equal(calls.records.length, 0);assert.equal(calls.tokens.length, 0);
});

test('both guest and authenticated enquiries retain input validation and request limits', async () => {
  const { send, calls } = endpoint();
  assert.equal((await send({ consent: false })).status, 400);
  assert.equal((await send({ message: 'short' })).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await send({}, { authorization: 'Bearer customer-token' })).status, 201);
  assert.equal((await send({}, { authorization: 'Bearer customer-token' })).status, 429);
  assert.equal(calls.records.length, 5);
});

test('Netlify, Vercel and Cloudflare rate limits isolate visitors using the host-owned IP header', async () => {
  for (const host of Object.keys(hostHeaders)) {
    const { send } = endpoint({ host });
    for (let i = 0; i < 5; i++) assert.equal((await send({}, visitorOn(host, '192.0.2.1', `198.51.100.${i}`))).status, 201);
    assert.equal((await send({}, visitorOn(host, '192.0.2.1', '203.0.113.1'))).status, 429);
    assert.equal((await send({}, visitorOn(host, '192.0.2.2', '203.0.113.1'))).status, 201);
  }
});

test('retired batch requests cannot silently create a general enquiry',async()=>{
 const {send,calls}=endpoint();
 assert.equal((await send({property_ids:['c6e53881-53a0-45cf-bdce-7fe020b0a610']})).status,400);
 assert.equal(calls.records.length,0);
});


test('oversized streamed enquiries never reach Auth or the database',async()=>{
 const {POST,calls}=endpoint();let cancelled=false,pulls=0;
 const body=new ReadableStream({pull(controller){pulls++;controller.enqueue(new Uint8Array(8192));},cancel(){cancelled=true;}});
 const response=await POST(new Request('https://gary.example/api/enquiries',{method:'POST',duplex:'half',headers:{origin:'https://gary.example','content-type':'application/json','content-length':'1'},body}));
 assert.equal(response.status,413);assert.equal(cancelled,true);assert.ok(pulls<=3);assert.equal(calls.records.length,0);assert.equal(calls.verified.length,0);
});


test('durable enquiry quotas reject a submission even when the current instance has no request history',async()=>{
 const backend={calls:[],data:null},h=endpoint({backend});
 const response=await h.send();assert.equal(response.status,429);assert.equal(backend.calls.length,1);assert.equal((await response.json()).ok,undefined);
});
test('unavailable trusted configuration and uncertain enquiry writes never report success',async()=>{
 for(const backend of [{calls:[],unavailable:true},{calls:[],error:{code:'42501',message:'private database detail'}},{calls:[],throwError:new Error('private transport detail')}]){
  const h=endpoint({backend}),response=await h.send();assert.equal(response.status,503);const result=await response.text();assert.doesNotMatch(result,/private database|private transport|"ok":true/);
 }
});

function conversationEndpoint(result) {
  const calls=[];
  const source=fs.readFileSync(new URL('../app/api/enquiries/conversation/route.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const loaded={exports:{}};
  vm.runInThisContext('(function(exports,require,module){'+compiled+'\n})')(loaded.exports,id=>{
    if(id==='@/lib/request-body')return {readJsonBody,BodyReadError};
    if(id==='@/lib/guest-enquiries')return guestEnquiries;
    if(id==='@/lib/requests')return requests;
    if(id==='@/lib/server')return {staffAdminClient:()=>({rpc(name,args){calls.push({name,args});return {abortSignal:async()=>result};}}),publicSupabase:()=>({auth:{getUser:async()=>({data:{user:{id:'verified-customer'}},error:null})}})};
    return require(id);
  },loaded);
  const send=(body,headers={})=>loaded.exports.POST(new Request('https://gary.example/api/enquiries/conversation',{
    method:'POST',headers:{'Content-Type':'application/json',origin:'https://gary.example',...headers},body:JSON.stringify(body),
  }));
  return {send,calls};
}

test('conversation access sends only a digest and rejects caller-selected records or malformed replies',async()=>{
  const token='a'.repeat(64),replyId='90000000-0000-4000-8000-000000000111';
  const {send,calls}=conversationEndpoint({data:{enquiry:{id:'fixture'},messages:[]},error:null});
  for (const body of [{token:'short'},{token,enquiry_id:replyId},{token,reply:'hello'},{token,reply_id:replyId},{token,reply_id:replyId,reply:'  '},{token,reply_id:replyId,reply:'x'.repeat(2001)}]) assert.equal((await send(body)).status,400);
  assert.equal((await send({token},{origin:'https://another.example'})).status,403);
  assert.equal(calls.length,0);
  const response=await send({token,reply_id:replyId,reply:'Thank you!'});
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(calls[0],{name:'home_guest_conversation',args:{link_digest:await guestEnquiries.guestEnquiryDigest(token),reply_id:replyId,reply_body:'Thank you!',mark_read:false}});
  assert.ok(!JSON.stringify(calls).includes(token));
  assert.equal((await send({token})).status,200);assert.equal(calls[1].args.reply_id,null);
  assert.equal((await send({enquiry_id:replyId})).status,401);
  assert.equal((await send({enquiry_id:replyId,user_id:'forged'},{authorization:'Bearer account-token'})).status,400);
  assert.equal((await send({enquiry_id:replyId,mark_read:true},{authorization:'Bearer account-token'})).status,200);
  assert.equal(calls[2].name,'home_account_conversation');assert.equal(calls[2].args.verified_user,'verified-customer');assert.equal(calls[2].args.target_enquiry,replyId);assert.equal(calls[2].args.mark_read,true);
});

test('unknown guest links, reply limits and backend failures have safe responses',async()=>{
  for(const [result,status] of [[{data:null,error:null},404],[{data:null,error:{code:'GH429'}},429],[{data:null,error:{code:'42501',message:'private database detail'}},503]]){
    const response=await conversationEndpoint(result).send({token:'b'.repeat(64)});
    assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'no-store');assert.doesNotMatch(await response.text(),/private database detail/);
  }
});

test('the saved list marks a waiting reply, looks it up only when the newest notice hides it, and never fails over it',async()=>{
 const source=fs.readFileSync(new URL('../app/api/enquiries/chat/route.ts',import.meta.url),'utf8'),compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const row=(id,unread_count,latest_kind)=>({id,unread_count,latest_kind}),lookups=[];let rows=[],answer=async()=>({data:[{enquiry_id:'hidden'}],error:null});
 const query=steps=>new Proxy({},{get:(_,name)=>name==='abortSignal'?()=>{lookups.push(steps);return answer();}:(...args)=>query([...steps,[name,...args]])}),loaded={exports:{}};
 vm.runInThisContext('(function(exports,require,module){'+compiled+'\n})')(loaded.exports,id=>id==='@/lib/request-body'?{readJsonBody,BodyReadError}:id==='@/lib/guest-enquiries'?guestEnquiries:id==='@/lib/requests'?requests
  :id==='@/lib/server'?{publicSupabase:()=>null,staffAdminClient:()=>({rpc:()=>({abortSignal:async()=>({data:rows,error:null})}),from:table=>query([['from',table]])})}:require(id),loaded);
 const waiting=async()=>{const response=await loaded.exports.POST(new Request('https://gary.example/api/enquiries/chat',{method:'POST',headers:{'Content-Type':'application/json',origin:'https://gary.example'},body:JSON.stringify({tokens:['c'.repeat(64)]})}));assert.equal(response.status,200);return Object.fromEntries((await response.json()).conversations.map(item=>[item.id,item.reply_waiting]));};
 rows=[row('own',1,'received'),row('status',1,'updated'),row('reply',2,'reply'),row('read',0,'reply'),row('quiet',0,null)];
 assert.deepEqual(await waiting(),{own:false,status:false,reply:true,read:false,quiet:false});assert.equal(lookups.length,0);
 rows=[row('hidden',2,'updated'),row('changed',2,'updated'),row('reply',1,'reply')];
 assert.deepEqual(await waiting(),{hidden:true,changed:false,reply:true});
 assert.deepEqual(lookups,[[['from','enquiry_client_activity'],['select','enquiry_id'],['eq','kind','reply'],['is','read_at',null],['in','enquiry_id',['hidden','changed']]]]);
 for(const failure of [async()=>({data:null,error:{message:'private database detail'}}),async()=>{throw new Error('offline');}]){answer=failure;assert.deepEqual(await waiting(),{hidden:false,changed:false,reply:true});}
});

test('chat availability and saved lists use only the intended aggregate or verified private scope',async()=>{
 const calls=[];
 const source=fs.readFileSync(new URL('../app/api/enquiries/chat/route.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const loaded={exports:{}};
 vm.runInThisContext('(function(exports,require,module){'+compiled+'\n})')(loaded.exports,id=>{
  if(id==='@/lib/request-body')return {readJsonBody,BodyReadError};
  if(id==='@/lib/guest-enquiries')return guestEnquiries;
  if(id==='@/lib/requests')return requests;
  if(id==='@/lib/server')return {publicSupabase:()=>({auth:{getUser:async()=>({data:{user:{id:'verified-customer'}},error:null})}}),staffAdminClient:()=>({rpc(name,args){calls.push({name,args});return {abortSignal:async()=>({data:name==='home_chat_status'?{available_count:1,within_hours:true}:[],error:null})};}})};
  return require(id);
 },loaded);
 const health=await loaded.exports.GET();assert.equal(health.status,200);assert.equal(health.headers.get('cache-control'),'no-store');assert.equal(calls[0].name,'home_chat_status');
 const list=(body,headers={})=>loaded.exports.POST(new Request('https://gary.example/api/enquiries/chat',{method:'POST',headers:{'Content-Type':'application/json',origin:'https://gary.example',...headers},body:JSON.stringify(body)}));
 const token='c'.repeat(64);
 assert.equal((await list({tokens:[token]})).status,200);assert.deepEqual(calls[1],{name:'home_enquiry_summaries',args:{verified_user:null,link_digests:[await guestEnquiries.guestEnquiryDigest(token)]}});
 assert.equal((await list({tokens:[token]},{authorization:'Bearer account-token'})).status,400);
 assert.equal((await list({user_id:'forged'})).status,400);
 assert.equal((await list({},{authorization:'Bearer account-token'})).status,200);assert.equal(calls[2].args.verified_user,'verified-customer');assert.deepEqual(calls[2].args.link_digests,[]);
 assert.ok(!JSON.stringify(calls).includes(token));
});
