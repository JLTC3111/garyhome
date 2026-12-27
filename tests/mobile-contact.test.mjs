import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';
import {createRequire} from 'node:module';
import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const id='90000000-0000-4000-8000-000000000001',token='a'.repeat(64),reference='GH-900000000000',date='2026-12-17T06:00:00Z';

async function harness(t){
 class TrackedTarget extends EventTarget{
  listeners=new Map();
  addEventListener(type,callback,options){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(callback);super.addEventListener(type,callback,options);}
  removeEventListener(type,callback,options){this.listeners.get(type)?.delete(callback);super.removeEventListener(type,callback,options);}
  count(type){return this.listeners.get(type)?.size||0;}
 }
 const stored=new Map(),localStorage={getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value)};
 const media=Object.assign(new TrackedTarget(),{matches:true}),page=Object.assign(new TrackedTarget(),{hidden:false}),browser=Object.assign(new TrackedTarget(),{matchMedia:()=>media,localStorage,location:{origin:'https://gary.example'}});
 class FormDataFixture{constructor(fields){this.fields=fields;}get(key){return this.fields[key]??null;}}
 const globals={window:browser,document:page,FormData:FormDataFixture,IS_REACT_ACT_ENVIRONMENT:true},old=Object.entries(globals).map(([name,value])=>{const previous=Object.getOwnPropertyDescriptor(globalThis,name);Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});return [name,previous];});
 let renderer,language='en',focusCount=0,created=false,replyFails=false,unread=0,latest='received';const channels=new Set(),posts=[],messages=[],swings=[];
 const client={channel(topic){const callbacks=new Map();const channel={topic,callbacks,on(_type,filter,callback){callbacks.set(filter.event,callback);return this;},subscribe(callback){channels.add(channel);callback('SUBSCRIBED');return this;}};return channel;},async removeChannel(channel){channels.delete(channel);}};
 const site={language,user:null,configured:true,sessionResolved:true,client,publicClient:client,notice:()=>{},content:{settings:{whatsapp_phone:'0363327342',zalo_phone:'0363327342'}},t:(en,vi)=>language==='vi'?vi:en};
 const modules=new Map();function load(file){if(modules.has(file))return modules.get(file).exports;const result={exports:{}};modules.set(file,result);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  function dep(name){
   if(name==='./site-context')return {useSite:()=>site};
   if(name==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};
   if(name==='next/navigation')return {usePathname:()=>'/en'};
   if(name==='@/lib/requests')return {fetchWithDeadline:async(url,init={})=>{
    const body=init.body?JSON.parse(init.body):null;posts.push({url,body});
    if(url==='/api/enquiries/chat'&&!body)return Response.json({available_count:1,server_time:date,available_until:date,within_hours:true});
    if(url==='/api/enquiries/chat')return Response.json({conversations:created?[{id,kind:'general',status:'new',subject:'Hi',created_at:date,last_activity_at:date,unread_count:unread,latest_kind:latest,reply_waiting:unread>0&&latest==='reply'}]:[]});
    if(url==='/api/enquiries'){created=true;unread=1;return Response.json({ok:true,enquiry_id:id,guest:{id,token,reference}},{status:201});}
    if(url==='/api/enquiries/conversation'){if(body.reply&&replyFails)return Response.json({error:'save'},{status:503});if(body.mark_read)unread=0;if(body.reply)messages.push({id:body.reply_id,sender:'guest',message:body.reply,created_at:date});return Response.json({enquiry:{id,kind:'general',status:'new',created_at:date,message:'Hi'},messages,notifications:[{id:'event',kind:latest,created_at:date,read_at:body.mark_read?date:null}],unread_count:unread});}
    throw new Error('Unexpected request '+url);
   }};
   if(name.startsWith('.')||name.startsWith('@/')){const base=name.startsWith('@/')?path.join(root,name.slice(2)):path.resolve(path.dirname(file),name);return load([base,base+'.tsx',base+'.ts'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile()));}return require(name);
  }
  vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(result.exports,dep,result);return result.exports;
 }
 const {FloatingContact}=load(root+'/components/floating-contact.tsx'),view=()=>React.createElement(FloatingContact);
 const toggle={focus(){focusCount++;}};
 await act(async()=>{renderer=TestRenderer.create(view(),{createNodeMock:node=>node.props.className==='mobile-contact-toggle'?toggle:node.props.className==='contact-chat-glyph'?{animate:frames=>swings.push(frames)}:null});});
 const announce=()=>act(async()=>{for(const channel of channels)if(channel.topic==='gary-home:enquiry:'+id)channel.callbacks.get('changed')?.({payload:{ignored:'fixture'}});await new Promise(resolve=>setTimeout(resolve,180));});
 t.after(async()=>{if(renderer)await act(async()=>renderer.unmount());for(const[name,previous]of old)if(previous)Object.defineProperty(globalThis,name,previous);else delete globalThis[name];});
 return {load,swings,failReplies(value){replyFails=value;},site,page,browser,media,channels,posts,stored,get renderer(){return renderer;},get focusCount(){return focusCount;},button:()=>renderer.root.findByProps({className:'mobile-contact-toggle'}),panel:()=>renderer.root.findByProps({role:'dialog'}),desktop:()=>renderer.root.findAllByType('button').find(b=>b.props.className==='contact-widget-action contact-widget-live'||b.props.className==='contact-widget-live-fallback'),async refresh(vi){if(vi){language=vi;site.language=vi;}await act(async()=>renderer.update(view()));},async staffReply(){unread=1;latest='reply';messages.push({id:'message-1',sender:'team',message:'Welcome to Gary Home.',created_at:date});await announce();},async notify(kind,count){unread=count;latest=kind;await announce();},async unmount(){await act(async()=>renderer.unmount());renderer=null;}};
}

test('the existing desktop glyph and mobile message icon open the live chat while retaining WhatsApp and Zalo',async t=>{
 const h=await harness(t);assert.equal(h.button().props['aria-expanded'],false);assert.equal(h.panel().props.hidden,true);assert.equal(h.panel().props.inert,true);assert.equal(h.desktop().props['aria-controls'],h.panel().props.id);
 await act(async()=>h.desktop().props.onClick());assert.equal(h.button().props['aria-expanded'],true);assert.equal(h.panel().props.inert,false);
 assert.ok(h.panel().findAllByType('small').some(node=>node.children.join('').includes('09:00–17:00')));
 assert.equal(h.panel().findAllByProps({name:'email'}).length,0);
 assert.equal(h.panel().findAllByProps({name:'consent'}).length,0);
 assert.equal(h.panel().findByProps({name:'message'}).props.placeholder,'Type a message…');
 assert.equal(h.panel().findByProps({'aria-label':'Send message'}).props.disabled,true);
 const channels=node=>node.findAllByType('a').filter(a=>a.props.target==='_blank'&&a.props['aria-label']);const links=channels(h.panel());assert.deepEqual(channels(h.renderer.root.findByProps({className:'contact-widget contact-widget-desktop '})).map(a=>a.props.href),links.map(a=>a.props.href));assert.deepEqual(links.map(a=>a.props.href),['https://wa.me/84363327342','https://zalo.me/0363327342']);
 await act(async()=>h.button().props.onClick());assert.equal(h.panel().props.hidden,true);
});

test('Escape returns focus, minimizing retains the chat draft and resizing keeps the conversation accessible',async t=>{
 const h=await harness(t),open=()=>act(async()=>h.button().props.onClick());
 await open();const form=h.panel().findByType('form');assert.equal(h.browser.count('keydown'),1);
 await act(async()=>h.panel().findByProps({name:'message'}).props.onChange({target:{value:'Hello'}}));
 const escape=new Event('keydown',{cancelable:true});Object.defineProperty(escape,'key',{value:'Escape'});await act(async()=>h.browser.dispatchEvent(escape));assert.equal(h.button().props['aria-expanded'],false);assert.equal(h.focusCount,1);assert.equal(h.browser.count('keydown'),0);
 await open();assert.strictEqual(h.panel().findByType('form'),form);
 assert.equal(h.panel().findByProps({name:'message'}).props.value,'Hello');
 h.media.matches=false;await act(async()=>h.media.dispatchEvent(new Event('change')));assert.equal(h.button().props['aria-expanded'],true);
 await h.unmount();assert.equal(h.browser.count('keydown'),0);assert.equal(h.browser.count('focus'),0);assert.equal(h.channels.size,0);
});

test('language changes preserve the opened chat and removing messaging apps preserves the live option without dead links',async t=>{
 const h=await harness(t);await act(async()=>h.button().props.onClick());
 await h.refresh('vi');assert.match(h.button().props['aria-label'],/Đóng trao đổi trực tiếp/);assert.equal(h.button().props['aria-expanded'],true);
 assert.equal(h.panel().findByProps({name:'message'}).props.placeholder,'Nhập lời nhắn…');
 assert.ok(h.renderer.root.findAllByType('a').some(a=>a.props['aria-label']==='Liên hệ Gary Home qua WhatsApp'));
 h.site.content.settings.zalo_phone='';await h.refresh();assert.equal(h.renderer.root.findAllByType('a').filter(a=>a.props['aria-label']?.includes('Zalo')).length,0);
 h.site.content.settings.whatsapp_phone='';await h.refresh();assert.ok(h.desktop());assert.equal(h.desktop().props.className,'contact-widget-live-fallback');
 assert.equal(h.renderer.root.findAllByType('a').filter(a=>a.props['aria-label']?.includes('WhatsApp')).length,0);
});

test('live chat requests contact details after the first draft, saves the conversation and delivers follow-up replies',async t=>{
 const h=await harness(t);await act(async()=>h.button().props.onClick());
 await act(async()=>h.panel().findByProps({name:'message'}).props.onChange({target:{value:'Hi'}}));
 const submit=fields=>act(async()=>h.panel().findByType('form').props.onSubmit({preventDefault(){},currentTarget:fields}));
 await submit({message:'Hi'});
 assert.equal(h.posts.filter(p=>p.url==='/api/enquiries').length,0);
 assert.equal(h.panel().findByProps({name:'message'}).props.value,'Hi');
 assert.equal(h.panel().findByProps({name:'email'}).props.required,true);
 assert.equal(h.panel().findByProps({name:'consent'}).props.required,true);
 assert.equal(h.panel().findByProps({name:'name'}).props.required,undefined);
 await submit({email:'visitor@example.invalid',name:''});
 assert.equal(h.posts.filter(p=>p.url==='/api/enquiries').length,0);
 assert.ok(h.panel().findByProps({role:'alert'}));
 await submit({email:'visitor@example.invalid',name:'',consent:'on'});
 const initial=h.posts.find(p=>p.url==='/api/enquiries');assert.equal(initial.body.source,'chat');assert.equal(initial.body.email,'visitor@example.invalid');assert.equal(initial.body.message,'Hi');
 assert.ok([...h.stored.values()].some(value=>JSON.parse(value)[0]?.id===id));
 const replyBox=h.panel().findByProps({className:'guest-conversation-reply home-chat-composer'});
 await act(async()=>replyBox.findByType('textarea').props.onChange({target:{value:'Is this apartment available?'}}));
 await act(async()=>replyBox.findByProps({'aria-label':'Send reply'}).props.onClick());
 assert.ok(h.posts.some(p=>p.url==='/api/enquiries/conversation'&&p.body.reply==='Is this apartment available?'&&p.body.token===token));
 assert.ok(h.panel().findAllByType('p').some(p=>p.children.includes('Is this apartment available?')));
 await act(async()=>h.button().props.onClick());assert.equal(h.panel().props.hidden,true);
 await h.staffReply();assert.match(h.button().props['aria-label'],/1 unread notifications/);
 await act(async()=>h.button().props.onClick());assert.ok(h.panel().findAllByType('p').some(p=>p.children.includes('Welcome to Gary Home.')));
 assert.ok(h.posts.filter(p=>p.url==='/api/enquiries/conversation').some(p=>p.body.token===token&&p.body.mark_read));
});

test('customers can add translated emojis to a chat draft and no file attachment is offered',async t=>{
 const h=await harness(t);await act(async()=>h.button().props.onClick());
 const button=label=>h.panel().findAllByType('button').find(node=>node.props['aria-label']===label),field=()=>h.panel().findByProps({name:'message'});
 assert.equal(h.panel().findAllByProps({type:'file'}).length,0);
 await act(async()=>field().props.onChange({target:{value:'Hi '}}));
 await act(async()=>button('Insert emoji').props.onClick());await act(async()=>button('Home').props.onClick());
 assert.equal(field().props.value,'Hi 🏠');
 const escape={key:'Escape',target:null,prevented:false,stopped:false,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};
 await act(async()=>h.panel().findByProps({className:'chat-prompt'}).props.onKeyDown(escape));
 assert.equal(escape.stopped,true);assert.equal(button('Home'),undefined);assert.equal(h.button().props['aria-expanded'],true);
 await h.refresh('vi');await act(async()=>button('Chèn biểu tượng cảm xúc').props.onClick());assert.ok(button('Chìa khóa'));
 await act(async()=>field().props.onChange({target:{value:'a'.repeat(2000)}}));await act(async()=>button('Nhà').props.onClick());assert.equal(field().props.value.length,2000);
});
test('Enter sends from a desktop keyboard but not while composing Vietnamese text or on touch',async t=>{
 const h=await harness(t);await act(async()=>h.button().props.onClick());
 const press=(extra={})=>{const event={key:'Enter',shiftKey:false,nativeEvent:{isComposing:false},prevented:false,preventDefault(){this.prevented=true;},...extra};h.panel().findByProps({name:'message'}).props.onKeyDown(event);return event.prevented;};
 h.media.matches=false;await act(async()=>{assert.equal(press(),true);assert.equal(press({shiftKey:true}),false);assert.equal(press({nativeEvent:{isComposing:true}}),false);});
 h.media.matches=true;await act(async()=>assert.equal(press(),false));
});
test('phones and tablets get WhatsApp and Zalo only in the chat window and desktop only in the corner bar',()=>{
 const css=fs.readFileSync(root+'/app/contact-widget.css','utf8'),query='(max-width:1200px),(hover:none) and (pointer:coarse)',start=css.indexOf('@media '+query),touch=css.slice(start,css.indexOf('\n}',start));
 assert.ok(start>0);assert.match(css.slice(0,start),/\.home-chat-channels\{display:none\}/);
 assert.match(touch,/\.contact-widget-desktop\{display:none\}/);assert.match(touch,/\.home-chat-channels\{display:flex/);assert.match(touch,/\.mobile-contact-dock\{display:block/);
 const script=fs.readFileSync(root+'/components/floating-contact.tsx','utf8').match(/TOUCH_LAYOUT="([^"]+)"/)[1];assert.equal(script.replace(/: |, /g,m=>m[0]),query);
});

test('a confirmed chat reply plays one launch, a failed reply plays none and reduced motion stays still',async t=>{
 const h=await harness(t);await act(async()=>{h.media.matches=false;h.media.dispatchEvent(new Event('change'));});
 await act(async()=>h.button().props.onClick());
 const field=()=>h.panel().findByProps({'aria-label':'Your message'}),bursts=()=>h.renderer.root.findAllByProps({className:'sling-burst'}).length;
 const send=()=>h.panel().findAllByType('button').find(b=>b.props.className==='button home-chat-send');
 const wait=ms=>act(async()=>new Promise(resolve=>setTimeout(resolve,ms)));
 assert.equal(send().props.type,'submit');assert.equal(bursts(),0);
 await act(async()=>field().props.onChange({target:{value:'Hi'}}));
 const submit=fields=>act(async()=>h.panel().findByType('form').props.onSubmit({preventDefault(){},currentTarget:fields}));
 await submit({});await submit({email:'guest@example.invalid',consent:'on'});await wait(20);
 const reply=()=>h.panel().findByProps({'aria-label':'Your reply'}),replies=()=>h.posts.filter(post=>post.body?.reply).length;
 assert.equal(send().props.type,'button');assert.equal(bursts(),0);
 await act(async()=>reply().props.onChange({target:{value:'First reply'}}));await act(async()=>send().props.onClick());
 assert.equal(replies(),1);assert.equal(reply().props.value,'');assert.equal(bursts(),1);
 await wait(800);assert.equal(bursts(),0);
 h.failReplies(true);await act(async()=>reply().props.onChange({target:{value:'Second reply'}}));await act(async()=>send().props.onClick());
 assert.equal(bursts(),0);assert.equal(reply().props.value,'Second reply');assert.equal(send().props.disabled,false);assert.ok(h.panel().findByProps({role:'alert'}));
 h.failReplies(false);await act(async()=>{h.media.matches=true;h.media.dispatchEvent(new Event('change'));});
 await act(async()=>send().props.onClick());assert.equal(reply().props.value,'');assert.equal(bursts(),0);
 const ids=h.posts.filter(post=>post.body?.reply==='Second reply').map(post=>post.body.reply_id);assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);
});

test('the desktop chat button names its action and hours, and shows the hours only while the chat is closed',async t=>{
 const h=await harness(t),{withinChatHours}=h.load(root+'/lib/home-chat.ts');
 for(const [time,open] of [['01:59',false],['02:00',true],['09:59',true],['10:00',false],['20:00',false]])assert.equal(withinChatHours(new Date(`2026-12-28T${time}:00Z`)),open,time);
 const words=()=>h.desktop().findByType('strong').children.join('');
 assert.equal(words(),'Chat with us');assert.match(h.desktop().props['aria-label'],/^Chat with us, (Open now|Replies from 09:00 Hanoi)$/);
 assert.equal(h.desktop().findAllByType('small').length,1);
 await act(async()=>h.desktop().props.onClick());assert.equal(words(),'Close chat');assert.equal(h.desktop().props['aria-label'],'Close chat');assert.equal(h.desktop().findAllByType('small').length,0);
 await h.refresh('vi');assert.equal(words(),'Đóng trao đổi');await h.refresh('en');
 await act(async()=>h.panel().findByProps({name:'message'}).props.onChange({target:{value:'Hi'}}));
 const submit=()=>act(async()=>h.panel().findByType('form').props.onSubmit({preventDefault(){},currentTarget:{message:'Hi',email:'visitor@example.invalid',name:'',consent:'on'}}));
 await submit();await submit();await act(async()=>h.desktop().props.onClick());assert.equal(h.desktop().props['data-waiting'],undefined);
 await h.staffReply();assert.equal(h.desktop().props['data-waiting'],true);assert.equal(h.button().props['data-waiting'],true);assert.match(h.desktop().props['aria-label'],/1 unread notifications/);
 await act(async()=>h.desktop().props.onClick());assert.equal(h.desktop().props['data-waiting'],undefined);
});
test('the ring and the bell signal a waiting reply only, and stay quiet while the chat is open',async t=>{
 const h=await harness(t);h.media.matches=false;await act(async()=>h.button().props.onClick());
 await act(async()=>h.panel().findByProps({name:'message'}).props.onChange({target:{value:'Hi'}}));
 const submit=()=>act(async()=>h.panel().findByType('form').props.onSubmit({preventDefault(){},currentTarget:{message:'Hi',email:'visitor@example.invalid',name:'',consent:'on'}}));
 await submit();await submit();await act(async()=>h.button().props.onClick());
 const ring=()=>[h.desktop(),h.button()].map(button=>button.props['data-waiting']),number=()=>Number(/(\d+) unread/.exec(h.button().props['aria-label'])?.[1]??0);
 for(const [kind,count] of [['received',1],['updated',2]]){await h.notify(kind,count);assert.equal(number(),count);assert.deepEqual(ring(),[undefined,undefined],kind);assert.equal(h.swings.length,0,kind);}
 await h.notify('reply',3);assert.equal(number(),3);assert.deepEqual(ring(),[true,true]);assert.equal(h.swings.length,2,'the desktop and the phone icon each swing once');
 await act(async()=>h.button().props.onClick());assert.equal(number(),0);assert.deepEqual(ring(),[undefined,undefined]);
 await act(async()=>h.panel().findByProps({className:'text-link home-chat-back'}).props.onClick());
 await h.notify('reply',1);assert.equal(number(),1);assert.deepEqual(ring(),[undefined,undefined],'the open chat already shows it');assert.equal(h.swings.length,2);
 await act(async()=>h.button().props.onClick());assert.deepEqual(ring(),[true,true]);assert.equal(h.swings.length,2);
});
test('the chat window moves at once both ways, goes on from where it is midway, stays painted until it has closed and respects reduced motion',async()=>{
 const code=ts.transpileModule(fs.readFileSync(root+'/components/use-chat-morph.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,m={exports:{}};
 vm.runInThisContext('(function(exports,require,module){'+code+'\n})')(m.exports,require,m);
 const now={clipPath:'inset(9px round 9px)',transform:'matrix(1, 0, 0, 1, 0, 9)',opacity:'0.4'};
 const old=Object.getOwnPropertyDescriptor(globalThis,'window');let reduced=false;Object.defineProperty(globalThis,'window',{value:{matchMedia:()=>({matches:reduced}),getComputedStyle:()=>now},configurable:true,writable:true});globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const played=[],box=(left,bottom,width,height)=>({getBoundingClientRect:()=>({left,bottom,width,height})});
 const panel={style:{display:'',setProperty(name,value){this[name]=value;},removeProperty(name){this[name]='';}},...box(100,500,420,400),animate(frames,options){const animation={frames,options,cancelled:0,cancel(){this.cancelled++;}};played.push(animation);return animation;}};
 const Probe=({open})=>{m.exports.useChatMorph({current:panel},open,()=>box(138,580,208,51));return null;};
 let r;const show=open=>act(async()=>r.update(React.createElement(Probe,{open}))),first=()=>played.at(-1).frames[0],last=()=>played.at(-1).frames.at(-1);
 const atButton=frame=>{assert.match(frame.clipPath,/^inset\(349px 174px 0px 38px /);assert.equal(frame.transform,'translate(0px,80px)');assert.equal(frame.opacity,0);},inFull=frame=>{assert.match(frame.clipPath,/^inset\(-40px /);assert.equal(frame.transform,'translate(0px,0px)');assert.equal(frame.opacity,1);};
 try{
  await act(async()=>{r=TestRenderer.create(React.createElement(Probe,{open:false}));});assert.equal(played.length,0);
  await show(true);atButton(first());inFull(last());
  await show(false);assert.equal(played.length,2);assert.equal(played[0].cancelled,1);assert.deepEqual(first(),now);atButton(last());assert.equal(panel.style.display,'grid');
  played[1].onfinish();assert.equal(panel.style.display,'');
  await show(true);played[2].onfinish();await show(false);inFull(first());atButton(last());assert.equal(panel.style.display,'grid');
  for(const {options} of played){const [x,y]=options.easing.match(/[\d.]+/g).map(Number);assert.ok(y>x&&!options.direction,'a press shows at once');}
  reduced=true;await show(true);assert.equal(played.length,4);assert.equal(played[3].cancelled,1);assert.equal(panel.style.display,'');
 }finally{await act(async()=>r.unmount());if(old)Object.defineProperty(globalThis,'window',old);else delete globalThis.window;}
});

test('a full pull on the send button sends once, a short pull does not and a tap still works',async t=>{
 const h=await harness(t);h.media.matches=false;await act(async()=>h.button().props.onClick());
 const send=()=>h.panel().findByProps({'aria-label':'Send message'});assert.equal(send().props.onPointerDown,undefined);
 await act(async()=>h.panel().findByProps({name:'message'}).props.onChange({target:{value:'Hi'}}));
 const marks=[];let clicks=0;const element={style:{setProperty(){},removeProperty(){}},parentElement:{setAttribute:(_,value)=>marks.push(value),removeAttribute:()=>marks.push('rest')},closest:()=>null,setPointerCapture(){},click(){clicks++;assert.equal(browserClick(0),false);}};
 const at=(x,y)=>({currentTarget:element,pointerId:1,isPrimary:true,button:0,buttons:1,clientX:x,clientY:y});
 /** True when the page stopped the click. */
 function browserClick(detail){let stopped=false;send().props.onClick({detail,preventDefault(){stopped=true;}});return stopped;}
 const pull=(x,y)=>act(async()=>{const p=send().props;p.onPointerDown(at(0,0));p.onPointerMove(at(x,y));p.onPointerUp(at(x,y));});
 await pull(3,4);assert.equal(clicks,0);await act(async()=>assert.equal(browserClick(1),false));
 await pull(12,9);assert.equal(clicks,0);assert.deepEqual(marks.slice(-2),['held','rest']);await act(async()=>assert.equal(browserClick(1),true));
 await pull(60,80);assert.equal(clicks,1);assert.deepEqual(marks.slice(-2),['armed','rest']);await act(async()=>assert.equal(browserClick(1),true));
 await act(async()=>assert.equal(browserClick(0),false));
 const {slingPull}=h.load(root+'/components/react-bits/use-sling-pull.ts');assert.ok(slingPull(5000)<=22);
 h.media.matches=true;await pull(60,80);assert.equal(clicks,1);
});
test('the send arrow turns the short way, and an interrupted pull lets go without sending',async t=>{
 const h=await harness(t);h.media.matches=false;await act(async()=>h.button().props.onClick());
 await act(async()=>h.panel().findByProps({name:'message'}).props.onChange({target:{value:'Hi'}}));
 const send=()=>h.panel().findByProps({'aria-label':'Send message'}).props;let clicks=0,closed=false,mark='';
 const style={translate:'',setProperty(name,value){this[name]=value;},removeProperty(name){delete this[name];}};
 const element={style,parentElement:{setAttribute:(_,value)=>{mark=value;},removeAttribute:()=>{mark='';}},closest:()=>closed?{}:null,setPointerCapture(){},click(){clicks++;}};
 const at=(x,y,extra)=>({currentTarget:element,pointerId:1,isPrimary:true,button:0,buttons:1,ctrlKey:false,clientX:x,clientY:y,...extra});
 const pull=(x,y)=>{send().onPointerDown(at(0,0));send().onPointerMove(at(x,y));assert.equal(mark,'armed');},rested=why=>assert.deepEqual([mark,style.translate,style['--sling-turn']],['','',undefined],why);
 for(const [x,y,turn] of [[0,80,0],[-80,0,90],[80,0,-90],[80,80,-45],[-80,-80,135],[80,-80,-135],[0,-80,180]]){pull(x,y);assert.equal(style['--sling-turn'],turn+'deg');send().onPointerCancel();rested('cancelled');}
 pull(60,80);send().onPointerMove(at(70,90,{buttons:0}));rested('the browser took the pointer');send().onPointerUp(at(70,90,{buttons:0}));
 pull(60,80);send().onLostPointerCapture();rested('the pointer was lost');send().onPointerUp(at(60,80,{buttons:0}));
 pull(60,80);closed=true;send().onPointerUp(at(60,80,{buttons:0}));rested('the chat closed');closed=false;
 send().onPointerDown(at(0,0,{ctrlKey:true}));send().onPointerMove(at(60,80));rested('Ctrl-click opens a menu on a Mac');
 assert.equal(clicks,0);pull(60,80);send().onPointerUp(at(60,80,{buttons:0}));assert.equal(clicks,1);
});
