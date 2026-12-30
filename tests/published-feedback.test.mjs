import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import React from 'react';import TestRenderer,{act} from 'react-test-renderer';import ts from 'typescript';import {setTimeout as delay} from 'node:timers/promises';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
async function harness(t,compact=true,studio=false,{unavailable=false,stored={}}={}){
 const old=new Map(),browser=new EventTarget(),page=Object.assign(new EventTarget(),{visibilityState:'visible'}),network={onLine:true},intervals=new Map();let next=0;
 const set=(key,value)=>{old.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});};
 set('IS_REACT_ACT_ENVIRONMENT',true);set('window',browser);set('document',page);set('navigator',network);set('setInterval',(fn,ms)=>{const id=++next;intervals.set(id,{fn,ms});return id;});set('clearInterval',id=>intervals.delete(id));
 const realNow=Date.now;let later=0;t.mock.method(Date,'now',()=>realNow()+later);const wait=minutes=>{later+=minutes*60000;};
 set('localStorage',{getItem:key=>stored[key]??null,setItem:(key,value)=>{stored[key]=value;}});
 const state={rows:[],reads:[],subscriptions:[],removed:[],error:false,language:'en'};
 const db={from(table){let fields,limit;const q={select:value=>{fields=value;return q;},order:()=>q,limit:value=>{limit=value;return q;},abortSignal:()=>q,then:(resolve,reject)=>{state.reads.push({table,fields,limit});return Promise.resolve(state.error?{data:null,error:Error('Disconnected')}:{data:state.rows.slice(0,limit),error:null}).then(resolve,reject);}};return q;},channel(name){const entry={name,callback:null,filter:null,active:true};state.subscriptions.push(entry);const c={on(_type,filter,callback){entry.filter=filter;entry.callback=callback;return c;},subscribe(){return c;}};entry.channel=c;return c;},removeChannel(channel){state.removed.push(channel);state.subscriptions.find(entry=>entry.channel===channel).active=false;return Promise.resolve('ok');}};
 const site={publicClient:db,content:{properties:[]},get language(){return state.language;},t:(en,vi)=>state.language==='vi'?vi:en,accountTask:()=>{throw Error('Public reviews must not acquire an auth session');}};
 const modules=new Map();function load(file){if(modules.has(file))return modules.get(file).exports;const m={exports:{}};modules.set(file,m);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;const dep=id=>{if(id==='./select-field')return {SelectField:'select'};if(id==='@/lib/server'||id==='./server')return {publicSupabase:()=>publicDb,cachedPublicRead:(...request)=>state.cache?state.cache(...request):request[1]()};if(id==='next/navigation')return {usePathname:()=>'/'+state.language+'/feedback'};if(id==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};if(id==='./site-context')return {useSite:()=>site};if(id.startsWith('.')||id.startsWith('@/')){const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);return load([base,base+'.ts',base+'.tsx'].find(p=>fs.existsSync(p)&&fs.statSync(p).isFile()));}return require(id);};vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(m.exports,dep,m);return m.exports;}
 state.housing={count:0,totalStars:0};
 state.publicReads=[];state.connectReads=[];
 const publicDb=require('@supabase/supabase-js').createClient('https://example.test','fixture',{
  auth:{persistSession:false,autoRefreshToken:false,storageKey:'ratings-test-'+t.name},
  global:{fetch:async input=>{
   const url=new URL(input);
   const offset=Number(url.searchParams.get('offset')||0);
   const limit=Math.min(Number(url.searchParams.get('limit')),state.pageSize||1000);
   state.publicReads.push(url);
   if(state.ratingsOutage)return Response.json({message:'unavailable'},{status:400});
   const source=url.searchParams.get('source');
   if(source&&state.beforeUpdate)return Response.json({code:'42703',message:'column feedback_public.source does not exist'},{status:400});
   const rows=source?state.rows.filter(row=>'eq.'+(row.source??'home')===source):state.rows;
   const ratings=rows.slice(offset,offset+limit).map(({rating})=>({rating}));
   const range=ratings.length?`${offset}-${offset+ratings.length-1}`:'*';
   return Response.json(ratings,{headers:{'Content-Range':range+'/'+rows.length}});
  }},
 });
 const {GET}=load(root+'/app/api/feedback/ratings/route.ts');
 state.readRatings=()=>GET(new Request('https://example.test/api/feedback/ratings'));
 set('fetch',async (url,options)=>{
  if(url==='/api/feedback/ratings')return state.readRatings();
  if(url!=='https://connect.garyhome.vn/api/ratings/home')throw new Error('Unexpected network call');
  state.connectReads.push(options);
  return state.housing===null?new Response(null,{status:503}):Response.json(state.housing);
 });
 const {PublishedFeedback}=load(root+'/components/published-feedback.tsx');
 let view=React.createElement(PublishedFeedback,{compact,unavailable});
 if(studio){
  Object.assign(site,{user:{id:'fixture'},staffRole:'editor',notice(){},editorTask:studio.editorTask??(async()=>({feedback:[],published:[]}))});
  view=React.createElement(load(root+'/components/submission-manager.tsx').SubmissionManager,{kind:'feedback'});
 }
 let renderer;await act(async()=>{renderer=TestRenderer.create(view);await delay(150);});const settle=async action=>act(async()=>{action?.();await delay(160);});const emit=()=>{for(const sub of state.subscriptions.filter(s=>s.active))sub.callback();};
 t.after(async()=>{await act(async()=>renderer.unmount());for(const[key,descriptor]of old){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});return {state,site,renderer,browser,page,network,intervals,settle,emit,wait,load,set};
}
const review={id:'review-1',name:'Approved Customer',rating:5,message:'An approved review published with permission.',property_id:null,staff_reply:'Thank you.',published_at:'2026-10-26T06:00:00Z'};
test('published reviews appear on live approval, disappear on withdrawal and never read private submissions',async t=>{
 const h=await harness(t);await h.settle();assert.equal(h.renderer.root.findAllByProps({className:'feedback-review'}).length,0);h.state.rows=[review];await h.settle(h.emit);assert.match(JSON.stringify(h.renderer.toJSON()),/An approved review published/);assert.equal(h.state.subscriptions[0].filter.table,'feedback_public');assert.ok(h.state.reads.every(read=>read.table==='feedback_public'&&!/email|user_id|consent/.test(read.fields)));const count=h.state.reads.length;
 const card=h.renderer.root.findByProps({className:'feedback-review'});
 assert.equal(card.findByType('header').findByType('strong').children.join(''),review.name);
 assert.equal(card.findByType('time').props.dateTime,review.published_at);
 assert.equal(card.findByProps({role:'img'}).props['aria-label'],'5 out of 5 stars');
 const reply=card.findByProps({className:'feedback-staff-reply'});
 assert.equal(reply.findByType('svg').props['aria-hidden'],'true');
 assert.equal(reply.findByType('p').children.join(''),review.staff_reply);
 h.state.language='vi';await act(async()=>h.renderer.update(React.createElement(h.renderer.root.type,h.renderer.root.props)));assert.equal(h.state.reads.length,count);h.state.rows=[];await h.settle(h.emit);assert.equal(h.renderer.root.findAllByProps({className:'feedback-review'}).length,0);
});
test('feedback recovery pauses while hidden or offline and resumes without an auth lock or repeated writes',async t=>{
 const h=await harness(t);await h.settle();const before=h.state.reads.length;const ratingReads=h.state.connectReads.length;h.page.visibilityState='hidden';await h.settle(()=>h.page.dispatchEvent(new Event('visibilitychange')));assert.equal(h.intervals.size,0);assert.ok(h.state.removed.length>0);h.state.rows=[review];await h.settle(h.emit);assert.equal(h.state.reads.length,before);assert.equal(h.state.connectReads.length,ratingReads);
 h.wait(10);h.page.visibilityState='visible';await h.settle(()=>h.page.dispatchEvent(new Event('visibilitychange')));assert.match(JSON.stringify(h.renderer.toJSON()),/Approved Customer/);assert.equal(h.intervals.size,1);h.network.onLine=false;await h.settle(()=>h.browser.dispatchEvent(new Event('offline')));assert.equal(h.intervals.size,0);h.network.onLine=true;await h.settle(()=>h.browser.dispatchEvent(new Event('online')));assert.equal(h.intervals.size,1);
});
test('a failed public refresh retains the approved snapshot and allows explicit retry',async t=>{
 const h=await harness(t);await h.settle();h.state.error=true;await h.settle(h.emit);assert.ok(h.renderer.root.findByProps({role:'status'}));h.state.error=false;h.state.rows=[review];await h.settle(()=>h.renderer.root.findAllByType('button').find(button=>button.children.some(child=>child==='Refresh reviews')).props.onClick());assert.match(JSON.stringify(h.renderer.toJSON()),/Approved Customer/);
});

test('review links use the feedback index and omit unpublished listings',async t=>{
 const h=await harness(t,false);
 const property={id:'home',slug:'sample-home',listing_code:'GH-000001',status:'published',listing_type:'rent',availability:'available'};
 h.site.content.feedbackProperties=[property,{...property,id:'draft',status:'draft'}];
 for(const language of ['en','vi']){
  h.state.language=language;
  h.state.rows=[{...review,id:'review-'+language,property_id:'home'},{...review,id:'hidden-'+language,property_id:'draft'}];
  await h.settle(h.emit);
  const links=h.renderer.root.findAllByType('a');
  assert.equal(links.length,1);assert.equal(links[0].props.href,'/'+language+'/homes/sample-home');
  assert.equal(links[0].children.join(''),property.listing_code);
 }
});

const summaryText=h=>h.renderer.root.findByProps({className:'feedback-ratings'}).findAll(node=>typeof node.type==='string')
 .map(node=>node.children.filter(child=>typeof child==='string').join('')).filter(Boolean).join(' ');
test('the rating summary weights every published review and Housing star beyond both card limits',async t=>{
 const h=await harness(t);
 await h.settle();
 assert.match(summaryText(h),/0 ratings/);
 assert.equal(h.state.connectReads.length,1);
 assert.doesNotMatch(summaryText(h),/\/ 5/);
 h.state.rows=Array.from({length:52},(_,i)=>({...review,id:String(i),rating:i<50?5:1}));
 h.state.housing={count:8,totalStars:18,private:'must not pass through'};
 h.state.pageSize=20;
 await h.settle(h.emit);
 await h.settle();
 assert.equal(h.renderer.root.findAllByProps({className:'feedback-review'}).length,6);
 assert.match(summaryText(h),/4\.5 \/ 5/);
 assert.match(summaryText(h),/60 ratings/);
 assert.match(summaryText(h),/Connect housing ratings \(8\)/);
 assert.deepEqual(await (await h.state.readRatings()).json(),{
   published:{count:52,totalStars:252},housing:{count:8,totalStars:18}
 });
 assert.ok(h.state.publicReads.every(url=>url.pathname==='/rest/v1/feedback_public'&&url.searchParams.get('select')==='rating'));
 assert.ok(h.state.connectReads.every(options=>options.credentials==='omit'&&!options.headers));
 h.state.language='vi';
 await h.settle(h.emit);await h.settle();
 assert.match(summaryText(h),/4,5 \/ 5/);
 assert.match(summaryText(h),/60 lượt đánh giá/);
});

test('Connect-only ratings show without reviews, and outages never appear as zero-star feedback',async t=>{
 const h=await harness(t,false);
 h.state.housing={count:1,totalStars:4};
 await h.settle(h.emit);await h.settle();
 assert.match(summaryText(h),/4\.0 \/ 5/);
 assert.match(summaryText(h),/1 rating\b/);
 assert.equal(h.renderer.root.findAllByProps({className:'feedback-review'}).length,0);
 h.state.rows=[review];
 h.state.housing=null;
 await h.settle(h.emit);await h.settle();
 assert.match(summaryText(h),/5\.0 \/ 5/);
 assert.match(summaryText(h),/Only published Gary Home reviews/);
 h.state.housing={count:1,totalStars:12};
 assert.equal((await (await h.state.readRatings()).json()).housing,null);
 h.state.housing={count:2,totalStars:5};
 await h.settle(()=>h.renderer.root.findByProps({className:'feedback-ratings'}).findByType('button').props.onClick());
 assert.match(summaryText(h),/3\.33 \/ 5/);
 assert.match(summaryText(h),/3 ratings/);
 assert.doesNotMatch(summaryText(h),/unavailable/);
});

test('the full page keeps a last known total on error and refreshes after withdrawal',async t=>{
 const h=await harness(t,false);
 h.state.rows=Array.from({length:51},(_,i)=>({...review,id:String(i),rating:i===50?1:4}));
 await h.settle(h.emit);await h.settle();
 assert.equal(h.renderer.root.findAllByProps({className:'feedback-review'}).length,50);
 assert.match(summaryText(h),/51 ratings/);
 assert.match(summaryText(h),/3\.94 \/ 5/);
 h.state.ratingsOutage=true;
 await h.settle(h.emit);await h.settle();
 assert.match(summaryText(h),/51 ratings/);
 assert.match(summaryText(h),/could not be refreshed/);
 assert.equal((await h.state.readRatings()).status,503);
 h.state.ratingsOutage=false;h.state.rows=[];
 await h.settle(h.emit);await h.settle();
 assert.match(summaryText(h),/0 ratings/);
 assert.doesNotMatch(summaryText(h),/could not be refreshed|\/ 5/);
});

test('Studio refresh updates the public summary without creating moderation records',async t=>{
 const h=await harness(t,false,true);
 await h.settle();
 h.state.housing={count:4,totalStars:19};
 await h.settle(()=>h.renderer.root.findByProps({className:'panel-heading'}).findByType('button').props.onClick());
 assert.match(summaryText(h),/4\.75 \/ 5/);
 assert.match(summaryText(h),/4 ratings/);
 assert.equal(h.renderer.root.findByProps({className:'submission-records'}).findAllByType('button').length,0);
});

test('visitors share one copy, so opening the section reads nothing from Supabase',async t=>{
 const h=await harness(t),reads=()=>h.state.reads.length;
 const show=async(state,minutes=0)=>{h.page.visibilityState=state;h.wait(minutes);await h.settle(()=>h.page.dispatchEvent(new Event('visibilitychange')));};
 await h.settle();assert.equal(reads(),0);assert.deepEqual([...h.intervals.values()].map(({ms})=>ms),[600000]);
 assert.ok(h.state.subscriptions[0].active,'live changes are still followed');
 await show('hidden');await show('visible',1);await h.settle(()=>h.browser.dispatchEvent(new Event('focus')));assert.equal(reads(),0,'nor does a short absence');
 await show('hidden');await show('visible',10);assert.equal(reads(),1,'an old copy is read again');
 await h.settle(h.emit);assert.equal(reads(),2,'and so is a change');
 await h.settle([...h.intervals.values()][0].fn);assert.equal(reads(),3);
});
test('the section reads at once when the page had no reviews to show, or when they changed in this browser',async t=>{
 const opened=async(t,options)=>{const h=await harness(t,true,false,options);await h.settle();return h.state.reads.length;};
 await t.test('unavailable',async t=>{assert.equal(await opened(t,{unavailable:true}),1);});
 for(const [minutes,reads] of [[5,1],[90,0]])await t.test(minutes+' minutes ago',async t=>{
  const stored={'gary-public-feedback-version':String(Date.now()-minutes*60000)};
  assert.equal(await opened(t,{stored}),reads);
 });
});
test('the shared copy lasts ten minutes, and an older one is replaced before it is shown',async t=>{
 const h=await harness(t),{loadPublicFeedback}=h.load(root+'/lib/published-feedback-server.ts');let minutes=5,asked;
 h.state.rows=[review];h.state.publicReads.length=0;
 // Like Next: an expired copy is still returned, and read again in the background.
 h.state.cache=async(key,read,seconds)=>{asked=[key,seconds];if(minutes*60>seconds)read().catch(()=>{});return {readAt:Date.now()-minutes*60000,reviews:[{rating:1}]};};
 assert.deepEqual(await loadPublicFeedback(6),{reviews:[{rating:1}],unavailable:false});
 assert.deepEqual(asked,[['feedback-copy','6'],600]);assert.equal(h.state.publicReads.length,0);
 minutes=180;assert.deepEqual(await loadPublicFeedback(6),{reviews:[{rating:5}],unavailable:false});assert.equal(h.state.publicReads.length,1,'one read serves the cache and the visitor');
 h.state.ratingsOutage=true;assert.deepEqual(await loadPublicFeedback(6),{reviews:[],unavailable:true});
});

test('a published Connect review shows its name or a stand-in, and its stars count once',async t=>{
 const h=await harness(t),names=()=>h.renderer.root.findAllByProps({className:'feedback-review'}).map(card=>card.findByType('header').findByType('strong').children.join(''));
 h.state.housing={count:3,totalStars:12};
 h.state.rows=[review,{...review,id:'c1',source:'connect',name:'Taylor',rating:4},{...review,id:'c2',source:'connect',name:'',rating:4}];
 await h.settle(h.emit);await h.settle();
 assert.deepEqual(names(),['Approved Customer','Taylor','Gary customer']);
 assert.match(summaryText(h),/4\.25 \/ 5/);assert.match(summaryText(h),/4 ratings/);
 h.state.language='vi';await h.settle(h.emit);assert.equal(names()[2],'Khách hàng của Gary');
 // The website can go live before the database update.
 h.state.beforeUpdate=true;h.state.rows=[review];
 assert.deepEqual(await (await h.state.readRatings()).json(),{published:{count:1,totalStars:5},housing:{count:3,totalStars:12}});
});

test('staff decide about Connect reviews, while Gary Home reviews still need permission',async t=>{
 const row={kind:'review',rating:4,property_id:null,publish_consent:false,status:'pending',created_at:'2026-12-30T03:00:00Z'},saved=[];
 const rows=[{...row,id:'named',source:'connect',representative:'Jamie Example',name:'Taylor',email:'taylor@example.invalid',message:'Very kind.'},
  {...row,id:'unnamed',source:'connect',representative:'',name:'',email:'',message:'Ok!'},
  // As a database without the update returns it.
  {...row,id:'home',name:'Home Customer',email:'home@example.invalid',message:'A private review.'}];
 const db={from:table=>{const q={select:()=>q,order:()=>q,limit:()=>q,abortSignal:async()=>({data:table==='feedback_submissions'?rows:[],error:null})};return q;},
  rpc:(name,values)=>({abortSignal:async()=>{saved.push([name,values]);return {error:null};}})};
 const h=await harness(t,false,{editorTask:task=>task(db,new AbortController().signal)});
 const words=node=>typeof node==='string'?node:(node.children??[]).map(words).join(''),list=()=>h.renderer.root.findByProps({className:'submission-records'}).findAllByType('button');
 assert.deepEqual(list().map(button=>words(button).replace(/ · \d\d\/.*/,'')),['TaylorFrom Connect · Jamie Example','Gary customerFrom Connect','Home CustomerGeneral experience']);
 const form=()=>h.renderer.root.findByType('form'),open=async index=>{await h.settle(()=>list()[index].props.onClick());return {text:words(form()),approve:!form().findByProps({value:'approved'}).props.disabled};};
 const named=await open(0);assert.ok(named.approve);assert.match(named.text,/taylor@example\.invalid.*From Connect.*Helped by: Jamie Example\nConnect does not ask customers/s);
 const unnamed=await open(1);assert.ok(unnamed.approve);assert.match(unnamed.text,/^Gary customerNo email address was left\./);assert.doesNotMatch(unnamed.text,/Helped by|undefined/);
 const home=await open(2);assert.ok(!home.approve);assert.match(home.text,/permission not given/);assert.doesNotMatch(home.text,/Connect/);
 await open(0);h.set('FormData',class{constructor(values){this.get=name=>values[name]??null;}});
 await h.settle(()=>form().props.onSubmit({preventDefault(){},currentTarget:{decision:'approved',reply:'Thank you!'}}));
 assert.deepEqual(saved,[['moderate_feedback',{submission_id:'named',decision:'approved',reply:'Thank you!'}]]);
});
