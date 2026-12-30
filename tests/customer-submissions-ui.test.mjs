import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {ReplyDrafts} from '../lib/staff-inbox.ts';
import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const Calendar=()=>null;
const PopoverContent=({children})=>children;
const Popover=({open,children})=>React.Children.toArray(children).filter(child=>open||child.type!==PopoverContent);
const PopoverAnchor=()=>null;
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
  if(id==='./ui/calendar')return {Calendar};if(id==='./feedback-ratings')return {FeedbackRatingSummary:()=>null};
  if(id==='./delete-confirmation')return {DeleteConfirmation:props=>React.createElement('dialog',props)};if(id==='motion/react')return {...require(id),AnimatePresence:({children})=>children};
  if(id==='./ui/popover')return {Popover,PopoverContent,PopoverAnchor};
   if(id==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};
  if(id==='next/navigation')return {usePathname:()=>pathname,useRouter:()=>({back:()=>navigation.push('back'),push:href=>navigation.push(href)})};
  if(id==='@/lib/requests')return {fetchWithDeadline:async(url,init)=>{const call={url,headers:init.headers,body:JSON.parse(init.body)};calls.push(call);if(responseError)throw responseError;return respond?respond(call):Response.json({ok:true},{status:201});}};
  if(id.startsWith('.')||id.startsWith('@/')){const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);return load([base,base+'.ts',base+'.tsx'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile()));}return require(id);
 }vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(m.exports,dep,m);return m.exports;}
 let component,props;async function render(name,nextProps={}){const files={BackNavigation:'back-navigation',EnquiryForm:'enquiry-form',GuestEnquiryPage:'guest-enquiry-page',StaffGuestConversation:'staff-guest-conversation',StaffChatPresence:'staff-chat-presence',SubmissionManager:'submission-manager',SubmissionHistory:'submission-history'};component=load(root+'/components/'+(files[name]||'customer-submission-form')+'.tsx')[name];props=nextProps;await act(async()=>{renderer=TestRenderer.create(React.createElement(component,props));});return renderer;}
 t.after(async()=>{if(renderer)await act(async()=>renderer.unmount());for(const[k,old]of previous)if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k];});
 return {site,property,calls,navigation,browser,render,loaded:name=>modules.has(path.join(root,name)),get renderer(){return renderer;},path(value){pathname=value;},error(value){responseError=value;},respond(value){respond=value;},async language(value){language=value;await act(async()=>renderer.update(React.createElement(component,props)));}};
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
test('the review form tells the required and the optional consent apart, and a note has one plain consent',async t=>{
 const h=await harness(t),boxes=r=>r.root.findAllByType('label').filter(label=>label.props.className?.includes('consent-label')).map(label=>[label.props.className,!!label.findByType('input').props.required]);
 assert.deepEqual(boxes(await h.render('CustomerSubmissionForm',{kind:'feedback'})),[['consent-label consent-required',true],['consent-label consent-optional',false]]);
 assert.deepEqual(boxes(await h.render('CustomerSubmissionForm',{kind:'feedback',note:'bug'})),[['consent-label',true]]);
 const css=fs.readFileSync(root+'/app/customer-experience.css','utf8'),look=name=>css.match(new RegExp(`\\.${name}\\{([^}]*)\\}`))[1];
 assert.match(look('consent-optional'),/border-style:dashed/);assert.doesNotMatch(look('consent-required'),/dashed/);assert.match(look('consent-required'),/background:/);
});
test('the feedback widget form opts out of autofill and still submits the name and email',async t=>{
 const h=await harness(t),r=await h.render('CustomerSubmissionForm',{kind:'feedback',noAutofill:true}),form=r.root.findByType('form');
 const [name,email]=[r.root.findByProps({'data-field':'name'}),r.root.findByProps({type:'email'})];
 assert.equal(form.props.autoComplete,'off');
 for(const field of [name,email]){assert.doesNotMatch(field.props.name+field.props.autoComplete,/name|email/i);assert.equal(field.props['data-lpignore'],'true');}
 await act(async()=>r.root.findAllByType('input').find(n=>n.props.name==='rating'&&n.props.value===5).props.onChange());
 await act(async()=>form.props.onSubmit({preventDefault(){},currentTarget:{[name.props.name]:'A Customer',[email.props.name]:'customer@example.invalid',consent:'on',message:'A helpful experience.'}}));
 assert.equal(h.calls[0].body.name,'A Customer');assert.equal(h.calls[0].body.email,'customer@example.invalid');
});
for(const [note,language,question,button,thanks] of [['bug','en','What went wrong?','Send bug report','Thanks, it’s on its way.'],['idea','vi','Ý tưởng của bạn là gì?','Gửi ý tưởng','Cảm ơn bạn, nội dung đã được gửi.']])
 test(`the ${note} form asks only for a message, attaches the page and thanks the visitor (${language})`,async t=>{
  const h=await harness(t);Object.assign(h.browser,{innerWidth:390,innerHeight:844});Object.assign(h.browser.location,{pathname:'/en/homes',search:'?key=1',hash:'#private-link'});
  const r=await h.render('CustomerSubmissionForm',{kind:'feedback',note,noAutofill:true}),text=()=>JSON.stringify(r.toJSON());await h.language(language);
  assert.ok(text().includes(question)&&text().includes(button));
  assert.deepEqual(r.root.findAllByType('input').map(input=>[input.props.type,input.props.name,!!input.props.required]).filter(([,name])=>name!=='website').map(([type,,required])=>[type,required]),[['email',false],['checkbox',true]]);
  const message=r.root.findByType('textarea');let sent=0;assert.equal(message.props.required,true);
  for(const key of [{},{metaKey:true},{ctrlKey:true}])message.props.onKeyDown({key:'Enter',currentTarget:{form:{requestSubmit(){sent++;}}},...key});
  assert.equal(sent,2,'Enter alone makes a new line; with Cmd or Ctrl it sends');
  await act(async()=>r.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{consent:'on',message:'The map does not open.'}}));
  assert.deepEqual(h.calls.map(call=>[call.url,call.body]),[['/api/feedback',{name:'',email:'',consent:true,website:'',kind:note,message:'The map does not open.',page:'/en/homes',device:note==='bug'?`390×844 · ${navigator.userAgent}`:''}]]);
  assert.ok(r.root.findByProps({role:'status'}));assert.ok(text().includes(thanks));
 });
const waiting={property_id:null,publish_consent:false,status:'pending',created_at:'2026-12-25T03:00:00Z'};
const submitted=[{...waiting,id:'1',name:'A Customer',email:'customer@example.invalid',rating:5,message:'A helpful experience.'},
 {...waiting,id:'2',kind:'bug',name:'',email:'',rating:null,message:'The map does not open.',page:'/en/homes',device:'390×844 · Test browser'},
 {...waiting,id:'3',kind:'idea',name:'',email:'customer@example.invalid',rating:null,message:'Show the walking time to the lake.',page:'/vi',device:'',status:'handled'}];
/** The parts of the database client these lists use. Changes are kept in `calls`. */
function database(tables,calls=[]){
 const query=(name,result)=>Object.assign(Promise.resolve({data:result,error:null}),Object.fromEntries(['select','order','limit','eq','abortSignal','single'].map(step=>[step,(...given)=>{if(step==='select'||step==='eq')calls.push([name,step,...given]);return query(name,result);}])));
 return {calls,from:name=>({...Object.fromEntries(['select'].map(step=>[step,(...given)=>query(name,tables[name]??[])[step](...given)])),delete:()=>{calls.push([name,'delete']);return query(name,{id:'deleted'});}}),rpc:(...given)=>{calls.push(['rpc',...given]);return query('rpc',null);}};
}
async function studio(t,rows,staffRole){
 const h=await harness(t),db=database({feedback_submissions:rows}),said=[];
 Object.assign(h.site,{user:{id:'staff'},staffRole,notice:text=>said.push(text),editorTask:async job=>job(db,new AbortController().signal)});
 const r=await h.render('SubmissionManager',{kind:'feedback'}),words=node=>typeof node==='string'?node:(node.children??[]).map(words).join('');
 const list=()=>r.root.findByProps({className:'submission-records'}).findAllByType('button'),form=()=>r.root.findAllByType('form')[0];
 return {h,db,said,r,words,list,form,open:index=>act(async()=>list()[index].props.onClick()),actions:()=>form().findByProps({className:'property-order-actions'}).findAllByType('button'),buttons(){return this.actions().map(words);}};
}
test('staff find bug reports and ideas beside the reviews, with three states for everything',async t=>{
 const page=await studio(t,submitted,'editor'),{db,r,words,list,form,open}=page;
 assert.deepEqual(list().map(row=>words(row.findByType('strong'))+' | '+words(row.findByType('small'))+' | '+words(row.findByProps({className:'status-badge'}))),
  ['A Customer | General experience · 25/12/2026 | New','The map does not open. | Bug report · /en/homes · 25/12/2026 | New','Show the walking time to the lake. | Idea · /vi · 25/12/2026 | New']);
 const choice=index=>r.root.findAllByProps({className:'submission-status-filter'})[index].find(node=>node.props.onValueChange).props,filter=(index,value)=>act(async()=>choice(index).onValueChange(value));
 assert.deepEqual(React.Children.toArray(choice(1).children).map(option=>option.props.children),['All statuses','New','Published','Not approved']);
 await filter(0,'bug');assert.equal(list().length,1);await filter(0,'');
 await filter(1,'approved');assert.equal(list().length,0);await filter(1,'pending');assert.equal(list().length,3);
 await open(1);const detail=words(form());
 for(const part of ['Bug report','No email address was left.','/en/homes\n390×844 · Test browser'])assert.ok(detail.includes(part),part);
 assert.ok(!/undefined|null|\/ 5|Decision|Approve/.test(detail));assert.deepEqual(page.buttons(),['Close'],'nothing to decide');
 await open(0);assert.match(words(form()),/5 \/ 5.*Save decision/s);
 db.calls.length=0;await act(async()=>form().props.onSubmit({preventDefault(){},currentTarget:{decision:'declined',reply:''}}));
 assert.deepEqual(db.calls.find(([name])=>name==='rpc'),['rpc','moderate_feedback',{submission_id:'1',decision:'declined',reply:''}],'reviews are moderated as before');
});
test('owners and admins can delete feedback once they confirm, and other staff cannot',async t=>{
 const rows=[{...submitted[0],name:'',source:'connect',status:'approved'},submitted[1]],page=await studio(t,rows,'editor'),{h,db,said,r,form,open}=page,cleared=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{cleared.push([url,init.method]);return new Response(null,{status:204});});db.auth={getSession:async()=>({data:{session:{access_token:'staff-token'}}})};
 const dialog=()=>r.root.findAllByType('dialog')[0]?.props,ask=()=>act(async()=>page.actions().at(-1).props.onClick()),deleted=()=>db.calls.filter(([,step])=>step==='delete'||step==='eq');
 for(const role of ['editor','manager']){h.site.staffRole=role;await h.language('en');await open(0);assert.deepEqual(page.buttons(),['Save decision','Close'],role);}
 h.site.staffRole='admin';await h.language('en');assert.deepEqual(page.buttons(),['Save decision','Close','Delete']);
 await ask();assert.deepEqual([dialog().target,dialog().description,dialog().holdAction],['Anonymous · A helpful experience.','This deletes it permanently. It also disappears from the website. Connect keeps its own copy, so the stars still count in the average.','delete']);
 await act(async()=>dialog().onCancel());assert.equal(dialog(),undefined);assert.deepEqual(deleted(),[],'nothing happens without confirming');
 const work=h.site.editorTask;h.site.editorTask=async()=>{throw new Error('Disconnected');};await h.language('en');await ask();await act(async()=>dialog().onConfirm());
 assert.match(dialog().error,/Refresh before trying again/);assert.deepEqual([deleted(),said,cleared],[[],[],[]]);
 h.site.editorTask=work;await h.language('en');await act(async()=>dialog().onConfirm());
 assert.deepEqual(deleted(),[['feedback_submissions','delete'],['feedback_submissions','eq','id','1']]);assert.deepEqual(said,['Feedback deleted.']);
 assert.deepEqual(cleared,[['/api/admin/published-feedback','POST']],'visitors get the list without it');assert.equal(dialog(),undefined);assert.equal(form(),undefined);
 h.site.staffRole='owner';await h.language('en');await open(1);assert.deepEqual(page.buttons(),['Close','Delete']);await ask();
 assert.deepEqual([dialog().target,dialog().description],['Bug report · The map does not open.','This deletes it permanently.']);
 await act(async()=>dialog().onConfirm());assert.equal(cleared.length,1,'a bug report was never public');
});
test('customers see their own bug reports and ideas without a star rating',async t=>{
 const h=await harness(t),db=database({feedback_submissions:submitted});
 Object.assign(h.site,{user:{id:'customer'},accountTask:async job=>job(db,new AbortController().signal,'customer')});
 const r=await h.render('SubmissionHistory'),rows=()=>r.root.findAllByProps({className:'submission-history-row'}).map(row=>row.findByType('strong').children.join('')+' | '+row.findByType('small').children.at(-1));
 assert.deepEqual(rows(),['Feedback · 5/5 | Awaiting moderation','Bug report | Received','Idea | Received']);assert.ok(db.calls.some(call=>call.join()==='feedback_submissions,eq,user_id,customer'));
 await h.language('vi');assert.deepEqual(rows(),['Phản hồi · 5/5 | Chờ duyệt','Báo lỗi | Đã nhận','Ý tưởng | Đã nhận']);
});
test('the send button folds into a plane for mouse hover and keyboard focus, never for touch or reduced motion',async t=>{
 const h=await harness(t);let reduced=false;h.browser.matchMedia=()=>({matches:reduced,addEventListener(){},removeEventListener(){}});
 const r=await h.render('CustomerSubmissionForm',{kind:'feedback'}),button=()=>r.root.findAllByType('button').find(b=>b.props.type==='submit'),folded=()=>!!button().props['data-folded'];
 const run=(event,...args)=>act(async()=>button().props[event](...args));
 assert.equal(folded(),false);
 await run('onPointerEnter',{pointerType:'touch'});assert.equal(folded(),false);
 await run('onPointerEnter',{pointerType:'mouse'});assert.equal(folded(),true);assert.equal(button().props['data-phase'],'idle');assert.equal(button().props.disabled,false);
 await run('onPointerLeave');assert.equal(folded(),false);
 await run('onFocus',{currentTarget:{matches:()=>true}});assert.equal(folded(),true);await run('onBlur');assert.equal(folded(),false);
 reduced=true;await h.language('vi');await run('onPointerEnter',{pointerType:'mouse'});assert.equal(folded(),false);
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
 const calendar=()=>r.root.findByType(Calendar),trigger=()=>r.root.findByProps({className:'assistance-date-trigger'});
 const open=()=>act(async()=>trigger().props.onClick()),dateButton=trigger();
 const time=field('helped_time'),notes=field('notes'),formNode=form();
 const fields={name:'A Customer',email:'customer@example.invalid',consent:'on',helper_name:'Named Helper',channel:'zalo',helped_where:'Zalo conversation',helped_time:'14:30',notes:'Unsaved viewing notes'};
 await act(async()=>form().props.onSubmit({preventDefault(){},currentTarget:fields}));
 assert.equal(h.calls.length,0);
 assert.match(r.root.findByProps({role:'alert'}).children.join(''),/valid date/);
 assert.equal(h.loaded('components/assistance-calendar.tsx'),false,'the calendar downloads only when someone reaches for the date');
 await act(async()=>trigger().props.onPointerEnter());
 assert.equal(h.loaded('components/assistance-calendar.tsx'),true);assert.equal(r.root.findAllByType(Calendar).length,0);assert.equal(trigger().props['aria-expanded'],false);
 await open();assert.equal(trigger().props['aria-expanded'],true);
 const future=new Date('2999-01-01T00:00:00Z');
 await act(async()=>calendar().props.onSelect(future));
 assert.equal(field('helped_on').props.value,'');
 // This UTC instant is already January 13 in Hanoi.
 await act(async()=>calendar().props.onSelect(new Date('2026-01-12T21:30:00Z')));
 assert.equal(field('helped_on').props.value,'2026-01-13');assert.match(trigger().props['aria-label'],/Jan 13, 2026/);
 assert.equal(trigger().props['aria-expanded'],false,'choosing a day closes the calendar');assert.strictEqual(trigger(),dateButton);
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
 const button=()=>r.root.findAllByType('button').find(node=>node.props.role==='switch');
 await act(async()=>button().props.onClick());assert.equal(writes.length,0);
 await act(async()=>status('SUBSCRIBED'));assert.equal(writes.length,1);assert.equal(writes[0].name,'set_home_chat_presence');assert.equal(writes[0].args.p_available,true);
 await act(async()=>button().props.onClick());assert.equal(writes.length,2);assert.equal(writes[1].args.p_session,writes[0].args.p_session);assert.equal(writes[1].args.p_available,false);
});
test('the away switch is an empty track whose grey circle stands out in both themes',()=>{
 const css=fs.readFileSync(root+'/app/staff-inbox.css','utf8'),night=fs.readFileSync(root+'/app/public-theme.css','utf8').match(/--home-background:(#\w{6})/)[1];
 const light=channels=>channels.map(value=>value/255).map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4).reduce((sum,value,index)=>sum+value*[0.2126,0.7152,0.0722][index],0);
 const channels=hex=>[1,3,5].map(at=>parseInt(hex.slice(at,at+2),16)),contrast=(a,b)=>{const [low,high]=[a,b].map(hex=>light(channels(hex))).sort((x,y)=>x-y);return (high+0.05)/(low+0.05);};
 const rules=[...css.matchAll(/^(.*)\.staff-availability\[data-state=off\] \.staff-availability-track\{--knob:(#\w{6});background:([^;}]+)/gm)].map(([,theme,circle,track])=>({theme:theme.trim(),circle,track:{'#fff':'#ffffff','var(--paper)':night}[track]}));
 assert.deepEqual(rules.map(rule=>[rule.theme,rule.track]),[['','#ffffff'],['html[data-home-theme="dark"]',night]]);
 for(const {circle,track} of rules){assert.ok(contrast(circle,track)>=3,circle+' on '+track);assert.ok(Math.max(...channels(circle))-Math.min(...channels(circle))<=8,circle+' is grey');}
 assert.match(css,/\.staff-availability-track::after\{[^}]*background:var\(--knob,/);assert.match(css,/data-state=off\][^}]*box-shadow:inset 0 0 0 1px var\(--studio-control-border\)/,'a white track needs an outline');
});
test('the availability switch shows each state, retries, and survives a refresh but not going away',async t=>{
 const h=await harness(t),writes=[],stored=new Map();let status,failing=false;
 h.browser.sessionStorage={getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)};
 const channel={on:()=>channel,subscribe:callback=>{status=callback;return channel;}};
 h.site.user={id:'staff-1'};h.site.client={channel:()=>channel,removeChannel:async()=>{}};h.site.refreshEnquiryInbox=async()=>[];
 h.site.editorTask=async work=>work({rpc(name,args){writes.push(args);return {abortSignal:async()=>({error:failing?new Error('offline'):null})};}},new AbortController().signal);
 let r=await h.render('StaffChatPresence');
 const pill=()=>r.root.findAll(n=>n.type==='div'&&n.props['data-state'])[0],state=()=>pill().props['data-state'],toggle=()=>r.root.findByProps({role:'switch'}),words=()=>pill().findByProps({role:'status'}).children[0];
 assert.deepEqual([state(),words(),toggle().props['aria-checked']],['off','Away',false]);const label=toggle().props['aria-label'];
 await act(async()=>toggle().props.onClick());assert.deepEqual([state(),words(),toggle().props['aria-checked'],toggle().props['aria-label']],['connecting','Connecting…',true,label]);
 failing=true;await act(async()=>status('SUBSCRIBED'));assert.deepEqual([state(),words()],['problem','Not connected']);
 failing=false;await act(async()=>r.root.findByProps({'aria-label':'Retry chat connection'}).props.onClick());await act(async()=>status('SUBSCRIBED'));
 assert.deepEqual([state(),words()],['on','Available']);const session=writes[0].p_session;
 await act(async()=>r.unmount());r=await h.render('StaffChatPresence');assert.equal(toggle().props['aria-checked'],true,'A refresh keeps staff available');
 await act(async()=>status('SUBSCRIBED'));assert.equal(state(),'on');assert.ok(writes.every(write=>write.p_session===session),'The same chat session is reused');
 await act(async()=>toggle().props.onClick());assert.equal(state(),'off');await act(async()=>r.unmount());
 r=await h.render('StaffChatPresence');assert.equal(state(),'off');
 stored.set('gary-home-chat-available:staff-1',JSON.stringify({session,at:Date.now()-31*60000}));await act(async()=>r.unmount());
 r=await h.render('StaffChatPresence');assert.equal(state(),'off','An old choice is not restored');
});
const hanoi=time=>Date.parse('2026-12-24T'+time+':00+07:00');
async function presence(t,{at='12:00',choice=null,enquiries=[]}={}){
 t.mock.timers.enable({apis:['Date'],now:hanoi(at)});
 const h=await harness(t),writes=[],local=new Map(),tab=new Map(),key='gary-home-chat-choice:staff-1';let status;
 const store=map=>({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)});
 h.browser.localStorage=store(local);h.browser.sessionStorage=store(tab);if(choice)local.set(key,JSON.stringify(choice));
 const channel={on:()=>channel,subscribe:callback=>{status=callback;return channel;}};
 h.site.user={id:'staff-1'};h.site.enquiries=enquiries;h.site.client={channel:()=>channel,removeChannel:async()=>{}};h.site.refreshEnquiryInbox=async()=>[];
 h.site.editorTask=async work=>work({rpc(name,args){writes.push(args.p_available);return {abortSignal:async()=>({error:null})};}},new AbortController().signal);
 const r=await h.render('StaffChatPresence'),toggle=()=>r.root.findByProps({role:'switch'}),text=node=>typeof node==='string'?node:node.children.map(text).join('');
 const named=name=>r.root.findAllByType('button').find(n=>text(n)===name||n.props['aria-label']===name);
 return {h,r,writes,local,key,toggle,text,named,saved:()=>JSON.parse(local.get(key)),connect:()=>act(async()=>status('SUBSCRIBED')),click:name=>act(async()=>named(name).props.onClick()),
  flip:()=>act(async()=>toggle().props.onClick()),checked:()=>toggle().props['aria-checked'],notice:()=>r.root.findAllByProps({className:'staff-availability-popover staff-availability-notice'}).map(n=>text(n.findByType('p')))[0],
  store:value=>act(async()=>{local.set(key,JSON.stringify(value));h.browser.dispatchEvent(Object.assign(new Event('storage'),{key}));}),
  page:hidden=>act(async()=>{document.hidden=hidden;document.dispatchEvent(new Event('visibilitychange'));})};
}
test('one availability switch controls every Studio tab, and an old choice does not come back',async t=>{
 const p=await presence(t),now=hanoi('12:00');
 await p.store({available:true,changed:now,seen:now});assert.equal(p.checked(),true);await p.connect();assert.deepEqual(p.writes,[true]);
 await p.store({available:false,changed:now+1,seen:now+1});assert.equal(p.checked(),false);assert.equal(p.writes.at(-1),false,'This tab also stops being available');
 await p.store({available:true,changed:now+2,seen:now-10*60000});assert.equal(p.checked(),false);
 await p.flip();assert.equal(p.saved().available,true);await p.flip();assert.equal(p.saved().available,false);
});
test('going away asks first while live-chat customers wait',async t=>{
 const row={id:'a',live_chat:true,kind:'general',status:'new',created_at:new Date(hanoi('11:50')).toISOString()};
 const p=await presence(t,{enquiries:[row,{...row,id:'b'},{...row,id:'form',live_chat:false},{...row,id:'done',status:'closed'}]});
 await p.flip();assert.equal(p.checked(),true);await p.flip();
 assert.equal(p.checked(),true);assert.equal(p.text(p.r.root.findByProps({role:'alertdialog'}).findByType('p')),'2 customers are waiting.');
 await p.click('Stay available');assert.equal(p.checked(),true);await p.flip();await p.click('Go away');assert.equal(p.checked(),false);
});
test('returning from a locked phone reconnects at once and says how long staff were away',async t=>{
 const p=await presence(t);await p.flip();await p.connect();const before=p.writes.length;
 await p.page(true);t.mock.timers.setTime(hanoi('12:00')+30000);await p.page(false);assert.equal(p.writes.length,before,'A short absence changes nothing');
 await p.page(true);t.mock.timers.setTime(hanoi('12:06'));await p.page(false);await p.connect();
 assert.equal(p.writes.at(-1),true);assert.ok(p.writes.length>before);assert.equal(p.notice(),'You were away for 6 min. Customers can see you again.');
 await p.click('Dismiss');assert.equal(p.notice(),undefined);
});
test('working-hours reminders never switch for staff and respect a choice made since',async t=>{
 const p=await presence(t,{at:'09:01'});assert.match(p.notice(),/still away/);assert.equal(p.checked(),false);
 await p.click('Dismiss');assert.equal(p.notice(),undefined);
 const {dueReminder}=await import('../lib/staff-availability.ts'),due=(time,wanted,changed,dismissed=0)=>dueReminder({now:hanoi(time),wanted,changed:changed&&hanoi(changed),dismissed});
 assert.equal(due('09:00',false,0),'start');assert.equal(due('08:59',false,0),null);assert.equal(due('12:30',false,'12:00'),null,'Lunch');
 assert.equal(due('17:00',true,'10:00'),'end');assert.equal(due('16:59',true,'10:00'),null);assert.equal(due('19:00',true,'18:00'),null,'A late shift');
 assert.equal(due('07:00',true,0),'end');assert.equal(due('17:05',true,'10:00',hanoi('17:01')),null);
});
test('signing out ends availability for every tab',async()=>{
 const {forgetAvailability,chooseAvailability,restoredAvailability}=await import('../lib/staff-availability.ts'),store=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
 const previous=Object.getOwnPropertyDescriptor(globalThis,'window'),localStorage=store(),first={localStorage,sessionStorage:store()},second={localStorage,sessionStorage:store()};
 const use=value=>Object.defineProperty(globalThis,'window',{value,configurable:true,writable:true});
 try{use(first);chooseAvailability('s','one');use(second);assert.deepEqual(restoredAvailability('s'),{available:true,session:null});chooseAvailability('s','two');forgetAvailability('s');
  assert.equal(restoredAvailability('s').available,false);use(first);assert.equal(restoredAvailability('s').available,false);}
 finally{if(previous)Object.defineProperty(globalThis,'window',previous);else delete globalThis.window;}
});
