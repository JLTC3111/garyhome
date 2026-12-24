import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {ReplyDrafts} from '../lib/staff-inbox.ts';
import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const Calendar=()=>null;
const PopoverContent=({children})=>children;
const Popover=({open,children})=>React.Children.toArray(children).filter(child=>open||child.type!==PopoverContent);
const PopoverTrigger=({children})=>children;
async function harness(t){
 class Element{}class HTMLElement extends Element{}
 const browser=Object.assign(new EventTarget(),{Element,HTMLElement,history:{length:1},location:{origin:'https://gary.example',pathname:'/enquiry',search:'',hash:''}}),document=Object.assign(new EventTarget(),{body:{style:{}},documentElement:{}});
 class FormDataBoundary{constructor(values){this.values=values;}get(name){return this.values[name]??null;}}
 const globals={window:browser,document,Element,HTMLElement,FormData:FormDataBoundary,IS_REACT_ACT_ENVIRONMENT:true},previous=Object.entries(globals).map(([k,v])=>{const old=Object.getOwnPropertyDescriptor(globalThis,k);Object.defineProperty(globalThis,k,{value:v,writable:true,configurable:true});return [k,old];});
 let renderer,language='en',pathname='/',responseError=null,respond=null;const calls=[],navigation=[];
 const property={id:'c6e53881-53a0-45cf-bdce-7fe020b0a610',listing_code:'GH-000001',status:'published',listing_type:'rent',availability:'on_request',address:'Hanoi'};
 const site={user:null,configured:true,get language(){return language;},content:{properties:[property],settings:{contact_phone:'+84 356 175 046'}},t:(en,vi)=>language==='vi'?vi:en,accountTask:async job=>job({auth:{getSession:async()=>({data:{session:{access_token:'test-session'}}})}},new AbortController().signal)};
 const modules=new Map();function load(file){if(modules.has(file))return modules.get(file).exports;const m={exports:{}};modules.set(file,m);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;function dep(id){
  if(id==='./site-context')return {useSite:()=>site};if(id==='next/image')return {__esModule:true,default:props=>React.createElement('img',props)};
  if(id==='./ui/calendar')return {Calendar};
  if(id==='./ui/popover')return {Popover,PopoverContent,PopoverTrigger};
   if(id==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};
  if(id==='next/navigation')return {usePathname:()=>pathname,useRouter:()=>({back:()=>navigation.push('back'),push:href=>navigation.push(href)})};
  if(id==='@/lib/requests')return {fetchWithDeadline:async(url,init)=>{const call={url,headers:init.headers,body:JSON.parse(init.body)};calls.push(call);if(responseError)throw responseError;return respond?respond(call):Response.json({ok:true},{status:201});}};
  if(id.startsWith('.')||id.startsWith('@/')){const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);return load([base,base+'.ts',base+'.tsx'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile()));}return require(id);
 }vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(m.exports,dep,m);return m.exports;}
 let component,props;async function render(name,nextProps={}){const files={BackNavigation:'back-navigation',EnquiryForm:'enquiry-form',GuestEnquiryPage:'guest-enquiry-page',StaffGuestConversation:'staff-guest-conversation',StaffChatPresence:'staff-chat-presence'};component=load(root+'/components/'+(files[name]||'customer-submission-form')+'.tsx')[name];props=nextProps;await act(async()=>{renderer=TestRenderer.create(React.createElement(component,props));});return renderer;}
 t.after(async()=>{if(renderer)await act(async()=>renderer.unmount());for(const[k,old]of previous)if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k];});
 return {site,property,calls,navigation,browser,render,get renderer(){return renderer;},path(value){pathname=value;},error(value){responseError=value;},respond(value){respond=value;},async language(value){language=value;await act(async()=>renderer.update(React.createElement(component,props)));}};
}
test('back navigation uses browser history and a safe direct-entry fallback with translated labels',async t=>{
 const h=await harness(t);h.path('/homes/example');const r=await h.render('BackNavigation');await act(async()=>r.root.findByType('button').props.onClick());assert.deepEqual(h.navigation,['/homes']);
 h.browser.history.length=3;await act(async()=>r.root.findByType('button').props.onClick());assert.deepEqual(h.navigation,['/homes','back']);await h.language('vi');assert.equal(r.root.findByType('button').props['aria-label'],'Quay lại trang trước');h.path('/');await h.language('en');assert.equal(r.toJSON(),null);
});
test('feedback retains its selected rating through language changes and sends an authenticated private submission',async t=>{
 const h=await harness(t);h.site.user={id:'customer',email:'customer@example.invalid'};const r=await h.render('CustomerSubmissionForm',{kind:'feedback'});
 await act(async()=>r.root.findAllByType('input').find(n=>n.props.name==='rating'&&n.props.value===4).props.onChange());await h.language('vi');assert.equal(r.root.findAllByType('input').find(n=>n.props.name==='rating'&&n.props.value===4).props.checked,true);
 await act(async()=>r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{name:'A Customer',email:'customer@example.invalid',consent:'on',publish_consent:null,message:'A helpful experience.'}}));
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/api/feedback');assert.equal(h.calls[0].headers.Authorization,'Bearer test-session');assert.equal(h.calls[0].body.rating,4);assert.equal(h.calls[0].body.publish_consent,false);assert.ok(!('user_id' in h.calls[0].body));assert.ok(r.root.findByProps({role:'status'}));
});
test('assistance records the linked property and who, where and when without creating a viewing request',async t=>{
 const h=await harness(t),r=await h.render('CustomerSubmissionForm',{kind:'assistance',property:h.property});
 const fields={name:'A Customer',email:'customer@example.invalid',consent:'on',helper_name:'Named Helper',channel:'zalo',helped_where:'Zalo conversation',helped_on:'2026-01-12',helped_time:'14:30',notes:'The viewing introduction'};
 await act(async()=>r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:fields}));
 assert.equal(h.calls[0].url,'/api/assistance');for(const key of ['helper_name','channel','helped_where','helped_on','helped_time'])assert.equal(h.calls[0].body[key],fields[key]);assert.equal(h.calls[0].body.property_id,h.property.id);assert.ok(!('preferred_date' in h.calls[0].body));assert.ok(!('status' in h.calls[0].body));
});
test('open attribution calendar translates in place and submits the same Hanoi date and draft fields',async t=>{
 const h=await harness(t),r=await h.render('CustomerSubmissionForm',{kind:'assistance',property:h.property});
 const form=()=>r.root.findByType('form');
 const field=name=>r.root.findAllByProps({name}).find(node=>node.type==='input'||node.type==='textarea');
 const calendar=()=>r.root.findByType(Calendar);
 const open=()=>act(async()=>r.root.findByType(Popover).props.onOpenChange(true));
 const time=field('helped_time'),notes=field('notes'),formNode=form();
 const fields={name:'A Customer',email:'customer@example.invalid',consent:'on',helper_name:'Named Helper',channel:'zalo',helped_where:'Zalo conversation',helped_time:'14:30',notes:'Unsaved viewing notes'};
 await act(async()=>form().props.onSubmit({preventDefault(){},currentTarget:fields}));
 assert.equal(h.calls.length,0);
 assert.match(r.root.findByProps({role:'alert'}).children.join(''),/valid date/);
 await open();
 const future=new Date('2999-01-01T00:00:00Z');
 await act(async()=>calendar().props.onSelect(future));
 assert.equal(field('helped_on').props.value,'');
 // This UTC instant is already January 13 in Hanoi.
 await act(async()=>calendar().props.onSelect(new Date('2026-01-12T21:30:00Z')));
 assert.equal(field('helped_on').props.value,'2026-01-13');
 await open();
 const picker=calendar();
 await h.language('vi');
 assert.strictEqual(calendar(),picker);assert.strictEqual(form(),formNode);
 assert.strictEqual(field('helped_time'),time);assert.strictEqual(field('notes'),notes);
 assert.equal(calendar().props.locale.code,'vi');
 assert.equal(calendar().props.labels.labelYearDropdown(),'Chọn năm');
 assert.equal(field('helped_on').props.value,'2026-01-13');
 await act(async()=>form().props.onSubmit({preventDefault(){},currentTarget:{...fields,helped_on:field('helped_on').props.value}}));
 assert.equal(h.calls[0].body.helped_on,'2026-01-13');
 assert.equal(h.calls[0].body.helped_time,fields.helped_time);
 assert.equal(h.calls[0].body.notes,fields.notes);
});
test('an ambiguous timeout leaves the form available and never automatically replays a submission',async t=>{
 const h=await harness(t),r=await h.render('CustomerSubmissionForm',{kind:'feedback'});h.error(Error('Timed out'));
 await act(async()=>r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{name:'A Customer',email:'customer@example.invalid',consent:'on',message:'A helpful experience.'}}));
 assert.equal(h.calls.length,1);assert.match(r.root.findByProps({role:'alert'}).children.join(''),/could not be confirmed/);assert.equal(r.root.findAllByType('button').find(n=>n.props.type==='submit').props.disabled,false);await h.language('vi');assert.equal(h.calls.length,1);assert.ok(r.root.findByType('form'));
});

const feedbackFields={name:'A Customer',email:'customer@example.invalid',consent:'on',message:'A helpful experience.'};
const withMotion=h=>{h.browser.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});};
const submitButton=r=>r.root.findAllByType('button').find(node=>node.props.type==='submit');
const sendForm=(r,fields)=>act(async()=>r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:fields}));

test('the animated feedback send flies only after confirmation, cannot repeat and then shows the receipt',async t=>{
 const h=await harness(t);withMotion(h);let sent=0,release;h.respond(()=>new Promise(resolve=>{release=()=>resolve(Response.json({ok:true},{status:201}));}));
 const r=await h.render('CustomerSubmissionForm',{kind:'feedback',onSent:()=>sent++});
 assert.equal(submitButton(r).props['data-phase'],'idle');assert.equal(submitButton(r).props.disabled,false);
 // The held response settles later, so do not make act() wait for this submit promise.
 await act(async()=>{void r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:feedbackFields});});
 assert.equal(submitButton(r).props['data-phase'],'sending');assert.equal(submitButton(r).props.disabled,true);assert.equal(submitButton(r).props['aria-label'],'Sending…');assert.equal(sent,0);
 await act(async()=>release());
 assert.equal(submitButton(r).props['data-phase'],'flying');assert.equal(submitButton(r).props.disabled,true);assert.equal(sent,1);
 await sendForm(r,feedbackFields);assert.equal(h.calls.length,1);
 await h.language('vi');assert.equal(submitButton(r).props['aria-label'],'Đang gửi…');
 await act(async()=>new Promise(resolve=>setTimeout(resolve,1200)));
 assert.ok(r.root.findByProps({role:'status'}));assert.equal(r.root.findAllByType('form').length,0);assert.equal(sent,1);assert.equal(h.calls.length,1);
});

test('a failed animated send returns the button to rest and permits a deliberate retry',async t=>{
 const h=await harness(t);withMotion(h);let sent=0;const r=await h.render('CustomerSubmissionForm',{kind:'feedback',onSent:()=>sent++});
 h.respond(()=>Response.json({error:'rate'},{status:429}));await sendForm(r,feedbackFields);
 assert.match(r.root.findByProps({role:'alert'}).children.join(''),/wait a few minutes/);assert.equal(submitButton(r).props['data-phase'],'idle');assert.equal(submitButton(r).props.disabled,false);assert.equal(sent,0);
 h.respond(null);await sendForm(r,feedbackFields);assert.equal(h.calls.length,2);assert.equal(submitButton(r).props['data-phase'],'flying');assert.equal(r.root.findAllByProps({role:'alert'}).length,0);
});

test('assistance keeps its standard button and immediate receipt when motion is allowed',async t=>{
 const h=await harness(t);withMotion(h);const r=await h.render('CustomerSubmissionForm',{kind:'assistance',property:h.property});
 assert.equal(submitButton(r).props.className,'button');assert.equal(submitButton(r).props['data-button-variant'],'confirm');
 await sendForm(r,{...feedbackFields,helper_name:'Named Helper',channel:'zalo',helped_where:'Zalo',helped_on:'2026-01-12'});
 assert.ok(r.root.findByProps({role:'status'}));assert.equal(h.calls.length,1);
});

test('an unavailable feedback form keeps its animated button disabled',async t=>{
 const h=await harness(t);withMotion(h);h.site.configured=false;const r=await h.render('CustomerSubmissionForm',{kind:'feedback'});
 assert.equal(submitButton(r).props.disabled,true);assert.equal(submitButton(r).props['data-phase'],'idle');
});

test('feedback offers the published rental from the lightweight property index in both languages',async t=>{
 const h=await harness(t);
 h.site.content.properties=[];
 h.site.content.feedbackProperties=[h.property,{...h.property,id:'draft',status:'draft'},{...h.property,id:'let',availability:'rented'}];
 const r=await h.render('CustomerSubmissionForm',{kind:'feedback'});
 for(const language of ['en','vi']){
  await h.language(language);
  const field=r.root.find(node=>node.type.name==='SelectField'&&node.props.name==='property_id');
  const options=React.Children.toArray(field.props.children);
  assert.deepEqual(options.map(option=>option.props.value),['',h.property.id]);
  assert.match(options[1].props.children.join(''),/GH-000001.*Hanoi/);
 }
});

test('the guest contact form requires email and displays its private link in both languages',async t=>{
 const h=await harness(t),token='c'.repeat(64);
 h.respond(()=>Response.json({ok:true,guest:{token,reference:'GH-123456789ABC'}},{status:201}));
 const r=await h.render('EnquiryForm');
 assert.equal(r.root.findByProps({name:'name'}).props.required,false);assert.equal(r.root.findByProps({name:'email'}).props.required,true);
 await act(async()=>r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{email:'guest@example.invalid',message:'Please help me find a home.',consent:'on'}}));
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].body.name,'');assert.equal(h.calls[0].body.email,'guest@example.invalid');
 assert.equal(r.root.findByProps({href:'/enquiry#'+token}).type,'a');
 assert.equal(r.root.findByProps({readOnly:true}).props.value,'https://gary.example/enquiry#'+token);
 await h.language('vi');assert.ok(r.root.findAllByType('button').some(b=>b.children.includes('Sao chép liên kết')));
 assert.equal(r.root.findByProps({href:'/enquiry#'+token}).type,'a');
});

test('signed-in contact requests still require details and track the request in the account',async t=>{
 const h=await harness(t);h.site.user={id:'customer',email:'customer@example.invalid',user_metadata:{full_name:'Customer Name'}};
 const r=await h.render('EnquiryForm');
 for(const name of ['name','email'])assert.equal(r.root.findByProps({name}).props.required,true);
 await act(async()=>r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{name:'Customer Name',email:'customer@example.invalid',message:'Please help me find a home.',consent:'on'}}));
 assert.equal(h.calls[0].headers.Authorization,'Bearer test-session');
 assert.ok(r.root.findAllByType('a').some(a=>a.props.href==='/account'));
 assert.equal(r.root.findAllByProps({className:'guest-conversation-link'}).length,0);
});

test('private-link page reads the fragment and retries a failed guest reply using the same ID',async t=>{
 const h=await harness(t),token='d'.repeat(64),date='2026-12-17T06:00:00Z';
 h.browser.location.hash='#'+token;
 const initial={enquiry:{id:'90000000-0000-4000-8000-000000000001',kind:'general',status:'new',created_at:date,message:'My anonymous enquiry'},messages:[]};
 let failed=true;
 h.respond(call=>{
  if(!call.body.reply)return Response.json(initial);
  if(failed){failed=false;return Response.json({error:'Unavailable'},{status:503});}
  return Response.json({...initial,messages:[{id:call.body.reply_id,sender:'guest',message:call.body.reply,created_at:date}]});
 });
 const r=await h.render('GuestEnquiryPage');
 assert.equal(h.calls[0].url,'/api/enquiries/conversation');assert.deepEqual(h.calls[0].body,{token,mark_read:true});
 const field=()=>r.root.findByType('textarea'),send=()=>r.root.findAllByType('button').find(b=>b.children.includes('Send reply'));
 await act(async()=>field().props.onChange({target:{value:'My follow-up'}}));
 await act(async()=>send().props.onClick());assert.equal(field().props.value,'My follow-up');assert.ok(r.root.findByProps({role:'alert'}));
 await act(async()=>send().props.onClick());assert.equal(field().props.value,'');
 assert.equal(h.calls[1].body.reply_id,h.calls[2].body.reply_id);assert.equal(h.calls[2].body.reply,'My follow-up');
 assert.ok(r.root.findAllByType('li').some(li=>li.findAllByType('p').some(p=>p.children.includes('My follow-up'))));
});

test('staff can send and reload replies in the existing enquiry editor without submitting its outer form',async t=>{
 const h=await harness(t),enquiryId='90000000-0000-4000-8000-000000000002',sent=[],messages=[];
 const db={from(table){assert.equal(table,'enquiry_messages');const query={select:()=>query,eq:()=>query,order:()=>query,range:()=>query,abortSignal:async()=>({data:messages,count:messages.length,error:null})};return query;},rpc(name,args){sent.push({name,args});messages.push({id:args.reply_id,sender:'team',message:args.reply_body,created_at:'2026-12-17T06:00:00Z'});return {abortSignal:async()=>({data:null,error:null})};}};
 h.site.editorTask=async work=>work(db,new AbortController().signal);
 const r=await h.render('StaffGuestConversation',{enquiryId,customerName:'Lan',opening:{message:'Hello',created_at:'2026-12-17T05:00:00Z'},drafts:new ReplyDrafts(),disabled:false,onBusyChange:()=>{}});
 await act(async()=>r.root.findByType('textarea').props.onChange({target:{value:'We can arrange a viewing.'}}));
 const send=r.root.findAllByType('button').find(b=>b.props['aria-label']==='Send reply');assert.equal(send.props.type,'button');
 assert.equal(r.root.findAllByProps({className:'chat-send-sling'}).length,0);
 await act(async()=>send.props.onClick());
 assert.equal(sent[0].name,'reply_to_guest_enquiry');assert.equal(sent[0].args.target_enquiry,enquiryId);
 assert.equal(sent[0].args.reply_body,'We can arrange a viewing.');assert.equal(r.root.findByType('textarea').props.value,'');
 assert.ok(r.root.findAllByType('li').some(li=>li.props['data-sender']==='team'));
});

test('staff availability starts only on connection and releases the same tab lease when going offline',async t=>{
 const h=await harness(t),writes=[];let status;
 const channel={on:()=>channel,subscribe:callback=>{status=callback;return channel;}};
 h.site.client={channel:()=>channel,removeChannel:async()=>{}};
 h.site.refreshEnquiryInbox=async()=>[];
 h.site.editorTask=async work=>work({rpc(name,args){writes.push({name,args});return {abortSignal:async()=>({data:null,error:null})};}},new AbortController().signal);
 const r=await h.render('StaffChatPresence');
 const button=()=>r.root.findAllByType('button').find(node=>node.props['aria-pressed']!==undefined);
 await act(async()=>button().props.onClick());assert.equal(writes.length,0);
 await act(async()=>status('SUBSCRIBED'));assert.equal(writes.length,1);assert.equal(writes[0].name,'set_home_chat_presence');assert.equal(writes[0].args.p_available,true);
 await act(async()=>button().props.onClick());assert.equal(writes.length,2);assert.equal(writes[1].args.p_session,writes[0].args.p_session);assert.equal(writes[1].args.p_available,false);
});
