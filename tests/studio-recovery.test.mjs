import { staffPasswordReminderRemaining } from '../lib/password-actions.ts';
import { STUDIO_PROPERTY_FIELDS } from '../lib/studio-catalogue.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import ts from 'typescript';

const base=path.resolve(import.meta.dirname,'..');
const require=createRequire(path.join(base,'package.json'));
const fixture={...JSON.parse(fs.readFileSync(path.join(base,'data/site-content.json'),'utf8')),properties:JSON.parse(fs.readFileSync(path.join(base,'data/properties.json'),'utf8')),editorial:JSON.parse(fs.readFileSync(path.join(base,'data/editorial.json'),'utf8')),authors:[],activities:[]};
const user=id=>({id,email:`${id}@example.invalid`,aud:'authenticated',app_metadata:{},user_metadata:{},created_at:new Date().toISOString()});
const jpegFile=(name='3-bedroom-apartment-tay-ho-1-2-3.JPG',type='')=>new File([new Uint8Array([255,216,255,224,0,16,74,70,73,70,0,1])],name,{type});
const authSession=id=>({user:user(id),access_token:'test-token',refresh_token:'test-refresh',expires_in:3600,token_type:'bearer'});
const currencyTestRate={usdToVnd:25000,updatedAt:new Date(Date.now()-3600000).toISOString(),nextUpdateAt:new Date(Date.now()+86400000).toISOString()};
const deferred=()=>{let resolve;const promise=new Promise(yes=>{resolve=yes;});return {promise,resolve};};

// Load the real TSX components into React's test renderer. Substitute only the
// browser platform and network boundary; no production state logic is mocked.
async function harness(t, options={}){
 const descriptors=new Map();
 const setGlobal=(key,value)=>{descriptors.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});};
 const browser=new EventTarget(),page=Object.assign(new EventTarget(),{visibilityState:'visible',documentElement:{lang:'en',setAttribute(name,value){this[name]=value;},removeAttribute(name){delete this[name];}},body:{style:{overflow:''}},querySelector:()=>null});
 const toastHost={};
 if(options.trackNotifications)page.querySelector=selector=>selector==='[data-action-toast-host]'?toastHost:null;
 const network={onLine:!options.offline,userAgent:'Node.js',platform:'',maxTouchPoints:0},stored=new Map(Object.entries(options.storage||{}));
 browser.location=new URL(options.url??'https://gary.example/account');
 browser.history={state:null,replaceState(_state,_title,url){browser.location=new URL(url,browser.location);}};
 // Headless controls inspect DOM constructors even when test-renderer refs are null.
 class TestElement {} class TestHTMLElement extends TestElement {}
 const requestFrame=callback=>setTimeout(()=>callback(performance.now()),16);
 Object.assign(browser,{Element:TestElement,HTMLElement:TestHTMLElement,innerWidth:options.width??1440,requestAnimationFrame:requestFrame,cancelAnimationFrame:clearTimeout,setTimeout,clearTimeout,
  confirm:()=>true,
  matchMedia:media=>{
   const max=/^\(max-width: (\d+)px\)$/.exec(media),query=new EventTarget();
   return Object.defineProperties(query,{media:{value:media},matches:{get:()=>!!max&&browser.innerWidth<=Number(max[1])}});
  }});
 setGlobal('Element',TestElement);setGlobal('HTMLElement',TestHTMLElement);
 setGlobal('requestAnimationFrame',requestFrame);setGlobal('cancelAnimationFrame',clearTimeout);
 setGlobal('IS_REACT_ACT_ENVIRONMENT',true);setGlobal('window',browser);setGlobal('document',page);setGlobal('navigator',network);
 setGlobal('localStorage',{getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)});
 const sessionStored=new Map();browser.sessionStorage={getItem:k=>sessionStored.get(k)??null,setItem:(k,v)=>sessionStored.set(k,v),removeItem:k=>sessionStored.delete(k)};
 setGlobal('FormData',class{
  constructor(form){this.form=form;}
  get(key){return this.form.fields?.[key]??null;}
  forEach(callback){for(const [key,value] of Object.entries(this.form.fields))callback(value,key,this);}
 });
 setGlobal('fetch',async(input,init)=>{
  if(String(input)==='/api/admin/r2-media'){
   const payload=JSON.parse(init.body);
   if(payload.action==='overview'||payload.action==='page'||payload.action==='scan'){
    (backend.r2ManagementCalls??=[]).push(payload);
    if(payload.action==='overview')return Response.json({buckets:[],scans:[],recoveryCount:0,missingRegistered:0,schedule:null});
    if(payload.action==='scan')return Response.json({observed:0,failures:[]});
    return Response.json({total:0,items:[]});
   }
   if(payload.action==='preview')return Response.json({urls:Object.fromEntries(payload.urls.map(url=>[url,'https://private.example.invalid/signed-preview?source='+encodeURIComponent(url)]))});
   if(payload.action==='rename'){
    const src=new URL(payload.source),key=`properties/listings/${payload.listingId}/30000000-0000-4000-8000-000000000009/${payload.filename}`;
    return Response.json({photo:{provider:'r2',bucket:'garyhome-r2-staging',path:key,url:src.origin+'/'+key,filename:'original.jpg',bytes:100,mime:'image/jpeg'}});
   }
   if(payload.action==='publish'){
    (backend.r2PublishCalls??=[]).push({listingId:payload.listingId,urls:payload.urls,savedWrites:backend.calls.filter(call=>call.table==='properties'&&['update','insert'].includes(call.method)).length});
    return backend.r2PublishFails?Response.json({error:'r2_media_unavailable'},{status:503}):Response.json({prepared:payload.urls.length});
   }
  }
  if(String(input)==='/api/admin/r2-listing-photos'&&init?.method==='DELETE'){
   const {listingId}=JSON.parse(init.body);
   (backend.r2CleanupCalls??=[]).push({listingId,images:structuredClone(backend.rows.properties.find(row=>row.id===listingId)?.images),
    removed:[...(backend.galleryCheckpoints?.values()??[])].flatMap(checkpoint=>checkpoint.removed??[]).map(row=>row.src)});
   return options.r2CleanupFails?Response.json({error:'r2_cleanup_unavailable'},{status:503}):Response.json({removed:1,pending:0});
  }
  if(String(input)==='/api/admin/property-deletions'){
   const body=JSON.parse(init.body);backend.listingDeleteCalls??=[];backend.listingDeleteCalls.push(body);
   if(body.action==='queue')return Response.json({jobs:backend.cleanupJob?.pending?[backend.cleanupJob]:[]});
   if(body.action==='retry'){
    backend.cleanupJob={...backend.cleanupJob,pending:0,removed:1};return Response.json(backend.cleanupJob);
   }
   backend.rows.properties=(backend.rows.properties??fixture.properties).filter(p=>p.id!==body.propertyId);
   backend.cleanupJob={propertyId:body.propertyId,listingCode:'FIXTURE',pending:1,removed:0,retained:0,review:0};
   return Response.json(backend.cleanupJob);
  }
  if(String(input).startsWith('/api/admin/team')){
   if(String(input).startsWith('/api/admin/team/invitations')){
    const data=init?.body?JSON.parse(init.body):null;
    (backend.invitationCalls??=[]).push(data??{action:'list'});
    if(options.teamBackend)return teamRequest(new Request(new URL(input,browser.location),init));
    if(!data)return Response.json({invitations:backend.invitationRows??[],next:null});
    if(data.action==='inspect')return Response.json({state:backend.invitationAccountState??'new'});
    if(backend.invitationOutcome)return Response.json(backend.invitationOutcome);
    const row={id:'joined-invite',status:'sent',email:data.email,full_name:data.full_name,role:data.role,expires_at:'2090-01-01T00:00:00Z',last_sent_at:'2026-11-01T00:00:00Z'};
    backend.invitationRows=[row];
    return Response.json({state:'sent',invitation:row});
   }
   const method=String(input).endsWith('/reset-password')?'RESET':String(input).endsWith('/set-password')?'PASSWORD':init?.method??'GET';backend.teamCalls.push({method,input:init?.body?JSON.parse(init.body):null});
   if(options.teamBackend)return teamRequest(new Request(new URL(input,browser.location),init));
   if(method==='RESET')return Response.json({ok:true});
   if(method==='PASSWORD')return backend.teamPasswordError?Response.json({error:backend.teamPasswordError},{status:503}):Response.json({ok:true,password_set:true,confirmed:true});
   if(method==='DELETE'){backend.teamRows=backend.teamRows.filter(m=>m.user_id!==JSON.parse(init.body).user_id);return Response.json({ok:true});}
   if(method==='GET'){
    if(backend.teamPending)await backend.teamPending.promise;
    return Response.json({members:backend.teamRows,next:null,domains:['garyhome.com','icue.vn','gmail.com'],directCreationEnabled:true});
   }
   if(method==='POST'){if(backend.teamPostError)return Response.json(backend.teamPostError,{status:409});const data=JSON.parse(init.body);if(data.mode==='create')return Response.json({invited:true},{status:202});const existing=backend.teamRows.some(m=>m.email.toLowerCase()===data.email.trim().toLowerCase());if(!existing)backend.teamRows.push({user_id:'new-staff',display_name:data.full_name,email:data.email,role:data.role,active:true,confirmed:false});if(existing)backend.teamRows=backend.teamRows.map(m=>m.email.toLowerCase()===data.email.toLowerCase()?{...m,confirmed:true}:m);return Response.json(backend.teamResult??{created:data.mode!=='assign',confirmed:true,...(data.replace_password?{password_set:true}:{})});}
   return Response.json({user_id:'changed-staff'});
  }
  if(String(input)==='/api/landlords'){
   const body=JSON.parse(init.body);backend.landlordCalls??=[];backend.landlordCalls.push({body,headers:new Headers(init.headers)});
   if(body.action==='prepare')return Response.json({permit:'test-permit',expires:Date.now()+7200000,url:'https://unit-test.invalid',key:'public-test-key',files:body.files.map((file,i)=>({...file,id:'test-file-'+i,path:'test-submission/'+i+'.png',token:'scoped-token'}))});
   if(backend.landlordFinalError)return Response.json({error:'connection'},{status:503});return Response.json({ok:true,id:'test-submission'},{status:201});
  }
  if(String(input)==='/api/exchange-rate')return Response.json({rate:backend.exchangeRate});
  if(String(input)==='/catalogue/rows.json'){
   backend.siteFileReads=(backend.siteFileReads??0)+1;
   if(options.siteFileFails)return Response.json({error:'unavailable'},{status:503});
   // The site's own copy of the published homes, from before this test changed anything.
   return Response.json(fixture.properties.map(row=>Object.fromEntries(STUDIO_PROPERTY_FIELDS.split(',').map(field=>[field,row[field]??null]))));
  }
  if(String(input)==='/api/enquiries'){backend.enquiryPosts??=[];const headers=new Headers(init.headers);backend.enquiryPosts.push({data:JSON.parse(init.body),headers});const id='90000000-0000-4000-8000-000000000001';return Response.json({ok:true,enquiry_id:id,...(headers.has('authorization')?{}:{guest:{id,token:'0'.repeat(64),reference:'GH-FIXTURE'}})},{status:201});}
  if(String(input)==='/api/enquiries/chat')return Response.json(init?.method==='POST'?{conversations:[]}:{available_count:0,within_hours:true,server_time:new Date().toISOString(),available_until:null});
  if(String(input).endsWith('/auth/v1/user')){backend.passwordCalls.push({headers:new Headers(init.headers),body:JSON.parse(init.body)});return backend.passwordError?Response.json({message:'Auth unavailable'},{status:503}):Response.json({});}
  if(String(input)==='/api/config'&&options.configPending)await options.configPending.promise;
  return Response.json({configured:true,url:'https://unit-test.invalid',publishableKey:'sb_publishable_fake'});
 });
 let session=options.guest?null:authSession(options.teamBackend?.owner.id??(options.customer?'customer':'owner')),callback;
 let pathname=options.path??(options.customer?'/account':'/admin'),sessionReads=0;
 const backend={exchangeRate:Object.hasOwn(options,'exchangeRate')?options.exchangeRate:currencyTestRate,role:options.role??(options.customer||options.guest?null:'owner'),roleError:false,readErrors:new Map(Object.entries(options.readErrors??{})),pending:new Map(),writes:new Map(),writeErrors:new Map(),upload:null,rows:{editorial_articles:structuredClone(fixture.editorial),enquiries:[],customer_profiles:[],customer_records:[],saved_homes:[],portal_guides:JSON.parse(fs.readFileSync(path.join(base,'data/portal-guides.json'),'utf8')).map(row=>({...row,created_at:'2026-10-28T00:00:00Z',updated_at:'2026-10-28T00:00:00Z'})),portal_guide_files:[]},calls:[],publicCalls:[],publicError:options.publicError??false,publicPending:options.publicPending,publicRows:structuredClone(options.publicContent??fixture),sessionRead:options.authPending,authCalls:[],passwordCalls:[],navigation:[],rpcCalls:[],rpcPending:new Map(),teamCalls:[],teamRows:[{user_id:'owner',display_name:'Project Owner',email:'owner@protonmail.com',role:'owner',active:true,confirmed:true}]};
 // Like the database trigger, any change to a listing moves its updated_at forward.
 let listingRows;
 Object.defineProperty(backend.rows,'properties',{enumerable:true,get:()=>listingRows,set(next){
  const before=new Map((listingRows??fixture.properties).map(row=>[row.id,row]));
  listingRows=next.map(row=>{
   const old=before.get(row.id);
   return old&&old.updated_at===row.updated_at&&JSON.stringify(old)!==JSON.stringify(row)?{...row,updated_at:new Date(Date.parse(old.updated_at)+1).toISOString()}:row;
  });
 }});
 if(options.staffProperties)backend.rows.properties=structuredClone(options.staffProperties);
 const publicClient={from(table){
  const filters={},query={};let range;
  query.range=(from,to)=>{range=[from,to];return query;};
  query.eq=(key,value)=>{filters[key]=value;return query;};query.in=(key,value)=>{filters[key]=value;return query;};
  for(const method of ['select','order','abortSignal','single','limit'])query[method]=()=>query;
  query.then=(resolve,reject)=>(async()=>{
   backend.publicCalls.push({table,filters});
   if(backend.publicPending)await backend.publicPending.promise;
   let data=structuredClone(table==='site_settings'?backend.publicRows.settings:table==='listing_authors'?backend.publicRows.authors||[]:table==='site_activities'?backend.publicRows.activities||[]:table==='property_display_orders'?[]:table==='editorial_articles'?backend.publicRows.editorial||[]:backend.publicRows[table==='home_public_properties'?'properties':table]);
   if(table==='home_public_properties')data=data.filter(row=>row.status===filters.status);
   if(range&&Array.isArray(data))data=data.slice(range[0],Math.min(range[1]+1,range[0]+(options.rowCap??Infinity)));
   return backend.publicError?{data:null,error:{code:'',message:'Temporary network failure'},status:0}:{data,error:null,status:200};
  })().then(resolve,reject);
  return query;
 }};
 const client={
  functions:{invoke:async(name,{method,headers,body})=>{
   (backend.functionCalls??=[]).push({name,method,headers,body});
   return backend.photoSave?await backend.photoSave.promise:{data:null,error:new Error('Unexpected function call')};
  }},
  ...(options.trackProfiles||options.trackNotifications?{
   channel(topic){
    const subscriptions=backend.subscriptions??=[],binding={topic,events:[],callbacks:[],removed:false};
    const channel={on(_type,filter,callback){binding.events.push(filter);binding.callbacks.push(callback);return channel;},subscribe(){subscriptions.push(binding);return channel;},binding};
    return channel;
   },
   async removeChannel(channel){channel.binding.removed=true;},
  }:{}),
  auth:{getSession:async()=>{sessionReads++;return backend.sessionRead?await backend.sessionRead.promise:({data:{session},error:null});},onAuthStateChange:handler=>{callback=handler;return {data:{subscription:{unsubscribe:()=>{callback=undefined;}}}};},signOut:async options=>{
    backend.signOutCalls??=[];backend.signOutCalls.push(options);
    if(backend.signOutPending)await backend.signOutPending.promise;
    if(backend.signOutError)return {error:backend.signOutError};
    session=null;if(!backend.withholdSignOutEvent)callback?.('SIGNED_OUT',null);return {error:null};
   },
   signUp:async input=>{backend.authCalls.push({method:'signup',input});return {data:{session:null},error:null};},
   signInWithPassword:async input=>{backend.authCalls.push({method:'password',input});if(backend.signInError)return {data:{session:null},error:backend.signInError};session=authSession('customer');callback?.('SIGNED_IN',session);return {data:{session},error:null};},
   verifyOtp:async input=>{backend.authCalls.push({method:'verify',input});if(backend.verifyError)return {data:{session:null,user:null},error:backend.verifyError};session=authSession(options.verifyUser??'invited-staff');if(options.teamBackend){await options.teamBackend.verifyInvite();session={...authSession(options.teamBackend.invitee.id),access_token:options.teamBackend.invitee.id};}callback?.(input.type==='recovery'?'PASSWORD_RECOVERY':'SIGNED_IN',session);const verified=session;if(backend.verifySwitch){session=authSession('other-account');callback?.('SIGNED_IN',session);}return {data:{session:verified,user:verified.user},error:null};},
   resetPasswordForEmail:async(...input)=>{backend.authCalls.push({method:'reset',input});return {error:null};},
  },
  rpc(name,args){
   if(options.teamBackend&&name==='home_staff_invitation_for_recipient')return options.teamBackend.client(session?.access_token).rpc(name,args);
   const q={abortSignal:()=>q,then(resolve,reject){backend.rpcCalls.push({name,args});if(['get_studio_notifications','mark_studio_notifications_read'].includes(name)&&backend.rpcPending.has(name))return backend.rpcPending.get(name).promise.then(resolve,reject);if(name==='get_staff_profile')return Promise.resolve({data:{user_id:session?.user.id,display_name:'Test staff',avatar_path:backend.profilePaths?.get(session?.user.id)||'',avatar_bucket:backend.profileBuckets?.get(session?.user.id),password_change_reminder:backend.passwordReminder||false},error:null}).then(resolve,reject);if(name==='acknowledge_staff_password_reminder')backend.passwordReminder=false;if(name==='mark_studio_notifications_read')backend.notifications=backend.notifications?.map(n=>({...n,unread:false}));if(name==='mark_studio_notification_read')backend.notifications=(backend.notifications??[]).map(row=>row.id===args.target_notification?{...row,unread:false}:row);if(name==='get_studio_notifications')return Promise.resolve({data:{items:backend.notifications??[],unread_count:backend.notifications?.filter(n=>n.unread).length||0},error:null}).then(resolve,reject);if(name==='staff_photo_directory')return Promise.resolve({data:[],error:null}).then(resolve,reject);if(backend.rpcPending.has(name))return backend.rpcPending.get(name).promise.then(resolve,reject);
    if(name==='home_media_gallery_checkpoints'){
     backend.galleryCheckpoints??=new Map();const checkpoint=args.p_checkpoint;
     let data;
     if(!checkpoint)data=[...backend.galleryCheckpoints.entries()].filter(([key])=>key.startsWith(args.p_actor+':')).map(([,value])=>value);
     else {const key=args.p_actor+':'+checkpoint.key;if(args.p_discard){backend.galleryCheckpoints.delete(key);data='discarded';}else{backend.galleryCheckpoints.set(key,structuredClone(checkpoint));data='saved';}}
     return Promise.resolve({data,error:null}).then(resolve,reject);
    }
    if(name==='delete_property')backend.rows.properties=(backend.rows.properties??fixture.properties).filter(p=>p.id!==args.target_property);if(name==='delete_enquiry')backend.rows.enquiries=backend.rows.enquiries.filter(e=>e.id!==args.target_enquiry);return Promise.resolve({data:name==='mark_enquiry_read'?{read_at:'2026-10-25T01:02:03Z',read_by:session?.user.id}:true,error:null}).then(resolve,reject);}};return q;},
  storage:{from:bucket=>({
   async download(path){
    backend.photoReads??=[];backend.photoReads.push({bucket,path});
    if(backend.photoPending?.has(path))return backend.photoPending.get(path).promise;
    return {data:new Blob(['photo fixture'],{type:'image/webp'}),error:null};
   },
   info:async()=>({data:null,error:null}),upload:()=>backend.upload.promise,getPublicUrl:path=>({data:{publicUrl:'https://uploads.example.invalid/'+path}}),remove:async paths=>{backend.helpRemoved??=[];backend.helpRemoved.push(...paths);return {data:[],error:null};},createSignedUrl:async(path,expires,options)=>{backend.helpSigned??=[];backend.helpSigned.push({bucket,path,expires,options});if(backend.helpSignedPending)await backend.helpSignedPending.promise;return {data:{signedUrl:'https://private.example.invalid/'+path+'?view='+String(!options?.download)},error:null};}})},
  from(table){
   if(options.teamBackend&&['staff_profiles','team_members'].includes(table))return options.teamBackend.client(session?.access_token).from(table);
   let writing=false,payload,single=false,writeMethod,range,columns="*",count=false;const filters={};const query={};
   query.range=(from,to)=>{range=[from,to];return query;};
   const applyRange=result=>{
    if(writing||!range||!Array.isArray(result.data))return result;
    let rows=result.data.slice(range[0],Math.min(range[1]+1,range[0]+(options.rowCap??Infinity)));
    if(table==='properties'&&columns!=='*')rows=rows.map(row=>Object.fromEntries(columns.split(',').map(key=>[key,row[key]])));
    return {...result,data:rows,count:count?result.data.length:null};
   };
   for(const method of ['upsert','update','insert','delete'])query[method]=value=>{writing=true;writeMethod=method;payload=value;return query;};
   query.eq=(key,value)=>{filters[key]=value;return query;};query.in=(key,value)=>{filters[key]=value;return query;};
   for(const method of ['single','maybeSingle'])query[method]=()=>{single=true;return query;};
   query.select=(fields,options)=>{columns=fields??"*";count=options?.count==='exact';return query;};
   for(const method of ['order','abortSignal','is','limit','or'])query[method]=()=>query;
   query.then=(resolve,reject)=>{
    if(writing)backend.calls.push({table,payload,method:writeMethod,filters});
    if(!writing){backend.privateReads??=[];backend.privateReads.push(table);(backend.selects??=[]).push({table,columns,range,filters,count});if(range){backend.privateRanges??=[];backend.privateRanges.push({table,from:range[0],to:range[1]});}}
    if(writing&&table==='staff_profiles'){backend.profilePaths??=new Map();backend.profilePaths.set(payload.user_id,payload.avatar_path);}
    if(writing&&backend.writeErrors.has(table)){
     const failure=backend.writeErrors.get(table),error=Array.isArray(failure)?failure.shift():failure;
     if(error)return Promise.resolve({data:null,error}).then(resolve,reject);
    }
    if(writing&&backend.writes.has(table))return backend.writes.get(table).promise.then(resolve,reject);
    if(writing&&table==='properties'&&['insert','update'].includes(writeMethod)){
     const saved=structuredClone(writeMethod==='insert'?{...payload,listing_code:payload.listing_code||'GH-900001'}:payload);
     const properties=backend.rows.properties??fixture.properties;
     backend.rows.properties=properties.some(row=>row.id===saved.id)?properties.map(row=>row.id===saved.id?saved:row):[...properties,saved];
     return Promise.resolve({data:saved,error:null}).then(resolve,reject);
    }
    if(writing&&table==='portal_guides'){
     if(backend.role!=='owner')return Promise.resolve({data:null,error:{code:'42501'}}).then(resolve,reject);
     const old=backend.rows.portal_guides.find(row=>row.id===filters.id);
     if(writeMethod==='insert'){const row={id:crypto.randomUUID(),title_en:'',title_vi:'',summary_en:'',summary_vi:'',body_en:'',body_vi:'',audience:'staff',minimum_role:null,published:false,sort_order:0,files:[],created_at:new Date().toISOString(),updated_at:new Date().toISOString(),...payload};backend.rows.portal_guides.push(row);return Promise.resolve({data:row,error:null}).then(resolve,reject);}
     if(!old||filters.updated_at&&old.updated_at!==filters.updated_at)return Promise.resolve({data:null,error:{code:'PGRST116'}}).then(resolve,reject);
     if(writeMethod==='delete'){backend.rows.portal_guides=backend.rows.portal_guides.filter(row=>row.id!==old.id);return Promise.resolve({data:{id:old.id},error:null}).then(resolve,reject);}
     Object.assign(old,payload,{updated_at:new Date().toISOString()});return Promise.resolve({data:structuredClone(old),error:null}).then(resolve,reject);
    }
    if(writing&&table==='portal_guide_files'){
     if(backend.role!=='owner')return Promise.resolve({data:null,error:{code:'42501'}}).then(resolve,reject);
     const guide=backend.rows.portal_guides.find(row=>row.id===(payload?.guide_id||backend.rows.portal_guide_files.find(file=>file.id===filters.id)?.guide_id));
     if(writeMethod==='insert'){const file={...payload,created_at:new Date().toISOString()};backend.rows.portal_guide_files.push(file);guide.files.push(file);}
     if(writeMethod==='delete'){guide.files=guide.files.filter(file=>file.id!==filters.id);backend.rows.portal_guide_files=backend.rows.portal_guide_files.filter(file=>file.id!==filters.id);}
     guide.updated_at=new Date().toISOString();return Promise.resolve({data:{id:payload?.id||filters.id},error:null}).then(resolve,reject);
    }
    if(writing&&table==='saved_homes'){
     const items=Array.isArray(payload)?payload:payload?[payload]:[];if(writeMethod==='upsert'||writeMethod==='insert')for(const item of items)if(!backend.rows.saved_homes.some(row=>row.user_id===item.user_id&&row.property_id===item.property_id))backend.rows.saved_homes.push(item);
     if(writeMethod==='delete')backend.rows.saved_homes=backend.rows.saved_homes.filter(row=>row.user_id!==filters.user_id||row.property_id!==filters.property_id);
    }
    if(backend.pending.has(table))return backend.pending.get(table).promise.then(applyRange).then(resolve,reject);
    if(!writing&&backend.readErrors.has(table))return Promise.resolve({data:null,error:backend.readErrors.get(table)}).then(resolve,reject);
    let rows=structuredClone(backend.rows[table]??fixture[table]??[]);
    if(Array.isArray(rows)&&filters.user_id)rows=rows.filter(row=>row.user_id===filters.user_id);
    if(table==='properties'&&filters.listing_code)rows=rows.filter(row=>row.listing_code===filters.listing_code);
    if(table==='properties'&&filters.slug)rows=rows.filter(row=>row.slug===filters.slug);
    if(table==='properties'&&filters.id)rows=rows.filter(row=>[filters.id].flat().includes(row.id));
    if(table==='portal_guides'||table==='portal_guide_files')rows=rows.filter(row=>Object.entries(filters).every(([key,value])=>Array.isArray(value)?value.includes(row[key]):row[key]===value));
    if(single&&Array.isArray(rows))rows=rows[0]??null;
    const value=table==='team_members'?{data:backend.role?{role:backend.role}:null,error:backend.roleError?new Error('Offline'):null}:table==='site_settings'?{data:structuredClone(fixture.settings),error:null}:{data:writing?(table==='properties'&&writeMethod==='insert'?{...payload,listing_code:payload.listing_code||'GH-900001'}:payload):rows,error:null};
    // Instant mocks settle before React renders. Opt-in latency lets intermediate session phases commit, like a real network.
    return (backend.latency&&!writing?delay(backend.latency).then(()=>value):Promise.resolve(value)).then(applyRange).then(resolve,reject);
   };
   return query;
  },
 };
 const modules=new Map();
 function load(file){
  if(options.teamBackend&&file.endsWith('/lib/server.ts'))return options.teamBackend.server;
  if(file.endsWith('/lib/image-optimization.mjs'))return {propertyPhoto:{maxBytes:500_000},imageOptimizationErrorText:()=>'',optimizeImage:async (file,profile,{signal})=>{
   if(backend.optimizePhoto)await backend.optimizePhoto.promise;
   signal?.throwIfAborted();
   return {body:file.slice(0,file.size,'image/jpeg'),contentType:'image/jpeg',extension:'jpg'};
  }};
  if(file.endsWith('/lib/listing-file-upload.ts'))return {LISTING_UPLOAD_IDLE_MS:120000,uploadListingFile:async input=>{
   backend.imageUploads??=[];backend.imageUploads.push({bucket:input.bucket,path:input.path,file:input.file,options:{metadata:{original_filename:input.originalFilename}}});
   backend.lastPhotoProgress=input.onProgress;
   input.onProgress?.({phase:'uploading',bytes:0,total:input.file.size,percent:0,startedAt:Date.now(),lastActivityAt:Date.now(),retrying:false});
   const result=await backend.upload.promise;input.signal?.throwIfAborted();if(result.error)throw result.error;
   return 'https://uploads.example.invalid/'+input.path;
  }};
  if(file.endsWith('/lib/portal-help-upload.ts'))return {uploadHelpFile:async input=>{backend.helpUploads??=[];backend.helpUploads.push(input);input.onProgress(50);if(backend.helpUploadPending)await backend.helpUploadPending.promise;input.signal.throwIfAborted();input.onProgress(100);}};
  if(modules.has(file))return modules.get(file).exports;
  if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'));
  if(file.endsWith('.css'))return {}; // Side-effect stylesheets are handled by the bundler.
  const loaded={exports:{}};modules.set(file,loaded);
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  function dependency(id){
   if(id==='react-dom'&&file.endsWith('/components/studio-notifications.tsx')&&options.trackNotifications)return {createPortal:(child,target)=>{
    assert.equal(target,toastHost);
    return React.createElement('notification-portal',null,child);
   }};
   if(id==='react-dom'&&file.endsWith('/components/home-fern-canvas.tsx'))return {createPortal:(child,target)=>{
    assert.equal(target,page.body);
    return React.createElement('body-portal',null,child);
   }};
   if(options.seasonalSlots&&id==='next/dynamic'&&file.endsWith('/components/home-page.tsx'))return ()=>function SeasonalSlot(props){return React.createElement('seasonal-slot',props);};
   if(options.openFilters&&id==='./ui/popover'&&file.endsWith('/components/listing-column-filters.tsx')){
    const open=({children})=>React.createElement(React.Fragment,null,children);
    return {Popover:open,PopoverTrigger:open,PopoverContent:open};
   }
   if(id==='next/image')return {__esModule:true,default:props=>React.createElement('img',props)};
   if(id==='next/link')return {__esModule:true,default:({href,children,...props})=>React.createElement('a',{...props,href},children)};
   if(id==='next/navigation')return {usePathname:()=>pathname,useSearchParams:()=>browser.location.searchParams,useRouter:()=>({back(){},push(target){backend.navigation.push(target);browser.location=new URL(target,browser.location);},replace(target){backend.navigation.push(target);browser.location=new URL(target,browser.location);}})};
   if(id==='@supabase/supabase-js')return {createClient:(_url,_key,options)=>({storage:{from:bucket=>({upload:async(path,file,uploadOptions)=>{backend.imageUploads??=[];backend.imageUploads.push({bucket,path,file,options:uploadOptions,clientOptions:options});return backend.upload.promise;},getPublicUrl:path=>({data:{publicUrl:'https://uploads.example.invalid/'+path}}),uploadToSignedUrl:async(path,token,file)=>{backend.privateUploads??=[];backend.privateUploads.push({path,token,name:file.name});return {error:backend.privateUploadError===file.name?{statusCode:'503'}:null};}})}})};
   if(id==='@/lib/browser-client'||id==='./browser-client')return {browserClient:()=>{if(options.clearHashOnClient)browser.location.hash='';return client;},publicBrowserClient:()=>publicClient,browserBackendConfig:()=>({url:options.authApiUrl??'https://unit-test.invalid',publishableKey:'sb_publishable_fake',listingPhotoStorage:options.r2Config})};
   if(id.startsWith('.')||id.startsWith('@/')){
    const target=id.startsWith('@/')?path.join(base,id.slice(2)):path.resolve(path.dirname(file),id);
    const resolved=[target,target+'.tsx',target+'.ts',target+'.json'].find(x=>fs.existsSync(x)&&fs.statSync(x).isFile());
    assert.ok(resolved,`Import resolves: ${id}`);return load(resolved);
   }
   return require(id);
  }
  vm.runInThisContext('(function(exports,require,module,__filename,__dirname){'+source+'\n})',{filename:file})(loaded.exports,dependency,loaded,file,path.dirname(file));
  return loaded.exports;
 }
 const teamRequest=request=>load(path.join(base,'app',new URL(request.url).pathname,'route.ts'))[request.method](request);
 const {SiteProvider,useSite}=load(path.join(base,'components/site-context.tsx'));
 if(options.appearance){
  const {HOME_THEME_PREFERENCE_BOOTSTRAP}=load(path.join(base,'lib/public-theme.ts'));
  vm.runInNewContext(HOME_THEME_PREFERENCE_BOOTSTRAP,{window:browser,document:page,localStorage,Event});
 }
 const Page=options.page==='password'||options.page==='invite'||options.page==='callback'?load(path.join(base,'components/password-reset.tsx')).PasswordReset
  :options.page==='property'?load(path.join(base,'components/property-detail.tsx')).PropertyDetail
  :options.page==='loading'?load(path.join(base,'components/page-loading.tsx')).PageLoading
  :options.page==='error'?load(path.join(base,'app/error.tsx')).default
  :options.page==='portals'?load(path.join(base,'components/portal-access.tsx')).PortalAccess
  :options.page==='homes'?load(path.join(base,'components/homes-page.tsx')).HomesPage
  :options.page==='home'?load(path.join(base,'components/home-page.tsx')).HomePage
  :options.page==='seasonal-photo'?load(path.join(base,'components/home-seasonal-effects.tsx')).HomePhotoSnow
  :options.page==='vinhomes'?load(path.join(base,'components/vinhomes-collection.tsx')).VinhomesPage
  :options.page==='header'?load(path.join(base,'components/site-shell.tsx')).Header
  :options.page==='staff'?load(path.join(base,'components/admin-page.tsx')).AdminPage
  :options.page==='contact'?load(path.join(base,'components/content-pages.tsx')).ContactPage
  :options.page==='services'?load(path.join(base,'components/about-sections.tsx')).ServicesPage
  :options.page==='tips'?load(path.join(base,'components/about-sections.tsx')).TipsPage
  :options.page==='landlords'?load(path.join(base,'components/about-sections.tsx')).LandlordsPage
  :options.customer?load(path.join(base,'components/account-page.tsx')).AccountPage:load(path.join(base,'components/admin-page.tsx')).AdminPage;
 let site,renderer;
 function Probe(){site=useSite();return null;}
 t.after(async()=>{
  if(renderer)await act(async()=>{renderer.unmount();});
  for(const [key,descriptor] of descriptors){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
 });
 const render=showPage=>React.createElement(SiteProvider,{initial:{content:structuredClone(fixture),configured:true,error:!!options.initialError,exchangeRate:backend.exchangeRate,portalOrigins:options.portalOrigins}},React.createElement(React.Fragment,null,React.createElement(Probe),options.publicOnly||!showPage?null:React.createElement(Page,{invitation:options.page==='invite'||options.page==='callback',articles:options.editorialPageRows,slug:options.propertyPage?.slug,property:options.propertyPage,neighbourhood:options.propertyArea,retry:options.retry,previewId:options.previewId,night:options.night})));
 await act(async()=>{renderer=TestRenderer.create(render(!options.deferPage),options.createNodeMock?{createNodeMock:options.createNodeMock}:undefined);await delay(10);});
 await act(async()=>{await delay(5);});
 assert.equal(site.editor,!options.authPending&&!options.configPending&&!options.customer&&!options.guest&&!options.offline);
 const emit=async(next)=>{await act(async()=>{session=next;callback?.(next?'TOKEN_REFRESHED':'SIGNED_OUT',next);await delay(5);});};
 const editSettings=async(value)=>{
  await act(async()=>{renderer.root.findByProps({'aria-label':'Site settings'}).props.onClick();});
  await act(async()=>{renderer.root.findAllByType('textarea')[0].props.onChange({target:{value}});});
 };
 const mountPage=async()=>{await act(async()=>{renderer.update(render(true));await delay(5);});};
 const emitEvent=async(event,next)=>{await act(async()=>{session=next;callback?.(event,next);await delay(5);});};
 const navigate=async next=>{await act(async()=>{pathname=next;browser.location=new URL(next,browser.location);renderer.update(render(true));await delay(5);});};
 const setStoredSession=next=>{session=next;};
 return {renderer,backend,network,browser,page,stored,emit,emitEvent,mountPage,editSettings,navigate,setStoredSession,teamRequest,get site(){return site;},get sessionReads(){return sessionReads;}};
}

test('portal chooser identifies both destinations without changing authentication',async t=>{
 const h=await harness(t,{guest:true,page:'portals'});
 assert.deepEqual(h.renderer.root.findAllByType('h2').map(node=>node.children.join('')),['Customer portal','Staff portal']);
 assert.deepEqual(h.renderer.root.findAllByType('a').map(node=>node.props.href),['/account','https://staff.garyhome.vn/admin']);
 assert.match(JSON.stringify(h.renderer.toJSON()),/personal email/);
 assert.match(JSON.stringify(h.renderer.toJSON()),/assigned by a higher-level team member/);
 await act(async()=>{h.site.setLanguage('vi');});
 assert.deepEqual(h.renderer.root.findAllByType('h2').map(node=>node.children.join('')),['Cổng khách hàng','Cổng nhân viên']);
 assert.equal(h.site.user,null);assert.deepEqual(h.backend.authCalls,[]);assert.deepEqual(h.backend.calls,[]);
});

test('fresh server property props synchronize a persistent layout before rendering or translating',async t=>{
 const property={...fixture.properties[0],id:'fresh-property',slug:'freshly-published-rental',title_en:'4-bedroom rental · PETS ALLOWED · LAKE VIEW',title_vi:'Nhà 4 phòng ngủ · Cho phép thú cưng · Hướng hồ',bedrooms:4,price:1777,price_max:2000,updated_at:'2026-10-27T09:00:00Z'};
 const path='/en/homes/'+property.slug;
 const h=await harness(t,{guest:true,page:'property',propertyPage:property,path,url:'https://www.garyhome.vn'+path+'?ref=test#assistance-report'});
 assert.equal(h.renderer.root.findByType('h1').children.join(''),property.title_en);
 assert.equal(h.site.content.properties.find(row=>row.id===property.id).price,1777);
 assert.ok(h.renderer.root.findAllByType('strong').some(node=>node.children.includes('$1,777–$2,000')));
 assert.equal(h.site.content.properties.length,fixture.properties.length+1);
 const form=h.renderer.root.findByProps({className:'enquiry-form customer-submission-form'});
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(h.browser.location.pathname,'/vi/homes/'+property.slug);
 assert.equal(h.browser.location.search+h.browser.location.hash,'?ref=test#assistance-report');
 assert.strictEqual(h.renderer.root.findByProps({className:'enquiry-form customer-submission-form'}),form);
 assert.equal(h.renderer.root.findByType('h1').children.join(''),property.title_vi);
 assert.ok(h.renderer.root.findAllByType('strong').some(node=>node.children.includes('$1.777–$2.000')));
 assert.equal(h.site.content.properties.find(row=>row.id===property.id).price,1777);
});

test('pending property navigation cannot undo a newer CMS save or unpublish',async t=>{
 const property={...fixture.properties[0],price:1888,updated_at:'2026-10-27T09:00:00Z'},options={page:'property',propertyPage:property};
 const h=await harness(t,options);
 await act(async()=>h.site.setContent(previous=>({...previous,properties:previous.properties.map(row=>row.id===property.id?{...row,price:1999,status:'draft',updated_at:'2026-10-27T10:00:00Z'}:row)})));
 options.propertyPage={...property};await h.mountPage();
 assert.equal(h.site.content.properties.find(row=>row.id===property.id).status,'draft');
 assert.equal(h.site.content.properties.find(row=>row.id===property.id).price,1999);
 assert.equal(h.renderer.root.findByType('h1').children.join(''),'This rental is no longer listed.');
});

test('stale editorial page props cannot republish an article withdrawn in Studio',async t=>{
 const article={...fixture.editorial[0],updated_at:'2026-10-27T09:00:00Z'},options={page:'tips',editorialPageRows:[article]};
 const h=await harness(t,options);
 await act(async()=>h.site.setContent(previous=>({...previous,editorial:previous.editorial.map(row=>row.id===article.id?{...row,status:'draft',updated_at:'2026-10-27T10:00:00Z'}:row)})));
 options.editorialPageRows=[{...article}];await h.mountPage();
 assert.equal(h.site.content.editorial.find(row=>row.id===article.id).status,'draft');
 assert.equal(h.renderer.root.findAllByType('a').some(a=>a.props.href==='/tips-and-news/'+article.slug),false);
});

test('transient page errors offer a bilingual retry without exposing backend details',async t=>{
 let retries=0;const h=await harness(t,{guest:true,page:'error',retry:()=>{retries++;}});
 assert.equal(h.renderer.root.findByType('h1').children.join(''),'We couldn’t load this page.');
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(h.renderer.root.findByType('h1').children.join(''),'Chưa thể tải trang này.');
 await act(async()=>h.renderer.root.findByType('button').props.onClick());assert.equal(retries,1);
});

test('customer login identifies personal email and links to the separate staff portal in both languages',async t=>{
 const h=await harness(t,{customer:true,guest:true});
 assert.equal(h.renderer.root.findByType('form').props['aria-label'],'Customer account access');
 assert.match(JSON.stringify(h.renderer.toJSON()),/Personal email address/);
 const selected=()=>h.renderer.root.findByProps({className:'portal-switcher'}).findAllByType('a').filter(node=>node.props['aria-current']==='page');
 assert.equal(selected().length,1);assert.equal(selected()[0].props.href,'https://www.garyhome.vn/account');
 assert.equal(h.renderer.root.findByProps({className:'account-team-link portal-other-link'}).props.href,'https://staff.garyhome.vn/admin');
 await act(async()=>{h.site.setLanguage('vi');});
 assert.equal(h.renderer.root.findByType('form').props['aria-label'],'Truy cập tài khoản khách hàng');
 assert.match(JSON.stringify(h.renderer.toJSON()),/Bạn là nhân viên/);
});

test('staff login explains assigned company or Gmail access, retains owner sign-in and offers no registration',async t=>{
 const h=await harness(t,{guest:true,page:'staff'});
 assert.equal(h.renderer.root.findByType('form').props['aria-label'],'Staff account access');
 assert.match(JSON.stringify(h.renderer.toJSON()),/Use your assigned company or Gmail address/);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Staff email \/ owner account/);
 assert.equal(h.renderer.root.findByProps({className:'portal-other-link'}).props.href,'https://www.garyhome.vn/account');
 assert.equal(h.renderer.root.findAllByType('input').some(node=>node.props.name==='full_name'),false);
 const selected=h.renderer.root.findByProps({className:'portal-switcher'}).findAllByType('a').filter(node=>node.props['aria-current']==='page');
 assert.equal(selected.length,1);assert.equal(selected[0].props.href,'https://staff.garyhome.vn/admin');
 await act(async()=>{h.site.setLanguage('vi');});
 assert.equal(h.renderer.root.findByType('form').props['aria-label'],'Truy cập tài khoản nhân viên');
 await act(async()=>{await h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields:{email:'owner@protonmail.com',password:'Existing owner password'}}});await delay(5);});
 assert.equal(h.backend.authCalls[0].method,'password');assert.equal(h.backend.authCalls[0].input.email,'owner@protonmail.com');
 assert.equal(h.site.editor,false);assert.equal(h.backend.calls.length,0);
});

test('a customer opening staff login receives a customer return link without staff access',async t=>{
 const h=await harness(t,{customer:true,page:'staff'});
 assert.equal(h.renderer.root.findAllByType('form').length,0);
 assert.equal(h.renderer.root.findAllByProps({'aria-label':'CMS navigation'}).length,0);
 assert.equal(h.renderer.root.findByProps({className:'staff-account-choice'}).findByType('a').props.href,'https://www.garyhome.vn/account');
 assert.match(JSON.stringify(h.renderer.toJSON()),/Sign out and use a staff account/);
 assert.equal(h.site.editor,false);assert.equal(h.site.staffRole,null);assert.deepEqual(h.backend.calls,[]);
 await act(async()=>{h.site.setLanguage('vi');});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Mở cổng khách hàng/);
});

function headerAccount(h, className='header-account-menu') {
 const root=()=>h.renderer.root.findByProps({className});
 const trigger=()=>root().findByProps({className:'header-account-trigger'});
 const panel=()=>root().findByProps({className:'header-account-panel'});
 const menuText=()=>JSON.stringify(h.renderer.toJSON());
 const links=()=>panel().findAllByType('a').map(a=>a.props.href);
 const action=label=>panel().findAllByType('button').find(button=>button.findAllByProps({className:'header-account-item-label'}).some(node=>node.children.join('')===label));
 const toggle=async()=>{await act(async()=>{trigger().props.onClick();await delay(5);});};
 return {root,trigger,panel,menuText,links,action,toggle};
}

const staffAccount = h => headerAccount(h, 'header-account-menu staff-account-menu');
// Hold gestures have their own coverage; run the action a completed hold runs.
const hold=(root,action)=>root.findByProps({'data-hold-to-confirm':action}).parent.props.onHold({form:{reportValidity:()=>true}});
// The slider's keyboard path: Enter and Space arrive as a click with no pointer detail.
const slideButton=root=>root.findAllByType('button').find(node=>/\bslide-to-send\b/.test(node.props.className));
const elementText=node=>node.findAll(child=>typeof child.type==='string').flatMap(child=>child.children).filter(child=>typeof child==='string').join(' ');

// The profile photo editor binds to DOM nodes, which the test renderer has none of.
// Supply only the elements, image decoder and encoder it uses.
function profilePhotoDom(){
 class Node extends EventTarget{
  constructor(){super();Object.assign(this,{attributes:{},dataset:{},value:'',min:'1',max:'3',style:{setProperty(){},removeProperty(){}}});}
  get valueAsNumber(){return Number(this.value);}
  setAttribute(name,value){this.attributes[name]=value;}getAttribute(name){return this.attributes[name]??null;}removeAttribute(name){delete this.attributes[name];}
  focus(){}
 }
 const nodes=new Map(),view=Object.assign(new EventTarget(),{AbortController,Event,
  URL:{createObjectURL:()=>'blob:profile-photo',revokeObjectURL(){}},
  Image:class{naturalWidth=640;naturalHeight=480;async decode(){}}});
 const get=id=>{
  if(!nodes.has(id))nodes.set(id,Object.assign(new Node(),{ownerDocument:{defaultView:view},parentElement:new Node(),
   getContext:()=>({clearRect(){},drawImage(){}}),toBlob:done=>done(new Blob(['encoded'],{type:'image/webp'}))}));
  return nodes.get(id);
 };
 const root=Object.assign(new Node(),{ownerDocument:{defaultView:view},querySelector:selector=>get(selector.slice(1)),contains:()=>false});
 return {get,createNodeMock:node=>node.props.className==='staff-photo-controls'?root:null,
  async choose(file){const input=get('profile-avatar-file');input.files=[file];input.dispatchEvent(new Event('change'));await delay(5);},
  async save(){get('profile-avatar-save').dispatchEvent(new Event('click'));await delay(5);}};
}

async function openStaffProfile(h) {
 const account=staffAccount(h);
 await account.toggle();
 const profile=account.action('My Staff Profile');
 assert.ok(profile);
 await act(async()=>profile.props.onClick());
}

test('header account shares one guest disclosure on desktop and mobile and closes on Escape',async t=>{
 const h=await harness(t,{guest:true,page:'header',path:'/login',url:'https://www.garyhome.vn/login'}),account=headerAccount(h);
 assert.equal(h.renderer.root.findAllByProps({className:'header-account-menu'}).length,1);
 assert.equal(account.trigger().props['aria-label'],'Sign in');assert.deepEqual(account.links(),[]);
 assert.equal(h.renderer.root.findAllByProps({className:'site-preferences-trigger'}).length,1);
 const mobile=()=>h.renderer.root.findByProps({className:'mobile-menu icon-button'});
 await act(async()=>mobile().props.onClick());
 assert.equal(mobile().props['aria-expanded'],true);
 await account.toggle();
 assert.equal(mobile().props['aria-expanded'],false);
 assert.equal(account.trigger().props['aria-expanded'],true);
 assert.deepEqual(account.links(),['/account','https://staff.garyhome.vn/admin']);
 assert.deepEqual(account.panel().findAllByProps({className:'header-account-item-label'}).map(node=>node.children.join('')),['Customer Login','Staff Login']);
 assert.match(account.menuText(),/Customer Login/);assert.match(account.menuText(),/Staff Login/);
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(account.trigger().props['aria-label'],'Đăng nhập');assert.match(account.menuText(),/Đăng nhập nhân viên/);
 let prevented=false,stopped=false;
 await act(async()=>account.root().props.onKeyDown({key:'Escape',preventDefault(){prevented=true;},stopPropagation(){stopped=true;}}));
 assert.ok(prevented&&stopped);assert.equal(account.panel().props.hidden,true);assert.deepEqual(account.links(),[]);
});

test('header account suppresses sign-in during restoration and verifies customer-only access with an empty profile',async t=>{
 const auth=deferred(),h=await harness(t,{page:'header',customer:true,path:'/vi/homes',url:'https://www.garyhome.vn/vi/homes',authPending:auth});
 const account=headerAccount(h);
 assert.equal(h.site.sessionResolved,false);assert.equal(account.trigger().type,'span');
 assert.equal(account.trigger().props.role,'status');assert.equal(account.root().findAllByType('a').length,0);
 h.backend.sessionRead=null;
 await act(async()=>{auth.resolve({data:{session:authSession('customer')},error:null});await delay(8);});
 assert.equal(h.site.sessionResolved,true);assert.equal(account.trigger().type,'button');
 await account.toggle();
 assert.deepEqual(account.links(),['/account','/account?tab=profile','/saved']);
 assert.equal(account.root().findByType('strong').children.join(''),'customer@example.invalid');
 assert.match(account.menuText(),/Khách hàng/);
 const previousReads=h.sessionReads;
 await h.navigate('/vi/contact');
 assert.equal(h.sessionReads,previousReads);assert.equal(account.panel().props.hidden,true);
 assert.equal(h.renderer.root.findAllByProps({className:'header-account-menu'}).length,1);
});

test('header account shows dual access and removes the staff badge, portrait and link on revocation',async t=>{
 const h=await harness(t,{page:'header',role:'admin',path:'/en/homes',url:'https://www.garyhome.vn/en/homes'}),account=headerAccount(h);
 h.backend.profilePaths=new Map([['owner','owner/private-staff-avatar.png']]);
 await act(async()=>h.site.refreshStaffProfile());
 await account.toggle();
 assert.deepEqual(account.links(),['https://staff.garyhome.vn/admin','/account','/account?tab=profile','/saved']);
 const badges=()=>account.root().findByProps({className:'header-account-badges'}).findAllByType('span').map(badge=>badge.children.join(''));
 assert.deepEqual(badges(),['Staff · Admin','Customer']);
 assert.ok(account.root().findAllByType('img').some(image=>image.props.src.includes('private-staff-avatar.png')));
 assert.equal(h.backend.privateReads.filter(table=>table==='properties').length,0,'opening the menu does not load the Studio');
 h.backend.role=null;
 await act(async()=>h.site.revalidateSession());
 assert.equal(h.site.staffAccessRevoked,true);
 assert.deepEqual(account.links(),['/account','/account?tab=profile','/saved']);
 assert.deepEqual(badges(),['Customer']);assert.equal(account.root().findAllByType('img').length,0);
 assert.match(account.menuText(),/Your staff access was removed/);
});

test('staff account dropdown shows verified portrait, dashboard and profile actions, with conditional customer access',async t=>{
 const sidebarStyles=fs.readFileSync(path.join(base,'app/globals.css'),'utf8');
 assert.match(sidebarStyles,/\.admin-sidebar > nav button\{font-size:0;/);
 assert.doesNotMatch(sidebarStyles,/\.admin-sidebar nav button/);
 const h=await harness(t,{page:'staff',role:'admin',path:'/admin',url:'https://staff.garyhome.vn/admin'});
 const account=staffAccount(h);
 h.backend.profilePaths=new Map([['owner','owner/staff-portrait.png']]);
 await act(async()=>h.site.refreshStaffProfile());
 assert.equal(account.trigger().props['aria-label'],'Staff account');
 assert.ok(account.trigger().findByType('img').props.src.endsWith('/staff-portrait.png'));
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Site settings'}).props.onClick());
 await account.toggle();
 assert.match(account.menuText(),/Staff.*Admin/);
 assert.deepEqual(account.links(),['https://www.garyhome.vn/account']);
 const {action}=account;
 const description=()=>account.panel().findByProps({className:'header-account-signout-description'});
 assert.ok(action('My Staff Profile'));assert.ok(action('Sign Out'));
 assert.equal(description().props.id,action('Sign Out').props['aria-describedby']);
 assert.equal(description().parent,action('Sign Out').parent);
 assert.equal(description().type,'p');assert.equal(description().props.onClick,undefined);
 assert.equal(description().children.join(''),'End your session on this website.');
 await act(async()=>action('Staff Dashboard').props.onClick());
 assert.equal(account.panel().props.hidden,true);
 assert.match(h.renderer.root.findByProps({className:'admin-breadcrumb'}).findByType('strong').children.join(''),/Overview/);
 h.backend.readErrors.set('customer_profiles',{code:'42501'});
 await account.toggle();assert.deepEqual(account.links(),[]);assert.ok(action('My Staff Profile'));
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(account.trigger().props['aria-label'],'Tài khoản nhân viên');
 assert.equal(description().children.join(''),'Kết thúc phiên đăng nhập trên trang web này.');
 assert.ok(action('Hồ sơ nhân viên của tôi'));
 assert.ok(action('Bảng điều khiển nhân viên'));
 h.backend.role=null;
 await act(async()=>h.site.revalidateSession());
 assert.equal(h.renderer.root.findAllByProps({className:'header-account-menu staff-account-menu'}).length,0);
 assert.equal(h.site.editor,false);
});

test('public account trigger and dropdown share the signed-in staff portrait and keep the customer name',async t=>{
 const h=await harness(t,{page:'header',path:'/account',url:'https://www.garyhome.vn/account'});
 const account=headerAccount(h);
 const original='owner/avatar-original.webp',replacement='owner/avatar-replacement.webp';
 h.backend.profilePaths=new Map([['owner',original]]);
 h.backend.profileBuckets=new Map([['owner','gary-home-profile-photos']]);
 h.backend.rows.customer_profiles=[{user_id:'owner',full_name:'Customer Profile'}];
 await act(async()=>h.site.refreshStaffProfile());
 await account.toggle();
 const photos=()=>account.root().findAllByType('img').map(img=>img.props.src);
 const initial=photos();
 assert.equal(initial.length,2);
 assert.ok(initial[0].startsWith('blob:'));
 assert.equal(initial[0],initial[1]);
 assert.equal(account.root().findByType('strong').children.join(''),'Customer Profile');
 assert.ok(account.links().includes('https://staff.garyhome.vn/admin'));
 await h.navigate('/en/homes');
 assert.deepEqual(photos(),[initial[0]]);
 assert.deepEqual(h.backend.photoReads,[{bucket:'gary-home-profile-photos',path:original}]);
 const pending=deferred();
 h.backend.photoPending=new Map([[replacement,pending]]);
 h.backend.profilePaths.set('owner',replacement);
 await act(async()=>{h.browser.dispatchEvent(new Event('gary-staff-profile-changed'));await delay(5);});
 await h.emit(authSession('other-account'));
 await act(async()=>{pending.resolve({data:new Blob(['replacement'],{type:'image/webp'}),error:null});});
 assert.deepEqual(photos(),[]);
 await h.emit(authSession('owner'));
 await account.toggle();
 assert.equal(photos().length,2);
 assert.notEqual(photos()[0],initial[0]);
 h.backend.profilePaths.delete('owner');
 await act(async()=>{h.browser.dispatchEvent(new Event('focus'));await delay(10);});
 assert.deepEqual(photos(),[]);
});

test('staff pages link back to the chosen public locale and honor shared language on page return',async t=>{
 const h=await harness(t,{page:'staff',path:'/admin',url:'https://staff.garyhome.vn/admin'});
 const homeLink=()=>h.renderer.root.findAllByType('a').find(link=>link.props.className?.includes('rental-brand'));
 assert.equal(homeLink().props.href,'https://www.garyhome.vn/en');
 await act(async()=>h.site.setLanguage('vi'));
 assert.match(h.page.cookie,/gary-language=vi;.*Domain=garyhome.vn; Secure/);
 assert.equal(homeLink().props.href,'https://www.garyhome.vn/vi');
 h.stored.set('gary-language','vi');
 h.page.cookie='gary-language=en';
 await act(async()=>h.browser.dispatchEvent(new Event('pageshow')));
 assert.equal(h.site.language,'en');
 assert.equal(homeLink().props.href,'https://www.garyhome.vn/en');
});

test('header account updates after a staff-host sign-in and sign-out in the shared store',async t=>{
 const h=await harness(t,{page:'header',guest:true,path:'/en',url:'https://www.garyhome.vn/en'}),account=headerAccount(h);
 assert.equal(account.trigger().props['aria-label'],'Sign in');
 const storageChanged=key=>act(async()=>{h.browser.dispatchEvent(Object.assign(new Event('storage'),{key}));await delay(5);});
 const before=h.sessionReads;
 await storageChanged('gary-home-theme');assert.equal(h.sessionReads,before);
 h.backend.role='admin';h.setStoredSession(authSession('staff-user'));
 await storageChanged('sb-unit-test-auth-token');
 assert.equal(account.trigger().props['aria-label'],'My account');assert.equal(h.site.staffRole,'admin');
 await account.toggle();assert.equal(account.links()[0],'https://staff.garyhome.vn/admin');
 h.setStoredSession(null);
 await storageChanged('sb-unit-test-auth-token');
 assert.equal(account.trigger().props['aria-label'],'Sign in');assert.equal(h.site.sessionExpired,false);
 assert.deepEqual(account.links(),[]);assert.deepEqual(h.backend.navigation,[]);
});

test('header account distinguishes staff-only and authenticated accounts with no verified portal access',async t=>{
 const denied={code:'42501'},h=await harness(t,{page:'header',role:'editor',path:'/en',url:'https://www.garyhome.vn/en',readErrors:{customer_profiles:denied,saved_homes:denied}});
 const account=headerAccount(h);
 await account.toggle();assert.deepEqual(account.links(),['https://staff.garyhome.vn/admin']);
 h.backend.role=null;
 const visitor=authSession('visitor');
 visitor.user.user_metadata={full_name:'Visitor Name',role:'admin',staff:true};
 await h.emit(visitor);
 await account.toggle();
 assert.deepEqual(account.links(),[]);
 assert.match(account.menuText(),/Visitor Name/);assert.match(account.menuText(),/no Gary Home portal access/);
 assert.ok(account.action('Sign Out'));
 assert.doesNotMatch(account.menuText(),/Staff Dashboard|Customer Login|Staff Login/);
});

test('header account reads a persisted customer name and hides independently denied Saved Homes',async t=>{
 const h=await harness(t,{page:'header',customer:true,path:'/en',url:'https://www.garyhome.vn/en',readErrors:{saved_homes:{code:'42501'}}}),account=headerAccount(h);
 h.backend.rows.customer_profiles=[{user_id:'customer',full_name:'Customer Full Name'}];
 await account.toggle();
 assert.deepEqual(account.links(),['/account','/account?tab=profile']);
 assert.equal(account.root().findByType('strong').children.join(''),'Customer Full Name');
 assert.equal(account.root().findByType('small').children.join(''),'customer@example.invalid');
});

test('header account signs out only after backend confirmation and resets without navigation',async t=>{
 const h=await harness(t,{page:'header',customer:true,path:'/en',url:'https://www.garyhome.vn/en'}),account=headerAccount(h);
 await account.toggle();
 const action=()=>account.panel().findByProps({className:'header-account-signout'});
 h.backend.signOutError={code:'unavailable'};
 await act(async()=>{action().props.onClick();await delay(5);});
 assert.match(account.menuText(),/Couldn’t sign out/);assert.equal(h.site.user.id,'customer');
 const pending=deferred();h.backend.signOutError=null;h.backend.signOutPending=pending;h.backend.withholdSignOutEvent=true;
 await act(async()=>{action().props.onClick();await delay(5);});
 assert.equal(action().props.disabled,true);assert.equal(h.site.user.id,'customer');
 await act(async()=>{pending.resolve();await delay(5);});
 assert.equal(h.site.user,null);assert.equal(account.trigger().props['aria-label'],'Sign in');assert.equal(account.panel().props.hidden,true);
 assert.deepEqual(h.backend.signOutCalls,[{scope:'local'},{scope:'local'}]);
 assert.deepEqual(h.backend.navigation,[]);
});

test('header account offers sign-in again for an expired session',async t=>{
 const h=await harness(t,{page:'header',customer:true,path:'/en',url:'https://www.garyhome.vn/en'}),account=headerAccount(h);
 await account.toggle();
 h.backend.sessionRead={promise:Promise.resolve({data:{session:null},error:{code:'session_expired'}})};
 await act(async()=>h.site.revalidateSession());
 assert.equal(h.site.sessionExpired,true);assert.equal(h.site.user,null);assert.deepEqual(account.links(),[]);
 await account.toggle();
 assert.match(account.menuText(),/Your session expired/);
 assert.deepEqual(account.links(),['/account','https://staff.garyhome.vn/admin']);
});

test('customer profile deep link selects the existing profile tab and its sibling overview route',async t=>{
 const h=await harness(t,{customer:true,url:'https://www.garyhome.vn/account?tab=profile'});
 const section=()=>h.renderer.root.findByProps({className:'account-section-heading'}).findByType('h2').children.join('');
 assert.equal(section(),'My details');
 assert.equal(h.renderer.root.findAllByProps({className:'enquiry-form account-details-form'}).length,1);
 const reads=h.sessionReads;
 await h.navigate('/account');assert.equal(section(),'Overview');
 await act(async()=>h.renderer.root.findByProps({'data-id':'enquiries'}).props.onClick());assert.equal(section(),'My conversations');
 await h.navigate('/account');assert.equal(section(),'Overview');
 const details=h.renderer.root.findByProps({'data-id':'profile'});
 await act(async()=>details.props.onClick());
 assert.equal(section(),'My details');assert.equal(h.browser.location.searchParams.get('tab'),'profile');
 assert.equal(h.sessionReads,reads);
});

test('the combined preferences menu changes and persists both choices independently and dismisses accessibly',async t=>{
 const h=await harness(t,{guest:true,page:'header',path:'/'});
 const preferences=()=>h.renderer.root.findByProps({className:'site-preferences-trigger'}),navigation=()=>h.renderer.root.findAllByType('button').find(node=>node.props['aria-controls']==='site-navigation');
 assert.equal(preferences().props['aria-expanded'],false);assert.match(preferences().props['aria-label'],/English, USD/);
 await act(async()=>navigation().props.onClick());assert.equal(navigation().props['aria-expanded'],true);
 await act(async()=>preferences().props.onClick());assert.equal(navigation().props['aria-expanded'],false);assert.equal(preferences().props['aria-expanded'],true);
 const panel=()=>h.renderer.root.findByProps({role:'dialog'});
 await act(async()=>panel().findAllByType('button').find(node=>node.props.lang==='vi').props.onClick());
 assert.equal(h.site.language,'vi');assert.equal(h.site.currency,'USD');assert.equal(h.stored.get('gary-language'),'vi');assert.match(preferences().props['aria-label'],/Tiếng Việt, USD/);
 await act(async()=>panel().findAllByType('button').find(node=>node.children.includes('VND')).props.onClick());
 assert.equal(h.site.currency,'VND');assert.equal(h.stored.get('gary-currency'),'VND');assert.match(h.page.cookie,/gary-currency=VND/);assert.match(preferences().props['aria-label'],/Tiếng Việt, VND/);
 await act(async()=>h.renderer.root.findAllByType('div').find(node=>node.props.className?.split(' ').includes('site-preferences')).props.onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){}}));
 assert.equal(preferences().props['aria-expanded'],false);assert.equal(h.renderer.root.findAllByProps({role:'dialog'}).length,0);
 await act(async()=>preferences().props.onClick());await act(async()=>h.page.dispatchEvent(new Event('pointerdown')));assert.equal(preferences().props['aria-expanded'],false);
 await act(async()=>preferences().props.onClick());await act(async()=>panel().findAllByType('button').find(node=>node.props['aria-label']==='Đóng tùy chọn').props.onClick());assert.equal(preferences().props['aria-expanded'],false);
});

test('customer portal preferences expose Light, Dark and Auto in both languages',async t=>{
 const h=await harness(t,{guest:true,page:'header',path:'/account',url:'https://www.garyhome.vn/account',appearance:true});
 const trigger=h.renderer.root.findByProps({className:'site-preferences-trigger'});
 await act(async()=>trigger.props.onClick());
 const panel=h.renderer.root.findByProps({className:'site-preferences-panel'});
 const choice=label=>panel.findAllByType('button').find(button=>button.children.includes(label));
 for(const label of ['Light','Dark','Auto'])assert.ok(choice(label));
 assert.equal(choice('System'),undefined);
 await act(async()=>choice('Dark').props.onClick());
 assert.match(h.page.cookie,/gary-home-theme=dark/);
 await act(async()=>h.site.setLanguage('vi'));
 for(const label of ['Sáng','Tối','Tự động'])assert.ok(choice(label));
 assert.equal(choice('Hệ thống'),undefined);
 await act(async()=>choice('Sáng').props.onClick());
 assert.match(h.page.cookie,/gary-home-theme=light/);
});

test('the staff topbar groups language and appearance under one preference trigger', async t=>{
 const h=await harness(t,{page:'staff',path:'/admin',url:'https://staff.garyhome.vn/admin',appearance:true});
 const topbar=h.renderer.root.findByProps({className:'admin-topbar-actions'});
 const triggers=h.renderer.root.findAllByProps({className:'site-preferences-trigger'});
 assert.equal(triggers.length,1);
 assert.equal(topbar.findByProps({className:'site-preferences-trigger'}),triggers[0]);
 globalThis.Node=class{};t.after(()=>{delete globalThis.Node;});
 const preferences=topbar.findByProps({className:'site-preferences studio-preferences'}),mouse=action=>act(async()=>{preferences.props['onPointer'+action]({pointerType:'mouse',relatedTarget:null,clientX:0,clientY:0});await delay(160);});
 assert.equal(topbar.findAll(node=>node.props['aria-expanded']===true).length,0,'nothing counts as open here while every menu is closed, or hovering would never work');
 await mouse('Enter');assert.equal(triggers[0].props['aria-expanded'],true);
 await mouse('Leave');assert.equal(triggers[0].props['aria-expanded'],false);
 const escape=Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape'});
 await mouse('Enter');await act(async()=>document.dispatchEvent(escape));assert.deepEqual([triggers[0].props['aria-expanded'],escape.defaultPrevented],[false,true]);
 const apps=topbar.findByProps({className:'gary-apps-menu gary-apps-menu--studio'});
 assert.ok(topbar.findAll(node=>node.type==='div'&&node.props.onClickCapture&&node.props.onPointerEnter).some(node=>node.findAll(child=>child===apps).length));
 await act(async()=>triggers[0].props.onClick());
 const panel=topbar.findByProps({role:'dialog'});
 assert.deepEqual(panel.findAllByType('legend').map(node=>node.children.join('')),['Language','Appearance']);
 await act(async()=>panel.findAllByType('button').find(node=>node.props.lang==='vi').props.onClick());
 assert.equal(h.site.language,'vi');
 assert.equal(h.stored.get('gary-language'),'vi');
 await act(async()=>panel.findAllByType('button').find(node=>node.children.includes('Tối')).props.onClick());
 assert.match(h.page.cookie,/gary-home-theme=dark/);
});

test('customer schema errors stay visible until a successful refresh loads real data',async t=>{
 const h=await harness(t,{customer:true,readErrors:{customer_profiles:{code:'PGRST205',message:'Missing table'}}});
 assert.match(JSON.stringify(h.renderer.toJSON()),/The customer portal is not available yet/);
 assert.equal(h.renderer.root.findAllByProps({className:'account-profile-nudge'}).length,0);
 h.backend.readErrors.clear();
 await act(async()=>{await h.renderer.root.findAllByType('button').find(node=>node.children.includes('Refresh')).props.onClick();await delay(15);});
 assert.equal(h.renderer.root.findAllByProps({role:'alert'}).length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'account-profile-nudge'}).length,1);
 assert.equal(h.site.editor,false);assert.deepEqual(h.backend.calls,[]);
});

test('password recovery returns existing staff to Studio',async t=>{
 const token='header.'+Buffer.from(JSON.stringify({sub:'owner'})).toString('base64url')+'.signature';
 const h=await harness(t,{page:'password',url:'https://gary.example/auth/reset#type=recovery&access_token='+token});
 assert.equal(h.renderer.root.findByType('h1').children.join(''),'Reset staff password.');
 await act(async()=>{await h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields:{password:'A replacement owner password',confirm:'A replacement owner password'}}});});
 assert.equal(h.renderer.root.findByProps({className:'button'}).props.href,'https://staff.garyhome.vn/admin');
 assert.equal(h.backend.passwordCalls.length,1);
 assert.equal(h.backend.passwordCalls[0].headers.get('authorization'),'Bearer test-token');
 assert.ok(h.backend.rpcCalls.some(call=>call.name==='acknowledge_staff_password_reminder'));
});

test('personal email signup on a local frontend uses the hosted Home confirmation URL without granting staff access',async t=>{
 const h=await harness(t,{customer:true,guest:true,url:'http://127.0.0.1:3000/account',authApiUrl:'https://duyiihsmaqfgwezmsnjs.supabase.co'});
 const button=label=>h.renderer.root.findAllByType('button').find(node=>node.children.includes(label));
 const labels=()=>h.renderer.root.findAllByType('button').map(node=>node.children.filter(child=>typeof child==='string').join('').trim()).filter(Boolean);
 assert.deepEqual(labels(),['Sign in','Create an account','Forgot password?']);
 await act(async()=>{h.site.setLanguage('vi');});
 assert.deepEqual(labels(),['Đăng nhập','Tạo tài khoản','Quên mật khẩu?']);
 await act(async()=>{h.site.setLanguage('en');});
 await act(async()=>{button('Create an account').props.onClick();});
 assert.deepEqual(labels(),['Create account','Back to sign in']);
 const confirmation=h.renderer.root.findByProps({name:'confirm_password'});
 assert.equal(confirmation.props.type,'password');assert.equal(confirmation.props.required,true);
 assert.equal(confirmation.props.minLength,12);assert.equal(confirmation.props.autoComplete,'new-password');
 const fields={email:' personal@gmail.com ',password:'A long personal password',full_name:'New Customer',consent:'on'};
 const submit=confirm_password=>h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields:{...fields,confirm_password}}});
 await act(async()=>{await submit('A different personal password');});
 assert.deepEqual(h.backend.authCalls,[]);assert.equal(button('Create account').props.disabled,false);
 assert.match(JSON.stringify(h.renderer.toJSON()),/The passwords don’t match/);
 await act(async()=>{h.site.setLanguage('vi');});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Xác nhận mật khẩu/);
 await act(async()=>{await submit('');});
 assert.deepEqual(h.backend.authCalls,[]);assert.match(JSON.stringify(h.renderer.toJSON()),/Mật khẩu không khớp/);
 await act(async()=>{h.site.setLanguage('en');});
 await act(async()=>{await submit(fields.password);});
 const signup=h.backend.authCalls[0];assert.equal(signup.method,'signup');assert.equal(signup.input.email,'personal@gmail.com');
 assert.equal(h.backend.authCalls.length,1);assert.equal(signup.input.password,fields.password);
 assert.equal(signup.input.options.emailRedirectTo,'https://www.garyhome.vn/account');
 assert.deepEqual(signup.input.options.data,{full_name:'New Customer'});assert.equal(h.site.user,null);assert.equal(h.site.staffRole,null);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Check your inbox to confirm your email/);
});

test('signup against an isolated development Auth project uses the local confirmation URL',async t=>{
 const h=await harness(t,{customer:true,guest:true,url:'http://127.0.0.1:3000/account',authApiUrl:'http://127.0.0.1:54321'});
 await act(async()=>{h.renderer.root.findAllByType('button').find(button=>button.children.includes('Create an account')).props.onClick();});
 const password='A long personal password';
 await act(async()=>{await h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields:{email:'customer@example.invalid',password,confirm_password:password,full_name:'Test Customer'}}});});
 assert.equal(h.backend.authCalls[0].input.options.emailRedirectTo,'http://127.0.0.1:3000/account');
});

test('personal email password login opens the customer account and never grants staff membership',async t=>{
 const h=await harness(t,{customer:true,guest:true});
 assert.equal(h.renderer.root.findAllByProps({name:'confirm_password'}).length,0);
 await act(async()=>{await h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields:{email:'personal@gmail.com',password:'A long personal password'}}});await delay(5);});
 assert.equal(h.backend.authCalls[0].method,'password');assert.equal(h.site.user.id,'customer');assert.equal(h.site.editor,false);assert.equal(h.site.staffRole,null);
});

test('customer email recovery keeps the reset destination and releases the translated form',async t=>{
 const h=await harness(t,{customer:true,guest:true});
 const button=label=>h.renderer.root.findAllByType('button').find(node=>node.children.includes(label));
 await act(async()=>{button('Forgot password?').props.onClick();h.site.setLanguage('vi');});
 assert.equal(h.renderer.root.findAllByType('input').filter(node=>node.props.type==='password').length,0);
 await act(async()=>{await h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields:{email:' customer@example.invalid '}}});});
 assert.deepEqual(h.backend.authCalls,[{method:'reset',input:['customer@example.invalid',{redirectTo:'https://gary.example/auth/reset'}]}]);
 assert.equal(button('Gửi liên kết').props.disabled,false);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Hãy kiểm tra hộp thư/);
 assert.equal(h.site.user,null);assert.equal(h.site.staffRole,null);
});

test('password setup requires the matching email link and rejects an account switch',async t=>{
 const token='header.'+Buffer.from(JSON.stringify({sub:'customer'})).toString('base64url')+'.signature';
 const h=await harness(t,{customer:true,page:'invite',url:'https://gary.example/auth/invite#type=invite&access_token='+token});
 assert.equal(h.renderer.root.findAllByType('form').length,1);
 await h.emit(authSession('other-account'));
 assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);assert.match(JSON.stringify(h.renderer.toJSON()),/account changed/);
 assert.equal(h.backend.passwordCalls.length,0);
});

test('opening staff password setup without an invitation cannot change an existing session password',async t=>{
 const h=await harness(t,{customer:true,page:'invite'});
 assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);assert.equal(h.backend.passwordCalls.length,0);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Open the staff invitation link/);
});

test('owner team drafts survive a language change and reconnect, and are cleared on sign-out',async t=>{
 const h=await harness(t);
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 const form=()=>h.renderer.root.findByProps({className:'admin-panel enquiry-form team-invite-form'});
 await act(async()=>{form().findByProps({name:'full_name'}).props.onChange({target:{value:'New Colleague'}});});
 await act(async()=>{form().findByProps({name:'email'}).props.onChange({target:{value:'new@garyhome.com'}});h.site.setLanguage('vi');});
 await act(async()=>{h.network.onLine=false;h.browser.dispatchEvent(new Event('offline'));});
 assert.equal(h.site.sessionPhase,'offline');
 await act(async()=>{h.network.onLine=true;h.browser.dispatchEvent(new Event('online'));await h.site.revalidateSession();});
 await h.emit(authSession('owner'));
 assert.equal(form().findByProps({name:'full_name'}).props.value,'New Colleague');
 assert.equal(form().findByProps({name:'email'}).props.value,'new@garyhome.com');
 assert.equal(form().findAllByProps({name:'password'}).length,0);
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(h.backend.invitationCalls.filter(call=>call.action==='send').length,0,'Checking the account must not send an email');
 await act(async()=>{await slideButton(form()).props.onClick({detail:0});await delay(5);});
 const posts=h.backend.invitationCalls.filter(call=>call.action==='send');
 assert.deepEqual(posts.map(({request_id,...value})=>value),[{action:'send',full_name:'New Colleague',email:'new@garyhome.com',role:'editor'}]);
 assert.equal(h.backend.teamRows.some(row=>row.email==='new@garyhome.com'),false);
 assert.match(JSON.stringify(h.renderer.toJSON()),/New Colleague/);
 assert.ok(h.backend.teamCalls.length<10,'Directory reads must not loop through session recovery');
 const account=staffAccount(h);await account.toggle();
 await act(async()=>{account.panel().findByProps({className:'header-account-signout'}).props.onClick();await delay(10);});
 assert.equal(h.site.user,null);await h.emitEvent('SIGNED_IN',authSession('owner'));
 await act(async()=>{await h.site.revalidateSession();await h.site.refreshStaffProfile();await h.site.refresh();});
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Quyền truy cập đội ngũ'}).props.onClick();await delay(5);});
 assert.equal(form().findByProps({name:'email'}).props.value,'');
});

test('staff roles can use Studio and a read-only team directory',async t=>{
 const h=await harness(t,{role:'editor'});
 assert.equal(h.site.editor,true);assert.equal(h.site.staffRole,'editor');
 assert.equal(h.renderer.root.findAllByProps({'aria-label':'Team access'}).length,1);
 assert.equal(h.backend.teamCalls.length,0);
});

test('unsaved settings survive token refresh, offline/online recovery, and same-user reauthentication',async t=>{
 const h=await harness(t);await h.editSettings('Unsaved after a long idle');
 await h.emit(authSession('owner'));
 assert.equal(h.renderer.root.findAllByType('textarea')[0].props.value,'Unsaved after a long idle');
 await act(async()=>{h.network.onLine=false;h.browser.dispatchEvent(new Event('offline'));});
 assert.equal(h.site.sessionPhase,'offline');assert.equal(h.site.editor,true);
 await act(async()=>{h.network.onLine=true;h.browser.dispatchEvent(new Event('online'));await delay(5);});
 assert.equal(h.site.sessionPhase,'ready');assert.equal(h.renderer.root.findAllByType('textarea')[0].props.value,'Unsaved after a long idle');
 await h.emit(null);assert.equal(h.site.editor,false);assert.equal(h.renderer.root.findAllByType('textarea').length,0);
 await h.emit(authSession('owner'));
 assert.equal(h.renderer.root.findAllByType('textarea')[0].props.value,'Unsaved after a long idle');
});

test('a failed server reload automatically recovers public listings and clears the warning for guests',async t=>{
 const live=structuredClone(fixture);live.settings.hero_title_en='Live content recovered after reload';
 const h=await harness(t,{guest:true,publicOnly:true,initialError:true,publicContent:live});
 assert.equal(h.site.backendError,false);
 assert.equal(h.site.content.settings.hero_title_en,live.settings.hero_title_en);
 assert.equal(h.renderer.root.findAllByProps({className:'service-banner'}).length,0);
 assert.equal(h.backend.publicCalls.length,10);
 assert.deepEqual(h.backend.publicCalls.find(call=>call.table==='home_public_properties').filters,{status:'published',listing_type:'rent',availability:['available','on_request']});
 assert.equal(h.site.user,null);
});

test('failed public recovery keeps a translated warning and coalesces retries until live data arrives',async t=>{
 const h=await harness(t,{guest:true,publicOnly:true,initialError:true,publicError:true});
 assert.equal(h.site.backendError,true);assert.equal(h.backend.publicCalls.length,7);
 await act(async()=>{h.site.setLanguage('vi');});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Không thể cập nhật tin đăng/);
 const retry=h.renderer.root.findAllByType('button').find(button=>button.children.includes('Thử lại'));
 assert.ok(retry);assert.equal(retry.props.disabled,false);
 const gate=deferred();h.backend.publicPending=gate;h.backend.publicError=false;
 let first,second;
 await act(async()=>{retry.props.onClick();first=h.site.reconnect();second=h.site.reconnect();await delay(5);});
 assert.equal(h.backend.publicCalls.length,14);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Đang cập nhật tin đăng/);
 gate.resolve();await act(async()=>{await Promise.all([first,second]);await delay(5);});
 assert.equal(h.site.backendError,false);assert.equal(h.renderer.root.findAllByProps({className:'service-banner'}).length,0);
});

test('an offline reload waits for the online event before recovering public content',async t=>{
 const h=await harness(t,{guest:true,publicOnly:true,initialError:true,offline:true});
 assert.equal(h.site.backendError,true);assert.equal(h.backend.publicCalls.length,0);
 await act(async()=>{h.network.onLine=true;h.browser.dispatchEvent(new Event('online'));await delay(10);});
 assert.equal(h.backend.publicCalls.length,10);assert.equal(h.site.backendError,false);
});

test('Studio refresh clears the fallback warning and a late public read cannot replace drafts or unsaved edits',async t=>{
 const gate=deferred(),h=await harness(t,{initialError:true,publicPending:gate});
 assert.equal(h.site.backendError,false);
 const draft={...structuredClone(fixture.properties[0]),id:'staff-only-draft',status:'draft'};
 h.backend.rows.properties=[draft,...structuredClone(fixture.properties)];
 await act(async()=>{await h.site.refresh();});
 await h.editSettings('Unsaved settings during public recovery');
 gate.resolve();await act(async()=>{await delay(5);});
 assert.ok(h.site.content.properties.some(property=>property.id===draft.id));
 assert.equal(h.renderer.root.findAllByType('textarea')[0].props.value,'Unsaved settings during public recovery');
 await h.emit(null);
 assert.ok(!h.site.content.properties.some(property=>property.id===draft.id));
});

test('sign-out uses recovered public content instead of restoring the original reference data',async t=>{
 const live=structuredClone(fixture);live.settings.hero_title_en='Latest public home page';
 const h=await harness(t,{customer:true,publicOnly:true,initialError:true,publicContent:live});
 assert.equal(h.site.content.settings.hero_title_en,live.settings.hero_title_en);
 await h.emit(null);
 assert.equal(h.site.content.settings.hero_title_en,live.settings.hero_title_en);assert.equal(h.site.backendError,false);
});

test('healthy public reloads and session recovery do not make redundant content requests',async t=>{
 const h=await harness(t,{guest:true,publicOnly:true});
 await act(async()=>{await h.site.reconnect();});
 assert.equal(h.backend.publicCalls.length,0);assert.equal(h.site.backendError,false);
});

test('public routes read the signed-in staff profile without loading Studio data',async t=>{
 const h=await harness(t,{path:'/homes',publicOnly:true,trackProfiles:true});
 await act(async()=>{await h.site.reconnect();});
 assert.equal(h.site.editor,true);
 assert.equal(h.site.studioDataReady,false);
 assert.deepEqual(h.site.enquiries,[]);
 assert.deepEqual(h.backend.privateReads.filter(table=>['properties','enquiries','editorial_articles'].includes(table)),[]);
 assert.deepEqual(h.backend.rpcCalls.map(call=>call.name),['get_staff_profile','get_staff_profile']);
 assert.equal(h.backend.subscriptions.length,1);
 assert.deepEqual(h.backend.subscriptions[0].events.map(event=>event.filter),['user_id=eq.owner','user_id=eq.owner']);
});

test('the Home header refreshes both portraits and clears them when the account changes',async t=>{
 const h=await harness(t,{page:'header',path:'/en',url:'https://garyhome.vn/en'});
 const trigger=()=>h.renderer.root.findByProps({className:'header-account-trigger'});
 const identity=()=>h.renderer.root.findByProps({className:'header-account-identity'});
 h.backend.profilePaths=new Map([['owner','owner/current.png']]);
 await act(async()=>{h.browser.dispatchEvent(new Event('gary-staff-profile-changed'));await delay(10);});
 assert.match(trigger().findByType('img').props.src,/owner\/current\.png$/);
 await act(async()=>trigger().props.onClick());
 assert.match(identity().findByType('img').props.src,/owner\/current\.png$/);
 h.backend.profilePaths.set('owner','owner/replacement.png');
 await act(async()=>{h.browser.dispatchEvent(new Event('focus'));await delay(10);});
 assert.match(trigger().findByType('img').props.src,/owner\/replacement\.png$/);
 assert.match(identity().findByType('img').props.src,/owner\/replacement\.png$/);
 await h.emitEvent('SIGNED_IN',authSession('other-account'));
 assert.equal(trigger().findAllByType('img').length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'header-account-identity'}).length,0);
});

test('Studio reads each dataset once and keeps one filtered profile subscription through foreground recovery',async t=>{
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 const h=await harness(t,{trackProfiles:true});
 const tables=['properties','neighbourhoods','site_settings','listing_authors','site_activities','enquiries','property_display_orders','editorial_articles'];
 const reads=()=>h.backend.privateReads.filter(table=>tables.includes(table)).length;
 const roles=()=>h.backend.privateReads.filter(table=>table==='team_members').length;
 assert.equal(reads(),8);
 const roleReads=roles();
 await act(async()=>{
  h.browser.dispatchEvent(new Event('focus'));h.page.dispatchEvent(new Event('visibilitychange'));h.browser.dispatchEvent(new Event('pageshow'));
  await delay(10);
 });
 assert.equal(roles(),roleReads+1);
 assert.equal(reads(),8);
 const subscriptions=h.backend.subscriptions.filter(entry=>entry.topic==='gary-staff-portraits:owner');
 assert.equal(subscriptions.length,1);
 assert.deepEqual(subscriptions[0].events.map(event=>[event.event,event.filter]),[['INSERT','user_id=eq.owner'],['UPDATE','user_id=eq.owner']]);
 assert.equal(h.backend.rpcCalls.filter(call=>call.name==='get_staff_profile').length,2);
 for(const elapsed of [379,181,81]){
  now+=elapsed*1000;
  await act(async()=>{h.browser.dispatchEvent(new Event('focus'));await delay(10);});
 }
 assert.equal(reads(),16,'four wake times from the capture yield only two full snapshots');
 h.backend.role=null;
 await act(async()=>{h.browser.dispatchEvent(new Event('focus'));await delay(10);});
 assert.equal(h.site.editor,false);
 assert.equal(h.site.studioDataReady,false);
 assert.equal(subscriptions[0].removed,true);
});

test('Studio actions within a minute share one staff check, and returning to the tab still asks at once',async t=>{
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 const h=await harness(t),roles=()=>h.backend.privateReads.filter(table=>table==='team_members').length;
 const run=name=>act(async()=>{assert.equal(await h.site[name](async()=>'done'),'done');});
 const before=roles();
 for(let i=0;i<4;i++){now+=10_000;await run('editorTask');await run('accountTask');}
 assert.equal(roles(),before);
 now+=60_000;await run('editorTask');await run('editorTask');assert.equal(roles(),before+1);
 h.backend.role=null;await run('editorTask');
 await act(async()=>{h.browser.dispatchEvent(new Event('focus'));await delay(10);});
 assert.equal(roles(),before+2);assert.equal(h.site.editor,false);assert.equal(h.site.staffAccessRevoked,true);
 let started=false;await assert.rejects(()=>h.site.editorTask(async()=>{started=true;}),/verify your editor access/);assert.equal(started,false);
});

test('Studio downloads only the listings that changed, and another account starts afresh',async t=>{
 const h=await harness(t),{backend}=h,[edited,removed,...others]=structuredClone(fixture.properties);
 const reads=async run=>{backend.selects.length=0;await act(async()=>{await run();await delay(5);});return listings();};
 const listings=()=>backend.selects.filter(read=>read.table==='properties').map(read=>[read.columns===STUDIO_PROPERTY_FIELDS?'complete':read.columns,read.filters.id??'every listing']);
 const shown=id=>h.site.content.properties.find(row=>row.id===id);
 assert.deepEqual(listings(),[['id,updated_at','every listing']],'the published homes came from this site');
 assert.deepEqual(h.site.content.properties.map(row=>row.id),fixture.properties.map(row=>row.id));

 backend.rows.properties=[{...edited,price:4321},...others,{...removed,id:'new-draft',slug:'new-draft',status:'draft'}];
 assert.deepEqual(await reads(()=>h.site.refresh()),[['id,updated_at','every listing'],['complete',[edited.id,'new-draft']]]);
 assert.equal(shown(edited.id).price,4321);assert.equal(shown(removed.id),undefined);assert.equal(shown('new-draft').status,'draft');
 assert.deepEqual(await reads(()=>h.site.refresh()),[['id,updated_at','every listing']]);
 assert.equal(backend.siteFileReads,1);

 await h.emit(null);assert.equal(shown('new-draft'),undefined);
 const next=await reads(()=>h.emit(authSession('another-editor')));
 assert.equal(backend.siteFileReads,2,'nothing is kept from the previous account');
 assert.deepEqual(next,[['id,updated_at','every listing'],['complete',[edited.id,'new-draft']]]);
 assert.equal(shown(edited.id).price,4321);
});

test('Studio opens with every listing when the site file is unavailable',async t=>{
 const draft={...structuredClone(fixture.properties[0]),id:'private-draft',status:'draft'};
 const h=await harness(t,{siteFileFails:true,staffProperties:[...fixture.properties,draft]});
 assert.equal(h.site.studioDataReady,true);
 assert.deepEqual(h.site.content.properties.map(row=>row.id),[...fixture.properties.map(row=>row.id),draft.id]);
 assert.deepEqual(h.backend.selects.filter(read=>read.table==='properties').map(read=>read.columns),['id,updated_at',STUDIO_PROPERTY_FIELDS]);
});

test('the media library reads photo names once, then only for listings that changed',async t=>{
 const src='https://media.example/storage/v1/object/public/property-media/properties/names/front.jpg',named=name=>fixture.properties.map((row,n)=>n?row:{...row,images:[src],image_filenames:{[src]:name}});
 const h=await harness(t,{staffProperties:named('Front door.JPG')});
 const open=async tab=>{h.backend.selects.length=0;await act(async()=>{h.renderer.root.findByProps({className:'activity-tabs listing-workspace-tabs'}).findAllByType('button').find(node=>node.children.includes(tab)).props.onClick();await delay(10);});return h.backend.selects.filter(read=>read.table==='properties').map(read=>[read.columns,read.filters.id??'every listing']);};
 const names=()=>h.renderer.root.findAllByProps({className:'media-filename'}).map(node=>node.children.join(''));
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 assert.deepEqual(await open('Media library'),[['id,updated_at','every listing'],['id,updated_at,image_filenames','every listing']]);
 assert.ok(names().some(name=>/front door/i.test(name)));
 await open('Listings');assert.deepEqual(await open('Media library'),[['id,updated_at','every listing']]);
 assert.ok(names().some(name=>/front door/i.test(name)));
 await open('Listings');h.backend.rows.properties=named('Garden.JPG');
 assert.deepEqual(await open('Media library'),[['id,updated_at','every listing'],['id,updated_at,image_filenames',[fixture.properties[0].id]]]);
 assert.ok(names().some(name=>/garden/i.test(name)));
});

test('public listing recovery does not wait for a stalled login session',async t=>{
 const gate=deferred(),h=await harness(t,{customer:true,publicOnly:true,initialError:true,authPending:gate});
 assert.equal(h.site.sessionPhase,'checking');assert.equal(h.site.backendError,false);assert.equal(h.backend.publicCalls.length,10);
 gate.resolve({data:{session:authSession('customer')},error:null});
 await act(async()=>{await delay(5);});assert.equal(h.site.sessionPhase,'ready');
});

test('transient permission checks keep forms mounted, while another account cannot inherit a draft',async t=>{
 const h=await harness(t);await h.editSettings('Owner private draft');
 h.backend.roleError=true;await h.emit(authSession('owner'));
 assert.equal(h.site.editor,true);assert.equal(h.site.sessionPhase,'error');
 assert.equal(h.renderer.root.findAllByType('textarea')[0].props.value,'Owner private draft');
 h.backend.roleError=false;await h.emit(null);await h.emit(authSession('another-editor'));
 assert.equal(h.site.editor,true);assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Owner private draft/);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Site settings'}).props.onClick());
 assert.notEqual(h.renderer.root.findAllByType('textarea')[0].props.value,'Owner private draft');
});

test('a slow background read cannot overwrite a completed local save',async t=>{
 const h=await harness(t),pending=deferred();h.backend.pending.set('properties',pending);
 let refreshing;
 await act(async()=>{refreshing=h.site.refresh();await delay(2);h.site.setContent(previous=>({...previous,settings:{...previous.settings,hero_title_en:'Saved after refresh began'}}));});
 pending.resolve({data:structuredClone(fixture.properties),error:null});
 await act(async()=>{await refreshing;});
 assert.equal(h.site.content.settings.hero_title_en,'Saved after refresh began');
});

test('a late private inbox read cannot repopulate the cache after sign-out',async t=>{
 const h=await harness(t),pending=deferred();h.backend.pending.set('enquiries',pending);
 let refreshing;await act(async()=>{refreshing=h.site.refresh();await delay(2);});
 await h.emit(null);pending.resolve({data:[{id:'old-private-message',message:'Private'}],error:null});
 await act(async()=>{await refreshing;});assert.deepEqual(h.site.enquiries,[]);assert.equal(h.site.user,null);
});

test('a write completing after an account change cannot commit client-side state',async t=>{
 const h=await harness(t),pending=deferred();let writing,started=false;
 await act(async()=>{writing=h.site.editorTask(()=>{started=true;return pending.promise;}).then(()=>null,error=>error);await delay(5);});
 assert.equal(started,true);await h.emit(null);pending.resolve({data:{id:'write-completed'}});
 let error;await act(async()=>{error=await writing;});assert.match(error.message,/account changed/);assert.equal(h.site.user,null);
});


test('edits made while a slow settings save is pending are retained as the next draft',async t=>{
 const h=await harness(t);await h.editSettings('Version submitted to the server');
 const pending=deferred();h.backend.writes.set('site_settings',pending);
 await act(async()=>{h.renderer.root.findByProps({className:'admin-panel settings-form editor-form'}).props.onSubmit({preventDefault(){}});await delay(5);});
 await act(async()=>{h.renderer.root.findAllByType('textarea')[0].props.onChange({target:{value:'New edits made while saving'}});});
 pending.resolve({data:{id:'main'},error:null});await act(async()=>{await delay(5);});
 assert.equal(h.site.content.settings.hero_title_en,'Version submitted to the server');
 assert.equal(h.renderer.root.findAllByType('textarea')[0].props.value,'New edits made while saving');
});


test('slow uploads preserve concurrent text edits and cannot attach photos to a different editor',async t=>{
 const h=await harness(t);
 const add=()=>h.renderer.root.findAllByType('button').find(button=>button.children.includes('Add new listing'));
 const title=()=>h.renderer.root.findAllByType('input').find(input=>input.props.maxLength===200);
 const input=()=>h.renderer.root.findAllByType('input').find(input=>input.props.type==='file'&&input.props.multiple);
 await act(async()=>{add().props.onClick();});
 let uploading;h.backend.upload=deferred();
 await act(async()=>{uploading=input().props.onChange({target:{files:[jpegFile()]}});await delay(5);});
 await act(async()=>{title().props.onChange({target:{value:'Typed while uploading'}});});
 h.backend.upload.resolve({data:{path:'photo'},error:null});await act(async()=>{await uploading;});
 assert.equal(title().props.value,'Typed while uploading');assert.equal(h.renderer.root.findByProps({className:'editor-photo-grid'}).children.length,1);
 h.backend.upload=deferred();
 await act(async()=>{uploading=input().props.onChange({target:{files:[jpegFile()]}});await delay(5);});
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Close editor'}).props.onClick();});
 await act(async()=>{add().props.onClick();});
 h.backend.upload.resolve({data:{path:'late-photo'},error:null});await act(async()=>{await uploading;});
 assert.equal(title().props.value,'');assert.equal(h.renderer.root.findByProps({className:'editor-photo-grid'}).children.length,0);
});

test('staff phone navigation overlays the page and keeps the saved desktop sidebar controls',async t=>{
 const key='gary-home-studio-sidebar',saved=JSON.stringify({width:316,collapsed:true});
 const focus=[];
 const h=await harness(t,{page:'staff',role:'admin',path:'/admin',width:320,storage:{[key]:saved},createNodeMock:node=>
  ['admin-navigation-toggle','admin-navigation-close'].includes(node.props.className)?{focus(){focus.push(node.props.className);}}:null});
 const root=h.renderer.root,sidebar=()=>root.findByProps({id:'staff-sidebar',className:'admin-sidebar'});
 const shell=()=>root.findByProps({className:'admin-shell'}),main=()=>root.findByProps({className:'admin-main'});
 const toggle=()=>root.findByProps({className:'admin-navigation-toggle'});
 const resize=width=>act(async()=>{h.browser.innerWidth=width;h.browser.dispatchEvent(new Event('resize'));});
 for(const width of [320,375,390,430]){
  await resize(width);
  assert.equal(sidebar().props.inert,true,width);
  assert.equal(sidebar().props.role,'dialog');
  assert.equal(shell().props['data-sidebar'],undefined);
  assert.equal(sidebar().findAllByProps({role:'separator'}).length,0);
  await act(async()=>toggle().props.onClick());
  assert.equal(sidebar().props.inert,false);
  assert.equal(sidebar().props['aria-modal'],true);
  assert.equal(main().props.inert,true);
  assert.equal(toggle().props['aria-expanded'],true);
  assert.equal(focus.at(-1),'admin-navigation-close');
  await act(async()=>sidebar().findByProps({'aria-label':'Listings'}).props.onClick());
  assert.equal(toggle().props['aria-expanded'],false);
  assert.equal(main().props.inert,false);
  assert.equal(focus.at(-1),'admin-navigation-toggle');
 }
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(toggle().props['aria-label'],'Mở điều hướng nhân viên');
 await act(async()=>toggle().props.onClick());
 assert.equal(sidebar().props['aria-label'],'Điều hướng nhân viên');
 await act(async()=>sidebar().props.onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){},currentTarget:{contains:()=>true}}));
 assert.equal(sidebar().props.inert,true);
 await act(async()=>toggle().props.onClick());
 await act(async()=>root.findByProps({className:'admin-navigation-scrim'}).props.onClick());
 assert.equal(sidebar().props.inert,true);
 assert.equal(h.stored.get(key),saved);
 await resize(768);
 assert.equal(sidebar().props.role,undefined);
 assert.equal(shell().props['data-sidebar'],'collapsed');
 assert.equal(sidebar().findByType('img').props.src,'/favicon.svg');
 assert.equal(sidebar().findAllByProps({className:'brand-tagline'}).length,0);
 await act(async()=>sidebar().findByProps({className:'admin-sidebar-collapse'}).props.onClick());
 assert.equal(shell().props.style['--studio-sidebar-width'],'288px');
 await resize(1440);
 assert.equal(shell().props.style['--studio-sidebar-width'],'316px');
 await act(async()=>sidebar().findByProps({role:'separator'}).props.onKeyDown({key:'ArrowRight',preventDefault(){}}));
 assert.equal(shell().props.style['--studio-sidebar-width'],'332px');
 assert.equal(JSON.parse(h.stored.get(key)).width,332);
});

test('mobile preferences contain activity and unread state, and the drawer exposes the signed-in account in both languages',async t=>{
 const h=await harness(t,{page:'staff',role:'admin',path:'/admin',width:390,appearance:true,
  storage:{'gary-home-studio-sidebar':JSON.stringify({width:316,collapsed:true})}});
 const root=h.renderer.root,header=()=>root.findByProps({className:'admin-topbar'});
 const prefs=()=>header().findByProps({className:'site-preferences studio-preferences'});
 const prefsTrigger=()=>prefs().findByProps({className:'site-preferences-trigger'});
 const prefsPanel=()=>prefs().findByProps({className:'site-preferences-panel'});
 const activity=()=>prefsPanel().findByProps({className:'studio-notifications studio-notifications--embedded'});
 const activityTrigger=()=>activity().findByProps({className:'icon-button studio-notification-trigger'});
 const title=()=>header().findByProps({className:'admin-breadcrumb'}).findByType('strong').children.join('');
 const account=()=>root.findByProps({className:'admin-sidebar-bottom'}).findByProps({className:'header-account-trigger'});
 const reads=()=>h.backend.rpcCalls.filter(call=>call.name==='get_studio_notifications').length;
 h.backend.notifications=[{id:'mobile-notice',category:'enquiry',action:'enquiry.new',actor_name:'Fixture sender',
  details:{},created_at:'2026-11-27T10:00:00Z',unread:true}];
 await act(async()=>{h.browser.dispatchEvent(new Event('gary-team-access-changed'));await delay(5);});
 assert.equal(header().findAllByProps({className:'back-navigation'}).length,0);
 assert.ok(header().findByProps({className:'admin-navigation-toggle'}));
 assert.ok(header().findByProps({className:'gary-apps-menu gary-apps-menu--studio'}));
 assert.equal(title(),'Listings');
 assert.match(prefsTrigger().props['aria-label'],/1 unread notification/);
 assert.ok(prefsTrigger().findByProps({className:'site-preferences-unread'}));
 assert.equal(prefsPanel().props.inert,true);
 const beforeOpen=reads();
 await act(async()=>prefsTrigger().props.onClick());
 assert.equal(reads(),beforeOpen);
 assert.equal(activityTrigger().props['aria-expanded'],false);
 assert.equal(activityTrigger().findByProps({className:'notification-count'}).children.join(''),'1');
 await act(async()=>{activityTrigger().props.onClick();await delay(5);});
 assert.equal(reads(),beforeOpen+1);
 assert.equal(activity().findByProps({className:'studio-notification-panel'}).props.role,'region');
 let stopped=false;
 await act(async()=>activity().props.onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){stopped=true;}}));
 assert.equal(stopped,true);
 assert.equal(activityTrigger().props['aria-expanded'],false);
 assert.equal(prefsPanel().props.inert,false);

 for(const [locale,theme,checked,role] of [
  ['en','light','Light','Admin'],['vi','light','Sáng','Quản trị viên'],['en','dark','Dark','Admin'],['vi','dark','Tối','Quản trị viên'],
 ]){
  await act(async()=>{h.browser.setGaryHomeTheme(theme);h.site.setLanguage(locale);});
  const selectedLabels=prefsPanel().findAllByProps({role:'radio','aria-checked':true}).flatMap(button=>button.children.filter(child=>typeof child==='string'));
  assert.ok(selectedLabels.includes(checked),`${locale} ${theme}`);
  assert.equal(activityTrigger().findByProps({className:'notification-trigger-label'}).children.join(''),locale==='vi'?'Thông báo':'Notifications');
  assert.equal(account().findByProps({className:'staff-account-email'}).children.join(''),h.site.user.email);
  assert.equal(account().findByProps({className:'staff-account-role'}).children.join(''),role);
  assert.ok(account().findByProps({className:'header-account-avatar'}));
  assert.ok(account().findAllByType('svg').some(icon=>icon.props.className?.includes('chevron-right')));
 }
 assert.equal(title(),'Tin đăng');
 await act(async()=>{activityTrigger().props.onClick();await delay(5);});
 const mark=activity().findAllByType('button').find(button=>button.children.includes('Đánh dấu đã đọc'));
 await act(async()=>{mark.props.onClick();await delay(5);});
 assert.equal(prefsTrigger().findAllByProps({className:'site-preferences-unread'}).length,0);
 assert.equal(activityTrigger().findAllByProps({className:'notification-count'}).length,0);
 await act(async()=>activity().findByProps({'data-unread':false}).props.onClick());
 assert.equal(title(),'Cuộc trao đổi');
 assert.equal(prefsPanel().props.inert,true);
 await act(async()=>header().findByProps({className:'admin-navigation-toggle'}).props.onClick());
 assert.equal(root.findByProps({id:'staff-sidebar'}).props.inert,false);
 await act(async()=>{account().props.onClick();await delay(5);});
 assert.equal(account().props['aria-expanded'],true);
 const beforeResize=reads();
 await act(async()=>{h.browser.innerWidth=900;h.browser.dispatchEvent(new Event('resize'));});
 assert.ok(header().findByProps({className:'back-navigation'}));
 assert.ok(header().findByProps({className:'studio-notifications'}));
 assert.equal(prefsPanel().findAllByProps({className:'icon-button studio-notification-trigger'}).length,0);
 assert.equal(reads(),beforeResize,'moving activity between layouts keeps its existing data subscription');
});

test('listing header shows the saved code and exposes both full titles without altering the draft',async t=>{
 const h=await harness(t,{role:'admin',width:390});
 const original=fixture.properties.find(row=>row.status==='published'&&row.listing_code&&row.title_en&&row.title_vi);
 const row=h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('a').some(link=>link.children.includes(original.title_en)));
 await act(async()=>row.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const root=h.renderer.root,form=root.findByProps({className:'editor-form'}),copy=[];
 h.network.clipboard={writeText:async value=>copy.push(value)};
 const trigger=()=>root.findByProps({className:'icon-button listing-editor-tools-toggle'});
 assert.equal(root.findByProps({className:'listing-editor-code'}).findByType('b').children.join(''),original.listing_code);
 await act(async()=>trigger().props.onClick());
 assert.equal(trigger().props['aria-expanded'],true);
 const tools=()=>root.findByProps({className:'listing-title-inspector'});
 assert.equal(tools().findByType('textarea').props.value,original.title_en);
 await act(async()=>tools().findByProps({className:'listing-copy-button'}).props.onClick());
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(tools().findByType('textarea').props.value,original.title_vi);
 await act(async()=>tools().findByProps({className:'listing-copy-button'}).props.onClick());
 assert.deepEqual(copy,[original.title_en,original.title_vi]);
 assert.equal(trigger().props['aria-label'],'Thao tác khác');
 const draft=form.findAllByType('input').find(node=>node.props.value===original.title_en);
 const pendingTitle='Lake view · '.repeat(14)+'Unpublished changes';
 await act(async()=>draft.props.onChange({target:{value:pendingTitle}}));
 await act(async()=>h.site.setLanguage('en'));
 assert.equal(tools().findByType('textarea').props.value,pendingTitle);
 await act(async()=>trigger().props.onClick());
 assert.equal(trigger().props['aria-expanded'],false);
 assert.equal(root.findByProps({className:'editor-form'}),form);
 assert.equal(draft.props.value,pendingTitle);
 assert.equal(h.backend.calls.filter(call=>call.table==='properties').length,0);
});

test('new listing URLs follow the final title, remain stable through translation and save without URL entry',async t=>{
 let selected=0;
 const h=await harness(t,{createNodeMock:node=>node.props.name==='listing_url'?{focus(){},select(){selected++;}}:null});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),url=()=>form().findByProps({name:'listing_url'});
 const field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 for(const label of ['Property title · English','Property title · Vietnamese'])assert.equal(field(label).parent.parent,form());
 assert.equal(url().props.readOnly,true);assert.notEqual(url().props.required,true);assert.equal(url().props.onChange,undefined);
 assert.equal(form().findAllByProps({name:'slug'}).length,0);assert.equal(form().findAllByProps({role:'alert'}).length,0);
 await act(async()=>field('Property title · English').props.onChange({target:{value:'3 Bedroom Apartment — PETS ALLOWED / LAKE VIEW'}}));
 assert.equal(url().props.value,'https://www.garyhome.vn/homes/3-bedroom-apartment-pets-allowed-lake-view');
 await act(async()=>field('Property title · English').props.onChange({target:{value:'3 Bedroom Apartment in Tay Ho — PETS ALLOWED / LAKE VIEW'}}));
 await act(async()=>field('Property title · Vietnamese').props.onChange({target:{value:'Căn hộ 3 phòng ngủ Tây Hồ — Cho phép thú cưng'}}));
 await act(async()=>field('Public location / street').props.onChange({target:{value:'Tây Hồ'}}));
 const finalUrl='https://www.garyhome.vn/homes/3-bedroom-apartment-in-tay-ho-pets-allowed-lake-view',sameInput=url();
 const copies=[];h.network.clipboard={writeText:async value=>copies.push(value)};
 await act(async()=>{form().findByProps({className:'listing-copy-button'}).props.onClick();});
 assert.deepEqual(copies,[finalUrl]);
 assert.equal(url().props.value,finalUrl);await act(async()=>h.site.setLanguage('vi'));
 assert.equal(url(),sameInput);assert.equal(url().props.value,finalUrl);assert.match(JSON.stringify(h.renderer.toJSON()),/Căn hộ 3 phòng ngủ Tây Hồ/);
 h.network.clipboard.writeText=async()=>{throw Error('Clipboard unavailable');};
 await act(async()=>{form().findByProps({className:'listing-copy-button'}).props.onClick();});
 assert.equal(selected,1);
 assert.match(form().findByProps({className:'listing-copy-feedback'}).children.join(''),/Đã chọn/);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 const saved=h.backend.calls.find(call=>call.table==='properties');assert.equal(saved.method,'insert');
 assert.equal(saved.payload.slug,'3-bedroom-apartment-in-tay-ho-pets-allowed-lake-view');assert.equal(saved.payload.title_en,'3 Bedroom Apartment in Tay Ho — PETS ALLOWED / LAKE VIEW');
});

test('automatic listing URLs use Vietnamese when English is blank and choose an available suffix',async t=>{
 const h=await harness(t),occupied={...fixture.properties[0],id:'already-used-title-url',slug:'can-ho-dep-o-tay-ho',title_en:'Another listing'};
 h.backend.rows.properties=[...structuredClone(fixture.properties),occupied];await act(async()=>h.site.setContent(previous=>({...previous,properties:[...previous.properties,occupied]})));
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const addListing=h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing'));
 assert.equal(addListing.props.type,'button');
 assert.equal(addListing.props['data-auto-animate'],true);
 assert.match(addListing.props.className,/\bspecular-button\b/);
 assert.equal(addListing.props.disabled,false);
 await act(async()=>addListing.props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),url=()=>form().findByProps({name:'listing_url'});
 const field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 await act(async()=>field('Property title · Vietnamese').props.onChange({target:{value:'Căn hộ đẹp ở Tây Hồ'}}));
 assert.equal(url().props.value,'https://www.garyhome.vn/homes/can-ho-dep-o-tay-ho-2');
 await act(async()=>field('Property title · English').props.onChange({target:{value:'Can ho dep o Tay Ho'}}));
 await act(async()=>field('Public location / street').props.onChange({target:{value:'Tây Hồ'}}));
 assert.equal(url().props.value,'https://www.garyhome.vn/homes/can-ho-dep-o-tay-ho-2');
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 assert.equal(h.backend.calls.find(call=>call.table==='properties').payload.slug,'can-ho-dep-o-tay-ho-2');
});

test('published listing title edits preserve the existing URL while never-published drafts follow their final title',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const original=fixture.properties[0],row=title=>h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('strong').some(strong=>strong.children.includes(title)||strong.findAllByType('a').some(link=>link.children.includes(title))));
 await act(async()=>row(original.title_en).findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),url=()=>form().findByProps({name:'listing_url'});
 const field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 assert.equal(url().props.readOnly,true);assert.equal(url().props.value,'https://www.garyhome.vn/homes/'+original.slug);
 await act(async()=>field('Property title · English').props.onChange({target:{value:'Updated published title with PETS ALLOWED and LAKE VIEW'}}));
 await act(async()=>h.site.setLanguage('vi'));assert.equal(url().props.value,'https://www.garyhome.vn/homes/'+original.slug);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 assert.equal(h.backend.calls.filter(call=>call.table==='properties').at(-1).payload.slug,original.slug);
 await act(async()=>h.site.setLanguage('en'));
 const draft={...original,id:'never-published-url-draft',listing_code:'GH-900002',status:'draft',published_at:null,slug:'old-manually-entered-draft-url',title_en:'Unpublished draft title',images:[...original.images]};
 h.backend.rows.properties=[...structuredClone(fixture.properties),draft];await act(async()=>h.site.setContent(previous=>({...previous,properties:[...previous.properties,draft]})));
 await act(async()=>row(draft.title_en).findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 await act(async()=>field('Property title · English').props.onChange({target:{value:'Final draft title — LAKE VIEW'}}));
 assert.equal(url().props.value,'https://www.garyhome.vn/homes/final-draft-title-lake-view');
 const publication=form().findAllByType('label').find(node=>node.children.includes('Publication status')).findAll(node=>typeof node.props.onValueChange==='function')[0];
 await act(async()=>publication.props.onValueChange('published'));assert.equal(url().props.value,'https://www.garyhome.vn/homes/final-draft-title-lake-view');
 const publish=form().findByProps({'data-hold-to-confirm':'publish'});
 assert.equal(publish.props['data-button-variant'],'publish');
 await act(async()=>{await publish.parent.props.onHold({form:{reportValidity:()=>true}});await delay(10);});
 assert.equal(h.backend.calls.filter(call=>call.table==='properties').at(-1).payload.slug,'final-draft-title-lake-view');
});

test('a listing with a leftover video link shows no player, and saving never sends the link',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const original=fixture.properties[0],uid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',video=`https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/listing-videos/${uid}/${uid}/${uid}.mp4`;
 h.backend.rows.properties=structuredClone(fixture.properties).map(row=>row.id===original.id?{...row,video_url:video}:row);
 const forms=()=>h.renderer.root.findAllByProps({className:'editor-form'}),form=()=>forms()[0];
 await act(async()=>h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('strong').some(strong=>strong.children.includes(original.title_en)||strong.findAllByType('a').some(link=>link.children.includes(original.title_en)))).findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 assert.equal(form().findAllByType('video').length,0);assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/video|\.mp4/i);
 const pickers=form().findAllByProps({type:'file'});assert.ok(pickers.length>0);
 for(const picker of pickers)assert.doesNotMatch(picker.props.accept,/video|mp4/i);
 await act(async()=>form().findAllByType('label').find(node=>node.children.includes('Property title · English')).findByType('input').props.onChange({target:{value:'Edited after its video was deleted'}}));
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 const saved=h.backend.calls.filter(call=>call.table==='properties').at(-1).payload;
 assert.equal(saved.title_en,'Edited after its video was deleted');assert.equal(Object.hasOwn(saved,'video_url'),false);
 assert.deepEqual(saved.images,original.images);assert.equal(forms().length,0,'the save was confirmed and the editor closed');
});

for(const [name,before,after] of [['kept','tour','tour'],['had just removed','tour',null]])test(`a draft saved while it ${name} a video can still be reopened and saved`,async t=>{
 const h=await harness(t),original=fixture.properties[0],uid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const link=value=>value&&`https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/listing-videos/${uid}/${uid}/${uid}.mp4`;
 const photos={images:original.images,image_filenames:{},image_metadata:{}},key='00000000-0000-4000-8000-000000000077';
 h.backend.rows.properties=structuredClone(fixture.properties).map(row=>row.id===original.id?{...row,video_url:link('tour')}:row);
 const baseVersion=h.backend.rows.properties.find(row=>row.id===original.id).updated_at;
 h.backend.galleryCheckpoints=new Map([['owner:'+key,{key,listingId:original.id,baseVersion,baseGallery:{...photos,video_url:link(before)},gallery:{...photos,video_url:link(after)},
  draft:{...original,...photos,updated_at:baseVersion,title_en:'Drafted before the videos went',video_url:link(after)},pending:[],title:'Drafted before the videos went',savedAt:Date.now()}]]);
 await h.emit(null);await h.emit(authSession('owner'));
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const forms=()=>h.renderer.root.findAllByProps({className:'editor-form'});
 await act(async()=>{h.renderer.root.findAllByProps({className:'storage-label-full'}).find(node=>node.children.includes('Continue editing')).parent.props.onClick();await delay(10);});
 assert.equal(forms().length,1);assert.equal(forms()[0].findAllByType('video').length,0);
 await act(async()=>{forms()[0].props.onSubmit({preventDefault(){}});await delay(10);});
 const saved=h.backend.calls.filter(call=>call.table==='properties').at(-1).payload;
 assert.equal(saved.title_en,'Drafted before the videos went');assert.equal(Object.hasOwn(saved,'video_url'),false);
 assert.equal(forms().length,0,'the save was confirmed and the editor closed');
});

test('automatic listing URL saving avoids a database title collision absent from the local list',async t=>{
 const h=await harness(t),occupied={...fixture.properties[0],id:'server-only-url-collision',slug:'stale-database-title'};
 h.backend.rows.properties=[...structuredClone(fixture.properties),occupied];
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 for(const [label,value] of [['Property title · English','Stale database title'],['Property title · Vietnamese','Tiêu đề mới'],['Public location / street','Tây Hồ']])await act(async()=>field(label).props.onChange({target:{value}}));
 assert.equal(form().findByProps({name:'listing_url'}).props.value,'https://www.garyhome.vn/homes/stale-database-title');
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 assert.equal(h.backend.calls.find(call=>call.table==='properties').payload.slug,'stale-database-title-2');
});

test('a concurrent automatic URL collision retries with a suffix and saves one listing',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 for(const [label,value] of [['Property title · English','Concurrent title URL'],['Property title · Vietnamese','Tiêu đề đồng thời'],['Public location / street','Tây Hồ']])await act(async()=>field(label).props.onChange({target:{value}}));
 h.backend.writeErrors.set('properties',[{code:'23505',message:'duplicate key value violates unique constraint "properties_slug_key"',details:'Key (slug)=(concurrent-title-url) already exists.'}]);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 const writes=h.backend.calls.filter(call=>call.table==='properties');assert.equal(writes.length,2);assert.deepEqual(writes.map(call=>call.payload.slug),['concurrent-title-url','concurrent-title-url-2']);
 assert.equal(writes[0].payload.id,writes[1].payload.id);assert.equal(h.site.content.properties.filter(row=>row.title_en==='Concurrent title URL').length,1);assert.equal(h.site.content.properties.find(row=>row.title_en==='Concurrent title URL').slug,'concurrent-title-url-2');
});

test('a new automatic listing URL does not retry a listing ID uniqueness failure',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 for(const [label,value] of [['Property title · English','Listing ID conflict home'],['Property title · Vietnamese','Tin đăng trùng mã'],['Public location / street','Tây Hồ']])await act(async()=>field(label).props.onChange({target:{value}}));
 await act(async()=>form().findByProps({name:'listing_code'}).props.onChange({target:{value:'GH-999888'}}));
 h.backend.writeErrors.set('properties',{code:'23505',message:'duplicate key value violates unique constraint "properties_listing_code_key"'});
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 assert.equal(h.backend.calls.filter(call=>call.table==='properties').length,1);assert.equal(field('Property title · English').props.value,'Listing ID conflict home');
 assert.match(JSON.stringify(form().findAllByProps({role:'alert'}).map(node=>node.children)),/already in use/);
 assert.equal(form().findByProps({name:'listing_url'}).props.value,'https://www.garyhome.vn/homes/listing-id-conflict-home');
});

test('a title edited during first publication keeps its draft and the URL assigned by the completed save',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 for(const [label,value] of [['Property title · English','First published title'],['Property title · Vietnamese','Tiêu đề tin đăng'],['Public location / street','Tây Hồ']])await act(async()=>field(label).props.onChange({target:{value}}));
 await act(async()=>form().findByProps({'aria-label':'External photo URL'}).props.onChange({target:{value:'https://example.invalid/cover.jpg'}}));
 await act(async()=>form().findByProps({className:'image-url-input'}).findByType('button').props.onClick());
 const publication=form().findAllByType('label').find(node=>node.children.includes('Publication status')).findAll(node=>typeof node.props.onValueChange==='function')[0];
 await act(async()=>publication.props.onValueChange('published'));
 const pending=deferred();h.backend.writes.set('properties',pending);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(h.backend.calls.some(call=>call.table==='properties'),false,'Submitting the form cannot publish without a hold');
 await act(async()=>{void hold(form(),'publish');await delay(5);});
 const submitted=h.backend.calls.find(call=>call.table==='properties').payload;assert.equal(submitted.slug,'first-published-title');
 await act(async()=>field('Property title · English').props.onChange({target:{value:'Edited after publish click'}}));
 await act(async()=>{pending.resolve({data:{...submitted,listing_code:'GH-900001',updated_at:'2026-11-06T10:00:00.123456Z'},error:null});await delay(10);});
 assert.equal(field('Property title · English').props.value,'Edited after publish click');
 assert.equal(form().findByProps({name:'listing_url'}).props.value,'https://www.garyhome.vn/homes/first-published-title');
 h.backend.writes.delete('properties');await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 const saved=h.backend.calls.filter(call=>call.table==='properties').at(-1).payload;assert.equal(saved.slug,'first-published-title');assert.equal(saved.title_en,'Edited after publish click');
});

test('new listing price ranges survive translation, save both bounds and reopen for editing',async t=>{
 const h=await harness(t);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'});
 assert.equal(form().props['data-listing-form'],true);
 const keyLabels=form().findAllByProps({className:'listing-key-field'});
 for(const label of ['Neighbourhood','Property type','Public location / street','Publication status','Availability']){
  assert.ok(keyLabels.some(node=>node.children.includes(label)),`${label} is emphasized`);
 }
 for(const [label,value] of [['Property title · English','Price range home'],['Property title · Vietnamese','Căn hộ khoảng giá'],['Public location / street','Tây Hồ']]){
  await act(async()=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input').props.onChange({target:{value}}));
 }
 const input=name=>form().findByProps({name});
 assert.equal(input('price').props.value,'');assert.equal(input('price_max').props.value,'');
 await act(async()=>input('price').props.onChange({target:{value:'600'}}));
 await act(async()=>input('price_max').props.onChange({target:{value:'800'}}));
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(input('price').props.value,600);assert.equal(input('price_max').props.value,800);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Khoảng giá · USD/);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 const saved=h.backend.calls.find(call=>call.table==='properties');assert.equal(saved.method,'insert');assert.equal(saved.payload.price,600);assert.equal(saved.payload.price_max,800);assert.equal(saved.payload.author_id,'owner');assert.equal(h.site.content.authors.find(row=>row.id==='owner').staff_user_id,'owner');
 assert.equal(h.site.content.properties.find(row=>row.slug==='price-range-home').price_max,800);
 await act(async()=>h.site.setLanguage('en'));
 const row=()=>h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('strong').some(item=>item.children.includes('Price range home')||item.findAllByType('a').some(link=>link.children.includes('Price range home'))));
 assert.ok(row().findAllByType('td').some(node=>node.children.includes('$600–$800')));
 await act(async()=>row().findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 assert.equal(input('price').props.value,600);assert.equal(input('price_max').props.value,800);
 // Clearing only the upper bound saves a fixed price; clearing both saves price on request.
 for(const price of [600,null]){
  await act(async()=>input('price_max').props.onChange({target:{value:''}}));
  await act(async()=>input('price').props.onChange({target:{value:price===null?'':String(price)}}));
  await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
  const write=h.backend.calls.filter(call=>call.table==='properties').at(-1);assert.equal(write.method,'update');assert.equal(write.payload.price,price);assert.equal(write.payload.price_max,null);
  await act(async()=>row().findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 }
});

test('the listing editor blocks reversed and upper-only ranges before any database write',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),input=name=>form().findByProps({name});
 await act(async()=>input('price').props.onChange({target:{value:'900'}}));
 await act(async()=>input('price_max').props.onChange({target:{value:'800'}}));
 assert.equal(input('price_max').props.min,900);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(h.backend.calls.filter(call=>call.table==='properties').length,0);assert.match(JSON.stringify(h.renderer.toJSON()),/To price must be equal/);
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Giá Đến phải lớn hơn/);
 await act(async()=>input('price').props.onChange({target:{value:''}}));assert.equal(input('price').props.required,true);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(h.backend.calls.filter(call=>call.table==='properties').length,0);assert.match(JSON.stringify(h.renderer.toJSON()),/Nhập giá Từ trước/);
});

test('staff can save VND-only or dual quotes and retain both currencies through language changes',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const edit=()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick();await act(async()=>edit());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),input=name=>form().findByProps({name});
 for(const [name,value] of [['price',''],['price_max',''],['price_vnd','15000000'],['price_vnd_max','20000000']])await act(async()=>input(name).props.onChange({target:{value}}));
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Khoảng giá · VND/);assert.equal(input('price_vnd').props.value,15000000);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 let write=h.backend.calls.filter(call=>call.table==='properties').at(-1);assert.equal(write.payload.price,null);assert.equal(write.payload.price_vnd,15000000);assert.equal(write.payload.price_vnd_max,20000000);
 await act(async()=>h.site.setLanguage('en'));await act(async()=>edit());
 await act(async()=>input('price').props.onChange({target:{value:'600'}}));await act(async()=>input('price_max').props.onChange({target:{value:'800'}}));
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 write=h.backend.calls.filter(call=>call.table==='properties').at(-1);assert.equal(write.payload.price,600);assert.equal(write.payload.price_vnd,15000000);
});

test('visitor currency choices persist, prefer entered prices and mark converted amounts',async t=>{
 const property={...fixture.properties[0],price:600,price_max:800,price_vnd:16000000,price_vnd_max:21000000,updated_at:new Date().toISOString()};
 const h=await harness(t,{guest:true,page:'property',propertyPage:property,storage:{'gary-currency':'VND'}});
 const prices=()=>h.renderer.root.findAllByType('strong').flatMap(node=>node.children.filter(value=>typeof value==='string'));
 assert.equal(h.site.currency,'VND');assert.ok(prices().includes('16,000,000–21,000,000 ₫'));
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('USD')).props.onClick());
 assert.equal(h.stored.get('gary-currency'),'USD');assert.match(h.page.cookie,/gary-currency=USD/);assert.ok(prices().includes('$600–$800'));
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.site.currency,'USD');
 await act(async()=>h.site.setContent(content=>({...content,properties:content.properties.map(row=>row.id===property.id?{...row,price:null,price_max:null}:row)})));
 assert.ok(prices().includes('≈ $640–$840'));
});

test('an unavailable exchange rate shows the entered currency clearly and keeps the chosen preference',async t=>{
 const property={...fixture.properties[0],price:null,price_vnd:15000000,updated_at:new Date().toISOString()};
 const h=await harness(t,{guest:true,page:'property',propertyPage:property,exchangeRate:null});
 assert.equal(h.site.currency,'USD');assert.ok(h.renderer.root.findAllByType('strong').some(node=>node.children.includes('15,000,000 ₫')));
 assert.match(JSON.stringify(h.renderer.toJSON()),/entered price/);assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/≈ 15/);
});

test('Vinhomes detail prices follow currency choices, retain original quotes and translate without changing amounts',async t=>{
 const h=await harness(t,{guest:true,page:'vinhomes',path:'/vinhomes'});
 const prices=()=>h.renderer.root.findAllByProps({className:'vinhomes-project-enquiry'}).map(node=>node.findByType('strong').children.join(''));
 assert.deepEqual(prices(),['≈ $840','≈ $1,160','≈ $420']);
 await act(async()=>h.site.setCurrency('VND'));assert.deepEqual(prices(),['21,000,000 ₫','29,000,000 ₫','10,500,000 ₫']);assert.equal(h.stored.get('gary-currency'),'VND');
 await act(async()=>h.site.setLanguage('vi'));assert.deepEqual(prices(),['21.000.000 ₫','29.000.000 ₫','10.500.000 ₫']);assert.equal(h.site.currency,'VND');
 await act(async()=>h.site.setCurrency('USD'));assert.deepEqual(prices(),['≈ $840','≈ $1.160','≈ $420']);
});

test('Vinhomes retains its entered VND prices and labels the fallback during an exchange-rate outage',async t=>{
 const h=await harness(t,{guest:true,page:'vinhomes',path:'/vinhomes',exchangeRate:null});
 const prices=()=>h.renderer.root.findAllByProps({className:'vinhomes-project-enquiry'}).map(node=>node.findByType('strong').children.join(''));
 assert.equal(h.site.currency,'USD');assert.deepEqual(prices(),['21,000,000 ₫','29,000,000 ₫','10,500,000 ₫']);assert.equal(h.renderer.root.findAllByProps({className:'price-currency-fallback'}).length,3);
 await act(async()=>h.site.setCurrency('VND'));assert.equal(h.renderer.root.findAllByProps({className:'price-currency-fallback'}).length,0);assert.deepEqual(prices(),['21,000,000 ₫','29,000,000 ₫','10,500,000 ₫']);
});

test('homepage frost precedes the hotline and removes both edges on switch-off or navigation, and the music button follows the switch on every page',async t=>{
 const h=await harness(t,{guest:true,page:'header',path:'/vi',storage:{'gary-home-festive-motion':'off'}});
 const header=()=>h.renderer.root.findByType('header'),songs=()=>header().findAllByType('audio'),buttons=()=>header().findAllByProps({className:'music-button'}).map(node=>node.type);
 function check(enabled){
  const rows=header().findAllByType('div',{deep:false}).map(row=>row.props.className);
  assert.deepEqual(rows,enabled?['home-fern-band','top-strip','header-nav']:['top-strip','header-nav']);
  assert.equal(header().findAllByProps({className:'home-fern-frost'}).length,enabled?2:0);
  if(enabled){
   const band=header().findByProps({className:'home-fern-band'});
   assert.equal(band.props['aria-hidden'],'true');
   assert.equal(band.findByProps({'data-edge':'upper'}).type,'canvas');
   assert.equal(band.findByType('body-portal').findByType('canvas').props['data-edge'],'lower');
  }
 }
 check(false);
 assert.deepEqual(buttons(),[],'no button and no space');
 for(const value of ['on','off','on']){
  h.stored.set('gary-home-festive-motion',value);
  await act(async()=>h.browser.dispatchEvent(new Event('gary-home:festive-motion')));
  check(value==='on');
  assert.deepEqual(buttons(),value==='on'?['button']:[]);assert.equal(songs().length,buttons().length);
 }
 const [song]=songs();
 await h.navigate('/en/homes');
 check(false);
 assert.deepEqual(buttons(),['button']);assert.equal(songs()[0],song,'the song goes on between pages');
 await h.navigate('/en');
 check(true);
});

for(const night of [false,true])test(`the homepage starts with the ${night?'evening':'daytime'} photo and leaves the hidden one until it is needed`,async t=>{
 const h=await harness(t,{guest:true,page:'home',night});
 const loading=name=>h.renderer.root.findAllByType('img').find(img=>img.props.className?.includes('home-hero-photo-'+name)).props.loading;
 assert.deepEqual([loading('light'),loading('dark')],night?['lazy','eager']:['eager','lazy']);
});

test('homepage Xmas keeps the strand through a reversal and clears the seasonal layout after exit',async t=>{
 const h=await harness(t,{guest:true,page:'home',seasonalSlots:true,storage:{'gary-home-festive-motion':'off'}});
 const hero=()=>h.renderer.root.findAllByType('section').find(section=>section.props.className?.split(' ').includes('hero'));
 const check=(lights,photo)=>{
  assert.equal(hero().props.className.includes('hero-with-string-lights'),lights);
  assert.equal(hero().findByProps({className:'hero-photo-label'}).props['data-xmas'],photo?'on':'off');
  assert.equal(hero().findAllByType('seasonal-slot').length,Number(lights)+Number(photo));
  assert.equal(hero().findAllByType('img').filter(img=>img.props.className?.includes('home-hero-photo-')).length,2);
  assert.equal(hero().findAllByType('h1').length,1);
 };
 const strand=()=>hero().findAllByType('seasonal-slot').find(slot=>slot.props.retainStrand);
 async function set(value){
  h.stored.set('gary-home-festive-motion',value);
  await act(async()=>h.browser.dispatchEvent(new Event('gary-home:festive-motion')));
 }
 const badge=()=>hero().findByProps({className:'hero-photo-label'}).children.at(-1);
 check(false,false);
 assert.equal(badge(),'A LITTLE PIECE OF HANOI');
 await set('on');
 check(true,true);
 const initialStrand=strand();
 await act(async()=>initialStrand.props.retainStrand(true));
 await set('off');
 check(true,false);
 assert.equal(strand().props.enabled,false);
 await set('on');
 check(true,true);
 assert.equal(strand(),initialStrand);
 assert.equal(strand().props.enabled,true);
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(badge(),'MỘT GÓC NHỎ HÀ NỘI');
 await set('off');
 check(true,false);
 await act(async()=>strand().props.retainStrand(false));
 check(false,false);
});

test('homepage snow keeps one accessible greeting and an independent bilingual neon switch without WebGL',async t=>{
 const h=await harness(t,{guest:true,page:'seasonal-photo',path:'/'});
 const photo=()=>h.renderer.root.findByProps({className:'hero-photo hero-photo-snow'});
 const toggle=()=>photo().findByType('button');
 assert.equal(photo().findByType('canvas').props['aria-hidden'],'true');
 assert.equal(photo().findByProps({className:'hero-neon-message'}).children.join(''),'Merry Xmas');
 assert.equal(photo().props['data-neon'],'on');
 assert.equal(toggle().props['aria-pressed'],true);
 assert.equal(toggle().props.title,'Off');
 assert.equal(toggle().props['aria-label'],'Merry Xmas neon glow');
 await act(async()=>toggle().props.onClick());
 assert.equal(photo().props['data-neon'],'off');
 assert.equal(toggle().props['aria-pressed'],false);
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(toggle().props.title,'Bật');
 assert.equal(toggle().props['aria-label'],'Đèn neon Merry Xmas');
 await act(async()=>toggle().props.onClick());
 assert.equal(photo().props['data-neon'],'on');
 assert.equal(toggle().props['aria-pressed'],true);
 assert.equal(toggle().props.title,'Tắt');
});

test('homepage Vinhomes prices and budget presets follow the saved currency and submit matching units',async t=>{
 const h=await harness(t,{guest:true,page:'home',path:'/',storage:{'gary-currency':'VND'}});
 const prices=()=>h.renderer.root.findAllByProps({className:'vinhomes-rent'}).map(node=>node.findByType('strong').children.join(''));
 const form=()=>h.renderer.root.findByProps({className:'rental-search-form'});
 const preset=()=>form().findByProps({className:'rental-budget'}).findAllByType('button')[0];
 async function submitBudget(currency,max){
  const fields=Object.fromEntries(form().findAllByType('input').filter(node=>['currency','min','max'].includes(node.props.name)).map(({props})=>[props.name,props.value]));
  assert.deepEqual(fields,{currency,min:'',max});
  await act(async()=>form().props.onSubmit({preventDefault(){},currentTarget:{fields}}));
  const destination=new URL(h.backend.navigation.at(-1),h.browser.location);
  assert.equal(destination.pathname,'/en/homes');
  assert.deepEqual(Object.fromEntries(destination.searchParams),{currency,max});
 }
 assert.deepEqual(prices(),['21,000,000 ₫','29,000,000 ₫','10,500,000 ₫']);
 assert.equal(preset().children.join(''),'Up to 15M');
 await act(async()=>preset().props.onClick());
 assert.equal(preset().props['aria-pressed'],true);
 await submitBudget('VND','15000000');
 await act(async()=>h.renderer.root.findAllByType('div').find(node=>node.props.className?.split(' ').includes('vinhomes-currency-choice')).findAllByType('button').find(node=>node.children.includes('USD')).props.onClick());
 assert.deepEqual(prices(),['≈ $840','≈ $1,160','≈ $420']);
 assert.equal(h.site.currency,'USD');
 assert.equal(preset().children.join(''),'Up to $600');
 assert.equal(preset().props['aria-pressed'],true);
 await submitBudget('USD','600');
 await act(async()=>preset().props.onClick());
 assert.equal(preset().props['aria-pressed'],false);
 assert.equal(form().findByProps({name:'max'}).props.value,'');
});

test('currency changes convert budget bounds without changing their meaning or the submitted currency',async t=>{
 const h=await harness(t,{guest:true,page:'homes',url:'https://gary.example/homes?min=600&max=800',storage:{'gary-currency':'VND'}});
 const input=name=>h.renderer.root.findAllByType('input').find(node=>node.props.name===name);
 assert.equal(input('min').props.value,'15000000');assert.equal(input('max').props.value,'20000000');assert.equal(input('currency').props.value,'VND');
 await act(async()=>h.site.setCurrency('USD'));assert.equal(input('min').props.value,'600');
 await act(async()=>input('min').props.onChange({target:{value:'650'}}));await act(async()=>h.site.setCurrency('VND'));
 assert.equal(input('min').props.value,'16250000');assert.equal(input('max').props.value,'20000000');
 const event=new Event('storage');Object.assign(event,{key:'gary-currency',newValue:'USD'});await act(async()=>h.browser.dispatchEvent(event));assert.equal(h.site.currency,'USD');assert.equal(input('min').props.value,'650');
});

test('editable listing IDs reject local duplicates and preserve drafts after a concurrent database collision',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),id=()=>form().findByProps({name:'listing_code'});
 await act(async()=>id().props.onChange({target:{value:fixture.properties[1].listing_code}}));assert.equal(id().props['aria-invalid'],true);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});assert.equal(h.backend.calls.filter(call=>call.table==='properties').length,0);
 await act(async()=>id().props.onChange({target:{value:'gh 888'}}));await act(async()=>id().props.onBlur());assert.equal(id().props.value,'GH-888');
 h.backend.writeErrors.set('properties',{code:'23505',message:'duplicate key value violates unique constraint "properties_listing_code_key"'});
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(id().props.value,'GH-888');assert.match(JSON.stringify(h.renderer.toJSON()),/already in use/);
 const write=h.backend.calls.find(call=>call.table==='properties');assert.equal(write.filters.updated_at,fixture.properties[0].updated_at);
 h.backend.writeErrors.clear();await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});assert.equal(h.site.content.properties[0].listing_code,'GH-888');
});

test('listing ID availability checks include current database drafts absent from a stale local list',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 h.backend.rows.properties=[...structuredClone(fixture.properties),{...fixture.properties[0],id:'other-draft',listing_code:'GH-888',status:'draft'}];
 const id=()=>h.renderer.root.findByProps({name:'listing_code'});await act(async()=>id().props.onChange({target:{value:'GH-888'}}));
 await act(async()=>{await delay(450);});assert.equal(id().props['aria-invalid'],true);assert.match(JSON.stringify(h.renderer.toJSON()),/already in use/);
});

test('a stale save keeps the draft and refreshes the saved version for reopening',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const edit=()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick();await act(async()=>edit());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),title=()=>form().findAllByType('input').find(node=>node.props.maxLength===200);
 await act(async()=>title().props.onChange({target:{value:'My unsaved draft'}}));
 h.backend.rows.properties=structuredClone(fixture.properties);h.backend.rows.properties[0]={...h.backend.rows.properties[0],title_en:'Saved by another editor',updated_at:new Date().toISOString()};
 h.backend.writeErrors.set('properties',{code:'PGRST116',message:'No matching version'});
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(title().props.value,'My unsaved draft');assert.equal(h.site.content.properties[0].title_en,'Saved by another editor');assert.match(JSON.stringify(h.renderer.toJSON()),/listing changed or no longer exists.*edits are still open/);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Close editor'}).props.onClick());await act(async()=>edit());assert.equal(title().props.value,'Saved by another editor');
});

test('a slow save preserves newer edits while advancing their version for the next save',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),title=()=>form().findAllByType('input').find(node=>node.props.maxLength===200);
 const pending=deferred();h.backend.writes.set('properties',pending);
 await act(async()=>title().props.onChange({target:{value:'Submitted title'}}));await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 const submitted=h.backend.calls.find(call=>call.table==='properties').payload,stamp=new Date(Date.now()+1000).toISOString();
 await act(async()=>title().props.onChange({target:{value:'Typed while saving'}}));await act(async()=>{pending.resolve({data:{...submitted,updated_at:stamp},error:null});await delay(5);});
 assert.equal(title().props.value,'Typed while saving');h.backend.writes.delete('properties');
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 const second=h.backend.calls.filter(call=>call.table==='properties').at(-1);assert.equal(second.filters.updated_at,stamp);assert.equal(second.payload.title_en,'Typed while saving');
});

test('customer profile drafts survive idle recovery and language changes without editor access',async t=>{
 const h=await harness(t,{customer:true});
 const button=label=>h.renderer.root.findAllByType('button').find(node=>node.children.includes(label));
 await act(async()=>{button('My details').props.onClick();});
 const name=()=>h.renderer.root.findAllByType('input').find(node=>node.props.autoComplete==='name');
 await act(async()=>{name().props.onChange({target:{value:'My unsaved customer name'}});});
 await h.emit(authSession('customer'));
 await act(async()=>{h.network.onLine=false;h.browser.dispatchEvent(new Event('offline'));});
 assert.equal(name().props.value,'My unsaved customer name');assert.equal(h.site.editor,false);
 await act(async()=>{h.network.onLine=true;h.browser.dispatchEvent(new Event('online'));await delay(10);h.site.setLanguage('vi');});
 assert.equal(h.site.sessionPhase,'ready');assert.equal(name().props.value,'My unsaved customer name');
 assert.match(JSON.stringify(h.renderer.toJSON()),/Thông tin của tôi/);
});

test('a customer write remains bound to its authenticated identity',async t=>{
 const h=await harness(t,{customer:true}),pending=deferred();let writing;
 await act(async()=>{writing=h.site.accountTask((_db,_signal,id)=>{assert.equal(id,'customer');return pending.promise;}).then(()=>null,error=>error);await delay(5);});
 await h.emit(authSession('different-customer'));pending.resolve({data:'old-result'});
 let error;await act(async()=>{error=await writing;});assert.match(error.message,/account changed/);assert.equal(h.site.user.id,'different-customer');
});

test('switching accounts during customer session recovery prevents the write from starting',async t=>{
 const h=await harness(t,{customer:true}),pending=deferred();h.backend.sessionRead=pending;
 let writing,started=false;
 await act(async()=>{writing=h.site.accountTask(()=>{started=true;return Promise.resolve('wrong-account-write');}).then(()=>null,error=>error);await delay(5);});
 await h.emit(authSession('different-customer'));
 pending.resolve({data:{session:authSession('customer')},error:null});
 let error;await act(async()=>{error=await writing;});
 assert.equal(started,false);assert.match(error.message,/account changed/);
});

test('switching accounts during editor recovery also prevents the write from starting',async t=>{
 const h=await harness(t),pending=deferred();h.backend.sessionRead=pending;
 let writing,started=false;
 await act(async()=>{writing=h.site.editorTask(()=>{started=true;return Promise.resolve('wrong-editor-write');}).then(()=>null,error=>error);await delay(5);});
 await h.emit(authSession('different-editor'));
 pending.resolve({data:{session:authSession('owner')},error:null});
 let error;await act(async()=>{error=await writing;});
 assert.equal(started,false);assert.match(error.message,/account changed/);
});

test('late customer enquiries cannot return after sign-out',async t=>{
 const h=await harness(t,{customer:true}),pending=deferred();h.backend.pending.set('enquiries',pending);
 await act(async()=>{await h.site.reconnect();await delay(5);});
 await h.emit(null);
 pending.resolve({data:[{id:'private-alice',message:'Private customer plans',kind:'general',status:'new',created_at:new Date().toISOString()}],error:null});
 await act(async()=>{await delay(5);});
 assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Private customer plans/);assert.equal(h.site.user,null);
});

test('saved-home reads from a previous account cannot overwrite the new account',async t=>{
 const h=await harness(t,{customer:true}),pending=deferred();h.backend.pending.set('saved_homes',pending);
 await act(async()=>{await h.site.reconnect();await delay(5);});
 h.backend.pending.delete('saved_homes');await h.emit(authSession('other-customer'));
 pending.resolve({data:[{property_id:'previous-account-favourite'}],error:null});
 await act(async()=>{await delay(5);});
 assert.deepEqual(h.site.saved,[]);assert.equal(h.site.savedReady,true);assert.equal(h.site.user.id,'other-customer');
});

test('customer edits made during a pending save remain as the next draft',async t=>{
 const h=await harness(t,{customer:true});
 const button=h.renderer.root.findAllByType('button').find(node=>node.children.includes('My details'));
 await act(async()=>{button.props.onClick();});
 const name=()=>h.renderer.root.findAllByType('input').find(node=>node.props.autoComplete==='name');
 await act(async()=>{name().props.onChange({target:{value:'Submitted customer name'}});});
 const pending=deferred();h.backend.writes.set('customer_profiles',pending);
 await act(async()=>{h.renderer.root.findByProps({className:'enquiry-form account-details-form'}).props.onSubmit({preventDefault(){}});await delay(5);});
 await act(async()=>{name().props.onChange({target:{value:'Typed while saving'}});});
 pending.resolve({data:{user_id:'customer',email:'customer@example.invalid',full_name:'Submitted customer name',phone:'',preferred_district:null,budget_min:null,budget_max:null,move_in_date:null,preferences:'',updated_at:new Date().toISOString()},error:null});
 await act(async()=>{await delay(10);});
 assert.equal(name().props.value,'Typed while saving');assert.equal(h.backend.calls.filter(call=>call.table==='customer_profiles').length,1);
});

test('staff can add a customer, keep a follow-up and search the directory',async t=>{
 const h=await harness(t);
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Client Database'}).props.onClick();await delay(5);});
 const add=h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add customer'));
 await act(async()=>{add.props.onClick();});
 const detail=()=>h.renderer.root.findByProps({'aria-label':'Customer details'});
 await act(async()=>{
  detail().findAllByType('input').find(node=>node.props.minLength===2).props.onChange({target:{value:'Customer QA'}});
 });
 await act(async()=>{detail().findByProps({type:'email'}).props.onChange({target:{value:'customer-qa@example.invalid'}});});
 await act(async()=>{detail().findByProps({type:'date'}).props.onChange({target:{value:'2026-12-01'}});});
 await act(async()=>{detail().findByType('textarea').props.onChange({target:{value:'Private follow-up note'}});});
 await act(async()=>{detail().findByType('form').props.onSubmit({preventDefault(){}});await delay(10);});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Customer QA/);
 const write=h.backend.calls.find(call=>call.table==='customer_records');assert.equal(write.payload.follow_up_on,'2026-12-01');assert.equal(write.payload.notes,'Private follow-up note');
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Search customers'}).props.onChange({target:{value:'no match'}});});
 assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Customer QA/);
});


test('a reset form mounted after Supabase clears the hash retains the intended email-link identity',async t=>{
 const token='header.'+Buffer.from(JSON.stringify({sub:'owner'})).toString('base64url')+'.signature';
 const h=await harness(t,{page:'password',deferPage:true,clearHashOnClient:true,url:'https://gary.example/auth/reset#type=recovery&access_token='+token});
 assert.equal(h.browser.location.hash,'');assert.deepEqual(h.site.passwordLink,{type:'recovery',userId:'owner'});
 await h.mountPage();assert.equal(h.renderer.root.findAllByType('form').length,1);
 await act(async()=>{await h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields:{password:'An updated account password',confirm:'An updated account password'}}});});
 assert.equal(h.backend.passwordCalls.length,1);assert.match(JSON.stringify(h.renderer.toJSON()),/Your password is ready/);
});
test('PASSWORD_RECOVERY navigates a fallback root redirect to the reset form without losing the session',async t=>{
 const h=await harness(t,{customer:true,page:'password',guest:true,url:'https://gary.example/'});
 assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);
 await h.emitEvent('PASSWORD_RECOVERY',authSession('customer'));
 assert.deepEqual(h.backend.navigation,['/auth/reset']);assert.equal(h.browser.location.pathname,'/auth/reset');
 assert.equal(h.renderer.root.findAllByType('form').length,1);assert.deepEqual(h.site.passwordLink,{type:'recovery',userId:'customer'});
 await h.emit(authSession('another-customer'));assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);
 assert.equal(h.backend.passwordCalls.length,0);
});
test('opening an enquiry persists read state and preserves a note edited while the read request is pending',async t=>{
 const h=await harness(t),pending=deferred();h.backend.rpcPending.set('mark_enquiry_read',pending);
 const enquiry={id:'read-test',property_id:fixture.properties[0].id,name:'Read Test',kind:'viewing',intent:'rent',source:'website',email:'customer@gmail.com',message:'A viewing please',phone:'',status:'new',notes:'',created_at:'2026-10-25T00:00:00Z',read_at:null};
 h.backend.rows.enquiries=[enquiry];
 await act(async()=>{h.site.setEnquiries([enquiry]);h.renderer.root.findByProps({'aria-label':'Conversations'}).props.onClick();});
 const row=()=>h.renderer.root.findAllByType('button').find(n=>n.props.className==='enquiry-row');
 assert.equal(row().props['data-unread'],true);
 await act(async()=>row().props.onClick());
 assert.equal(h.backend.rpcCalls.filter(c=>c.name==='mark_enquiry_read').length,1);
 await act(async()=>h.renderer.root.findAllByType('textarea').find(n=>n.props.maxLength===8000).props.onChange({target:{value:'Keep this concurrent private note'}}));
 await act(async()=>{pending.resolve({data:{read_at:'2026-10-25T01:02:03Z',read_by:'owner'},error:null});await delay(5);});
 assert.equal(row().props['data-unread'],false);assert.equal(h.site.enquiries[0].status,'new');
 assert.equal(h.renderer.root.findAllByType('textarea').find(n=>n.props.maxLength===8000).props.value,'Keep this concurrent private note');
 const requestCount=h.backend.rpcCalls.filter(c=>c.name==='mark_enquiry_read').length;
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Back to conversations'}).props.onClick());
 await act(async()=>row().props.onClick());
 assert.equal(h.renderer.root.findAllByType('textarea').find(n=>n.props.maxLength===8000).props.value,'Keep this concurrent private note','Unsaved notes survive leaving the conversation');
 assert.equal(h.backend.rpcCalls.filter(c=>c.name==='mark_enquiry_read').length,requestCount,'Already-read enquiries need no repeated writes');
});
test('staff keep a separate unsent reply for each conversation, across tabs, with availability in the header',async t=>{
 const h=await harness(t),base={property_id:null,kind:'general',email:'',phone:'',status:'new',notes:'',guest_thread:true,live_chat:true,read_at:'2026-10-25T00:00:00Z',assigned_to:null,assigned_name:''};
 const lan={...base,id:'chat-lan',name:'Lan',message:'Is it free?',created_at:'2026-10-25T00:00:00Z'},minh={...base,id:'chat-minh',name:'Minh',message:'Pets?',created_at:'2026-10-25T01:00:00Z'};
 h.backend.rows.enquiries=[lan,minh];h.backend.rows.enquiry_messages=[];
 const root=h.renderer.root,tab=name=>act(async()=>{root.findByProps({'aria-label':name}).props.onClick();await delay(5);});
 const presence=()=>root.findAllByType('button').filter(n=>n.props['aria-label']==='Available to chat').length;
 assert.equal(presence(),1);
 await act(async()=>h.site.setEnquiries([lan,minh]));await tab('Conversations');assert.equal(presence(),1);
 const open=id=>act(async()=>{root.findByProps({'data-enquiry':id}).props.onClick();await delay(5);});
 const reply=()=>root.findAllByType('textarea').find(n=>n.props['aria-label']==='Your reply');
 await open('chat-lan');await act(async()=>reply().props.onChange({target:{value:'Yes, from May'}}));
 await open('chat-minh');assert.equal(reply().props.value,'');
 await act(async()=>root.findByProps({'aria-label':'Saved replies',type:'button'}).props.onClick());
 await act(async()=>root.findByProps({className:'chat-prompt-saved'}).findAllByType('button').find(n=>n.props.lang==='vi').props.onClick());assert.match(reply().props.value,/Xin chào/);
 await tab('Listings');await tab('Conversations');assert.match(reply().props.value,/Xin chào/);
 await open('chat-lan');assert.equal(reply().props.value,'Yes, from May');
 await act(async()=>{root.findAllByType('button').find(n=>n.props['aria-label']==='Send reply').props.onClick();await delay(10);});
 const sent=h.backend.rpcCalls.filter(c=>c.name==='reply_to_guest_enquiry');assert.equal(sent.length,1);assert.equal(reply().props.value,'');
});
test('live chats and enquiries are listed separately and switching keeps an unsent reply',async t=>{
 const h=await harness(t),base={property_id:null,email:'',phone:'',status:'contacted',notes:'',guest_thread:true,read_at:'2026-10-25T00:00:00Z',created_at:'2026-10-25T00:00:00Z'};
 const rows=[{...base,id:'chat',name:'Lan',message:'Hi',kind:'general',live_chat:true},{...base,id:'view',name:'Minh',message:'May I visit?',kind:'viewing',live_chat:false,preferred_date:'2026-10-30'}];
 h.backend.rows.enquiries=rows;h.backend.rows.enquiry_messages=[];
 const root=h.renderer.root,listed=()=>root.findAll(n=>n.type==='button'&&n.props['data-enquiry']).map(n=>n.props['data-enquiry']);
 const press=find=>act(async()=>{find().props.onClick();await delay(5);});
 const queue=name=>press(()=>root.findByProps({className:'staff-inbox-queues'}).findAllByType('button').find(n=>n.children.includes(name)));
 const reply=()=>root.findAllByType('textarea').find(n=>n.props['aria-label']==='Your reply');
 await act(async()=>h.site.setEnquiries(rows));await press(()=>root.findByProps({'aria-label':'Conversations'}));
 assert.deepEqual(listed(),['chat']);
 await press(()=>root.findByProps({'data-enquiry':'chat'}));await act(async()=>reply().props.onChange({target:{value:'One moment'}}));
 await queue('Enquiries');assert.deepEqual(listed(),['view']);assert.equal(reply(),undefined);
 assert.deepEqual(root.findAllByProps({className:'staff-inbox-group'}).map(n=>n.children.join('')),['Viewing requests']);
 await queue('Live chat');assert.deepEqual(listed(),['chat']);
 await press(()=>root.findByProps({'data-enquiry':'chat'}));assert.equal(reply().props.value,'One moment');
});
test('a closed chat can be settled, a late cancellation shows, and a failed save stays with its own customer',async t=>{
 const h=await harness(t),base={property_id:null,kind:'viewing',email:'',phone:'',notes:'',user_id:'customer',read_at:'2026-10-25T00:00:00Z',assigned_to:null,assigned_name:'Former colleague',waiting_since:null,cancelled_at:null,message:'Hello',created_at:'2026-10-25T00:00:00Z'};
 const a={...base,id:'case-a',name:'Lan',status:'closed',waiting_since:'2026-10-25T01:00:00Z'},b={...base,id:'case-b',name:'Minh',status:'contacted'};
 const {assigned_to,assigned_name,waiting_since}=a,notes={read_at:base.read_at,notes:'',assigned_to,assigned_name};
 h.backend.rows.enquiries=[{...a,enquiry_notes:[{...notes,waiting_since}]},{...b,enquiry_notes:[notes]}];h.backend.rows.enquiry_messages=[];
 const root=h.renderer.root,flush=work=>act(async()=>{work();await delay(5);}),button=label=>root.findAllByType('button').find(n=>n.children.includes(label));
 await flush(()=>{h.site.setEnquiries([a,b]);root.findByProps({'aria-label':'Conversations'}).props.onClick();});
 const open=id=>flush(()=>root.findByProps({'data-enquiry':id}).props.onClick()),saves=()=>h.backend.rpcCalls.filter(c=>c.name==='save_customer_enquiry');
 assert.equal(root.findAllByProps({className:'enquiry-owner'}).length,0,'a deleted colleague is not shown as the owner');
 await open('case-a');assert.equal(button('Save conversation').props.disabled,false);
 await flush(()=>button('No reply needed').props.onClick());assert.equal(saves().length,1);assert.equal(button('No reply needed'),undefined);assert.equal(button('Save conversation').props.disabled,true);
 await open('case-b');await act(async()=>h.site.setEnquiries(rows=>rows.map(row=>row.id==='case-b'?{...row,cancelled_at:'2026-10-26T00:00:00Z'}:row)));
 assert.ok(JSON.stringify(h.renderer.toJSON()).includes('The customer cancelled this viewing request.'));
 const pending=deferred();h.backend.rpcPending.set('save_customer_enquiry',pending);
 await flush(()=>root.findAllByType('textarea').find(n=>n.props.maxLength===8000).props.onChange({target:{value:'Call back'}}));
 await flush(()=>root.findByProps({className:'editor-form staff-record'}).props.onSubmit({preventDefault(){}}));
 await open('case-a');await flush(()=>pending.resolve({data:null,error:new Error('Save failed for Minh')}));
 const record=()=>root.findByProps({className:'editor-form staff-record'}).findAllByProps({role:'alert'});
 assert.equal(record().length,0);await open('case-b');assert.deepEqual(record()[0].children,['Save failed for Minh']);
 assert.equal(root.findAllByType('textarea').find(n=>n.props.maxLength===8000).props.value,'Call back');
});
test('live chats and enquiries have distinct rows, icons and colours',async t=>{
 const h=await harness(t),home=fixture.properties[0],base={email:'',phone:'',status:'new',notes:'',guest_thread:true,read_at:null,created_at:'2026-10-25T00:00:00Z'};
 const chat={...base,id:'look-chat',name:'Lan',message:'Hi',kind:'general',live_chat:true,property_id:null},viewing={...base,id:'look-view',name:'Minh',message:'May I visit?',kind:'viewing',property_id:home.id,preferred_date:'2026-11-02'};
 h.backend.rows.enquiries=[chat,viewing];h.backend.rows.enquiry_messages=[];const root=h.renderer.root;
 await act(async()=>{h.site.setEnquiries([chat,viewing]);root.findByProps({'aria-label':'Conversations'}).props.onClick();await delay(5);});
 const inbox=()=>root.findAll(n=>n.type==='section'&&n.props['data-view'])[0],row=id=>root.findByProps({'data-enquiry':id}),has=(id,className)=>row(id).findAllByProps({className}).length;
 assert.equal(inbox().props['data-queue'],'chat');assert.deepEqual([has('look-chat','avatar'),has('look-chat','enquiry-kind')],[1,0]);
 await act(async()=>root.findAll(n=>n.type==='button'&&n.props['data-queue']==='enquiry')[0].props.onClick());
 assert.equal(inbox().props['data-queue'],'enquiry');assert.deepEqual([has('look-view','avatar'),has('look-view','enquiry-kind'),has('look-view','enquiry-row-request')],[0,1,1]);
 assert.deepEqual(row('look-view').findByProps({className:'enquiry-row-home'}).children,[home.title_en]);
 await act(async()=>{row('look-view').props.onClick();await delay(5);});assert.equal(root.findByProps({className:'staff-inbox-type'}).props['aria-label'],'Enquiry');
});
test('a property changing publication status requires confirmation while draft and published edits still submit normally',async t=>{
 const holdTarget={ownerDocument:{hidden:false},disabled:false,closest:()=>null,form:{reportValidity:()=>true}};
 const h=await harness(t,{createNodeMock:node=>node.props['data-hold-to-confirm']?holdTarget:null});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const original=h.site.content.properties.find(row=>row.status==='published');
 const open=async()=>{const row=h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('strong').some(label=>label.findAllByType('a').some(link=>link.children.includes(original.title_en))||label.children.includes(original.title_en)));
  await act(async()=>row.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());};
 const form=()=>h.renderer.root.findByProps({className:'editor-form'});
 const status=()=>form().findAllByType('label').find(node=>node.children.includes('Publication status'))
  .findAll(node=>typeof node.props.onValueChange==='function')[0];
 const saved=()=>h.backend.calls.filter(call=>call.table==='properties'&&call.method==='update');
 await open();
 assert.equal(form().findByProps({className:'button listing-save',type:'submit'}).props['data-button-variant'],'save');
 await act(async()=>status().props.onValueChange('draft'));
 const confirm=form().findAllByType('button').find(node=>node.props['data-hold-to-confirm']==='unpublish');
 await act(async()=>confirm.props.onClick({detail:1,preventDefault(){},stopPropagation(){}}));
 await act(async()=>form().props.onSubmit({preventDefault(){}}));
 assert.equal(saved().length,0,'ordinary clicks and implicit form submission cannot unpublish');
 const key={key:'Enter',preventDefault(){}};
 let now=0;
 t.mock.method(performance,'now',()=>now);
 t.mock.timers.enable({apis:['setTimeout']});
 await act(async()=>confirm.props.onKeyDown(key));
 now+=1500;
 await act(async()=>t.mock.timers.tick(1500));
 t.mock.timers.reset();
 t.mock.restoreAll();
 await act(async()=>{await delay(5);});
 assert.deepEqual(saved().map(call=>call.payload.status),['draft']);
 await open();
 assert.equal(form().findByProps({className:'button listing-save',type:'submit'}).props['data-button-variant'],'save-draft');
});
test('listing deletion requires a full hold and shows the media recovery notice',async t=>{
 const holdTarget={ownerDocument:{hidden:false},disabled:false,closest:()=>null};
 const h=await harness(t,{createNodeMock:node=>node.props['data-hold-to-delete']===''?holdTarget:null});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const {id:target,updated_at:version}=h.site.content.properties[0];
 const deleteButton=h.renderer.root.findAllByType('button').find(n=>n.props.className==='text-danger');assert.ok(deleteButton);
 await act(async()=>deleteButton.props.onClick());assert.equal(h.backend.listingDeleteCalls,undefined);
 const dialog=h.renderer.root.findByType('dialog');assert.equal(dialog.props.role,'alertdialog');
 const confirm=()=>dialog.findAllByType('button').find(n=>n.props['data-hold-to-delete']==='');
 await act(async()=>confirm().props.onClick({detail:1,preventDefault(){},stopPropagation(){}}));
 assert.equal(h.backend.listingDeleteCalls,undefined);
 assert.match(dialog.findByProps({id:confirm().props['aria-describedby']}).props.children,/2 seconds/);
 const key=key=>({key,preventDefault(){},stopPropagation(){}});
 let now=0;
 t.mock.method(performance,'now',()=>now);
 t.mock.timers.enable({apis:['setTimeout']});
 const advance=async ms=>{now+=ms;await act(async()=>t.mock.timers.tick(ms));};
 await act(async()=>confirm().props.onKeyDown(key(' ')));
 assert.equal(confirm().props['data-holding'],true);
 await advance(1999);
 assert.equal(h.backend.listingDeleteCalls,undefined);
 await act(async()=>confirm().props.onKeyUp(key(' ')));
 await advance(1);
 assert.equal(h.backend.listingDeleteCalls,undefined);
 await act(async()=>confirm().props.onKeyDown(key('Enter')));
 await advance(2000);
 t.mock.timers.reset();
 t.mock.restoreAll();
 await act(async()=>{await delay(5);});
 assert.deepEqual(h.backend.listingDeleteCalls,[{action:'delete',confirm:true,propertyId:target,version}]);
 assert.ok(!h.site.content.properties.some(p=>p.id===target));
 assert.ok(h.renderer.root.findAllByProps({className:'action-toast-content'}).some(n=>n.children.join('')==='Listing deleted. Eligible files have a 48-hour restore window.'));
 assert.ok(h.renderer.root.findAllByType('p').some(n=>n.children.join('')==='Refresh to see files from the most recent listing deletion.'));
 await h.emit(null);
 await h.emit(authSession('owner'));
 await act(async()=>h.site.refresh());
 assert.equal(h.site.studioDataReady,true);
 assert.ok(!h.site.content.properties.some(p=>p.id===target));
 assert.equal(h.backend.listingDeleteCalls.filter(c=>c.action==='delete').length,1);
});
test('editors can read enquiries but cannot see destructive listing or enquiry actions',async t=>{
 const h=await harness(t,{role:'editor'});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 assert.equal(h.renderer.root.findAllByType('button').some(n=>n.props.className==='text-danger'),false);
});

test('only the Owner sees storage management; other roles keep their own unsaved work',async t=>{
 for(const role of ['owner','admin','manager','editor'])await t.test(role,async sub=>{
  const h=await harness(sub,{role,r2Config:{provider:'r2',configured:true,bucket:'garyhome-r2-staging',publicOrigin:'https://fixture.r2.dev',lifecycle:{draftBucket:'garyhome-r2-staging-drafts',deletionBucket:'garyhome-r2-staging-deletion'}}});
  await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
  await act(async()=>h.renderer.root.findByProps({className:'editor-form'}).findAllByType('input').find(node=>node.props.maxLength===200).props.onChange({target:{value:'Unsaved title'}}));
  await act(async()=>{await delay(750);});
  await act(async()=>h.renderer.root.findByProps({'aria-label':'Close editor'}).props.onClick());
  const page=JSON.stringify(h.renderer.toJSON());
  assert.equal(page.includes('Storage & Media Management'),role==='owner');
  assert.equal(page.includes('R2 Storage & Media Management'),role==='owner');
  assert.match(page,/Unsaved listings/);assert.match(page,/Unsaved title/);
  assert.equal(page.includes('Continue unsaved work'),role!=='owner');
 });
});

test('only the Owner sees listing photo rename and history controls',async t=>{
 for(const role of ['owner','admin','manager','editor'])await t.test(role,async sub=>{
  const src='https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/property-media/properties/room.jpg';
  const h=await harness(sub,{role,staffProperties:fixture.properties.map(row=>({...row,images:[src]}))});
  await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
  await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
  assert.equal(h.renderer.root.findAllByProps({'aria-label':'Rename photo 1'}).length,role==='owner'?1:0);
  assert.equal(h.renderer.root.findAllByType('summary').some(node=>node.children.includes('Rename history and old copies')),role==='owner');
 });
});


test('a stale property editor updates its original record and cannot insert a listing removed by another session',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const target=h.site.content.properties[0].id;
 await act(async()=>h.renderer.root.findAllByType('button').find(n=>n.children.includes('Edit')).props.onClick());
 h.backend.writeErrors.set('properties',{code:'PGRST116',message:'No row found'});
 h.backend.rows.properties=structuredClone(fixture.properties).filter(row=>row.id!==target);
 await act(async()=>h.site.setContent(c=>({...c,properties:c.properties.filter(p=>p.id!==target)})));
 await act(async()=>{await hold(h.renderer.root.findByProps({className:'editor-form'}),'publish');await delay(5);});
 const write=h.backend.calls.find(c=>c.table==='properties');assert.equal(write.method,'update');assert.equal(write.filters.id,target);
 assert.ok(!h.site.content.properties.some(p=>p.id===target));assert.match(JSON.stringify(h.renderer.toJSON()),/This listing changed or no longer exists/);
});


test('Team access routes reset requests separately and confirms membership-only deletion for assigned Gmail staff',async t=>{
 const h=await harness(t);h.backend.teamRows.push({user_id:'gmail-staff',display_name:'Assigned Gmail Staff',email:'assigned@gmail.com',role:'editor',active:true,confirmed:true});
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 // Resolve the staff row by its email, independent of translated action copy.
 const row=h.renderer.root.findAllByProps({className:'team-member'}).find(n=>n.findAllByType('span').some(s=>s.children.includes('assigned@gmail.com')));assert.ok(row);
 await act(async()=>{await row.findAllByType('button').find(n=>n.props.className==='text-link team-reset-action').props.onClick();await delay(5);});
 assert.deepEqual(h.backend.teamCalls.filter(c=>c.method==='RESET'),[{method:'RESET',input:{user_id:'gmail-staff'}}]);
 assert.equal(h.backend.teamCalls.filter(c=>c.method==='POST').length,0);
 await act(async()=>row.findAllByType('button').find(n=>n.props.className==='text-link text-danger').props.onClick());
 const dialog=h.renderer.root.findByType('dialog');assert.match(JSON.stringify(h.renderer.toJSON()),/customer account and customer history are preserved/);
 await act(async()=>{await hold(dialog,'revoke');await delay(5);});
 assert.deepEqual(h.backend.teamCalls.filter(c=>c.method==='DELETE'),[{method:'DELETE',input:{user_id:'gmail-staff'}}]);
 assert.equal(h.backend.teamRows.some(m=>m.user_id==='gmail-staff'),false);
 assert.equal(h.renderer.root.findAllByProps({className:'team-member'}).length,1);
});


test('the reported expired callback shows a translated recovery form and never permits a password write',async t=>{
 const h=await harness(t,{guest:true,page:'password',url:'http://127.0.0.1:3000/auth/reset#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&sb='});
 assert.equal(h.renderer.root.findByType('h1').children.join(''),'Your email link has expired.');assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);
 const form=()=>h.renderer.root.findByProps({className:'enquiry-form password-resend-form'});
 await act(async()=>form().findByProps({name:'email'}).props.onChange({target:{value:' Staff@gmail.com '}}));
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});});
 assert.deepEqual(h.backend.authCalls,[{method:'reset',input:['staff@gmail.com',{redirectTo:'http://127.0.0.1:3000/auth/reset'}]}]);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Use only the newest link/);assert.equal(h.backend.passwordCalls.length,0);
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findByType('h1').children.join(''),'Liên kết email đã hết hạn.');assert.equal(form().findByProps({name:'email'}).props.value,' Staff@gmail.com ');
});
test('custom invitation links wait for explicit confirmation, scrub the token URL and then show password plus confirmation',async t=>{
 const token='a'.repeat(64),h=await harness(t,{guest:true,page:'invite',url:'https://gary.example/auth/invite#token_hash='+token+'&type=invite'});
 assert.equal(h.backend.authCalls.length,0);assert.equal(h.browser.location.hash,'');assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);
 const confirm=()=>h.renderer.root.findByProps({className:'button password-verify-button'});
 await act(async()=>{await confirm().props.onClick();await delay(8);});
 assert.deepEqual(h.backend.authCalls,[{method:'verify',input:{type:'invite',token_hash:token}}]);
 assert.equal(h.renderer.root.findByProps({name:'password'}).props.type,'password');assert.equal(h.renderer.root.findByProps({name:'confirm'}).props.minLength,12);
 assert.deepEqual(h.site.passwordLink,{type:'invite',userId:'invited-staff'});
 await act(async()=>{await h.renderer.root.findByProps({className:'enquiry-form password-create-form'}).props.onSubmit({preventDefault(){},currentTarget:{fields:{password:'A private staff password',confirm:'A private staff password'}}});});
 assert.equal(h.backend.passwordCalls.length,1);assert.equal(h.backend.passwordCalls[0].headers.get('authorization'),'Bearer test-token');
 assert.equal(h.renderer.root.findByProps({className:'button'}).props.href,'https://staff.garyhome.vn/admin');
});
test('custom token verification errors offer a new link without granting a password form',async t=>{
 const h=await harness(t,{guest:true,page:'invite',url:'https://gary.example/auth/invite?type=invite&token_hash='+'b'.repeat(64)});h.backend.verifyError={code:'otp_expired'};
 await act(async()=>{await h.renderer.root.findByProps({className:'button password-verify-button'}).props.onClick();await delay(5);});
 assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);assert.equal(h.site.passwordLink,null);assert.equal(h.backend.passwordCalls.length,0);
 assert.equal(h.renderer.root.findByType('h1').children.join(''),'Your email link has expired.');assert.equal(h.browser.location.search,'');
});
test('switching accounts during custom verification cannot bind setup to the wrong user',async t=>{
 const h=await harness(t,{guest:true,page:'invite',url:'https://gary.example/auth/invite#type=invite&token_hash='+'c'.repeat(64)});h.backend.verifySwitch=true;
 await act(async()=>{await h.renderer.root.findByProps({className:'button password-verify-button'}).props.onClick();await delay(5);});
 assert.equal(h.site.passwordLink,null);assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);assert.equal(h.backend.passwordCalls.length,0);
});


test('a custom staff link landing on the homepage retains verification while routing to setup',async t=>{
 const h=await harness(t,{guest:true,page:'invite',deferPage:true,url:'https://gary.example/#type=invite&token_hash='+'d'.repeat(64)});
 assert.deepEqual(h.backend.navigation,['/auth/invite']);assert.equal(h.browser.location.pathname,'/auth/invite');assert.equal(h.browser.location.hash,'');assert.equal(h.backend.authCalls.length,0);
 await h.mountPage();assert.equal(h.renderer.root.findAllByProps({className:'button password-verify-button'}).length,1);
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Tiếp tục đặt mật khẩu/);assert.equal(h.backend.authCalls.length,0);
});
test('a connection failure during verification releases the action and permits an explicit retry',async t=>{
 const h=await harness(t,{guest:true,page:'invite',url:'https://gary.example/auth/invite#type=invite&token_hash='+'e'.repeat(64)});h.backend.verifyError={code:'unexpected_failure'};
 const confirm=()=>h.renderer.root.findByProps({className:'button password-verify-button'});
 await act(async()=>{await confirm().props.onClick();await delay(5);});
 assert.equal(confirm().props.disabled,false);assert.equal(h.backend.authCalls.length,1);assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);
 h.backend.verifyError=null;
 await act(async()=>{await confirm().props.onClick();await delay(5);});
 assert.equal(h.backend.authCalls.length,2);assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,1);
});


test('existing staff assignments preserve their login and recovery email remains an explicit separate action',async t=>{
 const h=await harness(t);h.backend.teamRows.push({user_id:'pending-staff',display_name:'Pending Staff',email:'pending@gmail.com',role:'editor',active:true,confirmed:false});
 h.backend.teamResult={created:false,confirmed:true};
 h.backend.invitationAccountState='verified';
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 const form=()=>h.renderer.root.findByProps({className:'admin-panel enquiry-form team-invite-form'});
 await act(async()=>{form().findByProps({name:'full_name'}).props.onChange({target:{value:'Pending Staff'}});});
 await act(async()=>{form().findByProps({name:'email'}).props.onChange({target:{value:'pending@gmail.com'}});});
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});await delay(5);});
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Home staff access assigned/);assert.equal(h.backend.teamCalls.filter(c=>c.method==='RESET').length,0);
 assert.equal(h.backend.teamRows.length,2);assert.equal(h.backend.teamCalls.filter(c=>c.method==='POST').length,1);
 const pending=h.renderer.root.findAllByProps({className:'team-member'}).find(n=>n.findAllByType('span').some(s=>s.children.includes('pending@gmail.com')));
 const resend=pending.findAllByType('button').find(n=>n.props.className==='text-link team-reset-action');assert.equal(resend.props.disabled,false);assert.ok(resend.children.includes('Send password link'));
 await act(async()=>{await resend.props.onClick();await delay(5);});
 assert.equal(h.backend.teamCalls.filter(c=>c.method==='RESET').length,1);assert.equal(h.backend.teamCalls.filter(c=>c.method==='POST').length,1);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Password link requested/);
});

test('managers receive Staff-only creation choices and a translated role guide',async t=>{
 const h=await harness(t,{role:'manager'});
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 const form=h.renderer.root.findByProps({className:'admin-panel enquiry-form team-invite-form'});
 const roles=form.findAllByType(require('@base-ui/react/select').Select.Root)[0].props.items.map(item=>item.value);assert.deepEqual(roles,['editor']);
 assert.equal(form.findAllByProps({name:'password'}).length,0);
 const guide=h.renderer.root.findByProps({className:'admin-panel team-permissions-guide'});assert.equal(guide.findAllByType('tbody')[0].findAllByType('tr').length,4);
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Bạn có thể cấp vai trò nào/);
});
test('staff can change their own password from the sidebar and clear the first-login reminder without email',async t=>{
 const h=await harness(t);h.backend.passwordReminder=true;
 await act(async()=>{await h.site.refreshStaffProfile();});
 assert.equal(h.renderer.root.findAllByProps({className:'staff-password-reminder'}).length,1);
 await openStaffProfile(h);
 const form=h.renderer.root.findByProps({className:'enquiry-form staff-password-form'});
 await act(async()=>{form.findByProps({name:'password'}).props.onChange({target:{value:'A new personal staff password'}});form.findByProps({name:'confirm_password'}).props.onChange({target:{value:'A new personal staff password'}});});
 await act(async()=>{await form.props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(h.backend.passwordCalls.length,1);assert.equal(h.renderer.root.findAllByProps({className:'staff-password-reminder'}).length,0);assert.deepEqual(h.backend.authCalls,[]);
 const toast=h.renderer.root.findByProps({className:'action-toast','data-tone':'success'});
 assert.equal(toast.findByProps({className:'action-toast-content'}).children.join(''),'Your password has been updated.');
 assert.equal(h.renderer.root.findAllByType('dialog').length,0);
 await h.emit(null);await h.emit(authSession('owner'));
 assert.equal(h.renderer.root.findAllByProps({className:'staff-password-reminder'}).length,0);
});
test('staff can close the first-login password reminder during the first five days',async t=>{
 const h=await harness(t);h.backend.passwordReminder=true;
 await act(async()=>{await h.site.refreshStaffProfile();});
 const banner=()=>h.renderer.root.findAllByProps({className:'staff-password-reminder'});
 assert.equal(banner().length,1);
 assert.equal(banner()[0].findByProps({className:'icon-button'}).props['aria-label'],'Close password reminder');
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(banner()[0].findByProps({className:'icon-button'}).props['aria-label'],'Đóng lời nhắc đổi mật khẩu');
 await act(async()=>h.site.setLanguage('en'));
 await act(async()=>{await banner()[0].findByProps({className:'icon-button'}).props.onClick();await delay(5);});
 assert.equal(h.backend.passwordCalls.length,0);assert.equal(h.backend.passwordReminder,false);
 assert.equal(h.backend.rpcCalls.some(c=>c.name==='acknowledge_staff_password_reminder'),true);
 assert.equal(banner().length,0);
 const compact=()=>h.renderer.root.findByProps({'aria-label':'Reopen password reminder'});
 assert.equal(compact().props['aria-expanded'],false);
 await act(async()=>compact().props.onClick());
 assert.equal(banner().length,1);
 await act(async()=>banner()[0].findByProps({className:'icon-button'}).props.onClick());
 assert.equal(banner().length,0);
 assert.equal(h.backend.rpcCalls.filter(c=>c.name==='acknowledge_staff_password_reminder').length,1);
 await h.emit(null);await h.emit(authSession('owner'));
 assert.equal(banner().length,0);
 await act(async()=>compact().props.onClick());
 await act(async()=>banner()[0].findByProps({className:'text-link'}).props.onClick());
 const form=h.renderer.root.findByProps({className:'enquiry-form staff-password-form'});
 await act(async()=>{form.findByProps({name:'password'}).props.onChange({target:{value:'A new personal staff password'}});form.findByProps({name:'confirm_password'}).props.onChange({target:{value:'A new personal staff password'}});});
 await act(async()=>{await form.props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(banner().length,0);
 assert.equal(h.renderer.root.findAllByProps({'aria-label':'Reopen password reminder'}).length,0);
});
test('profile upload persists a staff-owned path and the sidebar follows the saved photo',async t=>{
 const dom=profilePhotoDom(),h=await harness(t,{createNodeMock:dom.createNodeMock});h.backend.photoSave=deferred();
 await openStaffProfile(h);
 await act(async()=>dom.choose({type:'image/png',size:1024,name:'portrait.png'}));
 assert.equal(h.backend.functionCalls,undefined,'Choosing a photo must not upload it');
 await act(async()=>dom.save());
 const version='30000000-0000-4000-8000-000000000001',saved=`owner/${version}.webp`;
 h.backend.profilePaths=new Map([['owner',saved]]);h.backend.profileBuckets=new Map([['owner','gary-home-profile-photos']]);
 await act(async()=>{h.backend.photoSave.resolve({data:{ok:true,version,path:saved},error:null});await delay(8);});
 assert.equal(h.backend.functionCalls.length,1);
 const write=h.backend.functionCalls[0];assert.equal(write.name,'home-profile-avatar');assert.equal(write.method,'POST');
 assert.equal(write.headers['x-avatar-owner'],'owner');assert.equal(write.body.type,'image/webp');
 assert.equal(h.site.staffProfile.avatar_path,saved);
 assert.deepEqual(h.backend.photoReads.at(-1),{bucket:'gary-home-profile-photos',path:saved});
 assert.match(staffAccount(h).trigger().findByType('img').props.src,/^blob:/,'the sidebar shows the saved photo');
 const toast=()=>h.renderer.root.findByProps({className:'action-toast','data-tone':'success'}).findByProps({className:'action-toast-content'});
 assert.equal(toast().props.role,'status');assert.match(toast().children.join(''),/Profile photo updated/);
 await act(async()=>h.site.setLanguage('vi'));assert.match(toast().children.join(''),/Đã cập nhật ảnh hồ sơ/);
 const form=h.renderer.root.findByProps({className:'enquiry-form staff-password-form'});assert.equal(form.findByProps({name:'password'}).props.required,undefined);
 await act(async()=>{await form.props.onSubmit({preventDefault(){}});await delay(5);});assert.equal(h.backend.passwordCalls.length,0);assert.equal(h.renderer.root.findAllByProps({role:'dialog'}).length,0);
 assert.match(toast().children.join(''),/Đã cập nhật ảnh hồ sơ/);
});
test('notifications load once per refresh, show persisted activity and keep read state',async t=>{
 const h=await harness(t);h.backend.notifications=[{id:'notice-one',category:'team',action:'team.role_changed',actor_name:'Owner',actor_user_id:'owner',target_name:'Team colleague',target_user_id:'staff',target_role:'editor',details:{from:'manager',to:'editor'},created_at:'2026-10-25T00:00:00Z',unread:true}];
 const trigger=h.renderer.root.findByProps({className:'icon-button studio-notification-trigger'});
 await act(async()=>{trigger.props.onClick();await delay(5);});
 assert.equal(h.renderer.root.findByProps({className:'studio-notification-panel'}).props.role,'dialog');assert.match(JSON.stringify(h.renderer.toJSON()),/Role changed/);
 const reads=h.backend.rpcCalls.filter(c=>c.name==='get_studio_notifications').length;assert.ok(reads<5,'Background role recovery must not cause a notification read loop');
 const mark=h.renderer.root.findAllByType('button').find(n=>n.children.includes('Mark all read'));
 await act(async()=>{await mark.props.onClick();await delay(5);});assert.equal(h.renderer.root.findAllByProps({className:'notification-count'}).length,0);
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Hoạt động & thông báo/);
 const event=new Event('keydown');Object.defineProperty(event,'key',{value:'Escape'});await act(async()=>h.browser.dispatchEvent(event));assert.equal(h.renderer.root.findByProps({className:'studio-notification-panel'}).props.inert,true);
});


test('the directory offers mailbox recovery and removes shared credential controls',async t=>{
 const h=await harness(t);
 h.backend.teamRows.push({user_id:'existing-staff',display_name:'Existing colleague',email:'colleague@gmail.com',role:'manager',active:true,confirmed:true});
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 const row=h.renderer.root.findAllByProps({className:'team-member'}).find(n=>n.findAllByType('span').some(s=>s.children.includes('colleague@gmail.com')));
 assert.equal(row.findAllByProps({className:'text-link team-password-action'}).length,0);
 await act(async()=>{await row.findByProps({className:'text-link team-reset-action'}).props.onClick();await delay(5);});
 assert.deepEqual(h.backend.teamCalls.filter(call=>['PASSWORD','RESET','POST'].includes(call.method)),[{method:'RESET',input:{user_id:'existing-staff'}}]);
 assert.equal(h.site.user.id,'owner');
 assert.equal(h.backend.authCalls.length,0);
});

test('an unverified login offers a verification resend and preserves the invitation draft',async t=>{
 const h=await harness(t);
 h.backend.invitationAccountState='unverified';
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 const form=()=>h.renderer.root.findByProps({className:'admin-panel enquiry-form team-invite-form'});
 await act(async()=>{form().findByProps({name:'full_name'}).props.onChange({target:{value:'Unverified colleague'}});});
 await act(async()=>{form().findByProps({name:'email'}).props.onChange({target:{value:'pending@gmail.com'}});});
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});await delay(5);});
 assert.equal(slideButton(form()).props['aria-label'],'Resend verification email');
 assert.equal(h.backend.invitationCalls.filter(call=>call.action==='send').length,0);
 assert.equal(form().findByProps({name:'email'}).props.value,'pending@gmail.com');
 assert.equal(form().findAllByProps({name:'password'}).length,0);
 await act(async()=>h.site.setLanguage('vi'));
 assert.match(JSON.stringify(h.renderer.toJSON()),/đang chờ xác minh email/);
 await act(async()=>{await slideButton(form()).props.onClick({detail:0});await delay(5);});
 assert.equal(h.backend.invitationCalls.filter(call=>call.action==='send').length,1);
 assert.equal(h.backend.teamCalls.filter(call=>call.method==='POST').length,0);
});

test('the staff portal normalizes email, preserves exact password characters and explains existing-account credentials in both languages',async t=>{
 const h=await harness(t,{guest:true,page:'staff'});h.backend.signInError=Object.assign(new Error('Invalid login credentials'),{code:'invalid_credentials'});
 const fields={email:'  COLLEAGUE@GMAIL.COM  ',password:'  An exact temporary password  '};
 await act(async()=>{await h.renderer.root.findByProps({'aria-label':'Staff account access'}).props.onSubmit({preventDefault(){},currentTarget:{fields}});});
 assert.deepEqual(h.backend.authCalls,[{method:'password',input:{email:'colleague@gmail.com',password:fields.password}}]);assert.equal(h.site.user,null);assert.match(JSON.stringify(h.renderer.toJSON()),/Use the password you chose or request a reset link/);assert.match(JSON.stringify(h.renderer.toJSON()),/Your Home role is granted separately/);
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Hãy dùng mật khẩu bạn đã chọn/);assert.match(JSON.stringify(h.renderer.toJSON()),/Quyền Gary Home được cấp riêng/);
});


test('Studio branch disclosures preserve the active form draft and translate without remounting it',async t=>{
 const h=await harness(t);await h.editSettings('Draft survives branch navigation');
 const nav=h.renderer.root.findByProps({className:'branched-menu studio-branched-menu'});assert.equal(nav.props['aria-label'],'CMS navigation');
 let group=nav.findByProps({'aria-label':'Administration'});assert.equal(group.props['aria-expanded'],true);const controlled=group.props['aria-controls'];
 await act(async()=>group.props.onClick());
 let body=h.renderer.root.findByProps({id:controlled});assert.equal(body.props.inert,true);assert.equal(body.props['aria-hidden'],true);assert.equal(nav.findByProps({'aria-label':'Site settings'}).props.tabIndex,-1);
 assert.ok(h.renderer.root.findAllByType('textarea').some(n=>n.props.value==='Draft survives branch navigation'));
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findByProps({'aria-label':'Quản trị'}).props['aria-expanded'],false);assert.ok(h.renderer.root.findAllByType('textarea').some(n=>n.props.value==='Draft survives branch navigation'));
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Quản trị'}).props.onClick());body=h.renderer.root.findByProps({id:controlled});assert.equal(body.props.inert,false);
 assert.equal(h.backend.calls.filter(c=>c.table==='site_settings').length,0);
});
test('branch navigation offers a read-only staff directory and hides the email-domain banner in Team access',async t=>{
 const h=await harness(t,{role:'editor'});assert.equal(h.renderer.root.findAllByProps({'aria-label':'Team access'}).length,1);assert.equal(h.renderer.root.findAllByProps({'aria-label':'Assistance attribution'}).length,0);
 h.backend.role='manager';await h.emit(authSession('owner'));await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 assert.equal(h.renderer.root.findAllByProps({className:'team-access-summary'}).length,0);assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Allowed staff email/);assert.ok(h.renderer.root.findByProps({className:'admin-panel team-permissions-guide'}));
});
test('Save changes closes an unchanged profile without changing its password or dismissing the first-login reminder',async t=>{
 const h=await harness(t);h.backend.passwordReminder=true;await act(async()=>h.site.refreshStaffProfile());
 await openStaffProfile(h);
 const form=h.renderer.root.findByProps({className:'enquiry-form staff-password-form'});assert.ok(form.findAllByType('button').some(b=>b.children.includes('Save changes')));
 await act(async()=>{await form.props.onSubmit({preventDefault(){}});});assert.equal(h.renderer.root.findAllByProps({role:'dialog'}).length,0);assert.equal(h.backend.passwordCalls.length,0);assert.equal(h.backend.passwordReminder,true);assert.equal(h.backend.rpcCalls.some(c=>c.name==='acknowledge_staff_password_reminder'),false);assert.match(JSON.stringify(h.renderer.toJSON()),/Your profile is up to date/);
});
test('profile password mismatches and Auth failures keep the dialog open without claiming a successful save',async t=>{
 const h=await harness(t);await openStaffProfile(h);
 const form=()=>h.renderer.root.findByProps({className:'enquiry-form staff-password-form'});
 await act(async()=>{form().findByProps({name:'password'}).props.onChange({target:{value:'A private new staff password'}});form().findByProps({name:'confirm_password'}).props.onChange({target:{value:'A mismatching password'}});});
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});});assert.equal(h.backend.passwordCalls.length,0);assert.equal(h.renderer.root.findAllByProps({role:'dialog'}).length,1);
 await act(async()=>{form().findByProps({name:'confirm_password'}).props.onChange({target:{value:'A private new staff password'}});});h.backend.passwordError=true;
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});await delay(5);});assert.equal(h.backend.passwordCalls.length,1);assert.equal(h.renderer.root.findAllByProps({role:'dialog'}).length,1);assert.match(JSON.stringify(h.renderer.toJSON()),/Couldn’t confirm the password change/);assert.equal(h.backend.rpcCalls.some(c=>c.name==='acknowledge_staff_password_reminder'),false);
});


test('an unconfirmed photo write cannot be acknowledged by Save changes',async t=>{
 const dom=profilePhotoDom(),h=await harness(t,{createNodeMock:dom.createNodeMock});h.backend.photoSave=deferred();
 await openStaffProfile(h);
 await act(async()=>dom.choose({type:'image/png',size:1024,name:'portrait.png'}));
 await act(async()=>dom.save());
 const form=()=>h.renderer.root.findByProps({className:'enquiry-form staff-password-form'});
 assert.equal(form().findAllByType('button').find(b=>b.children.includes('Save changes')).props.disabled,true);
 await act(async()=>{h.backend.photoSave.resolve({data:null,error:Object.assign(new Error('Profile write denied'),{context:{status:500}})});await delay(8);});
 assert.match(dom.get('profile-avatar-feedback').textContent,/Couldn’t confirm the photo update/);
 assert.equal(h.renderer.root.findAllByProps({'data-tone':'success'}).length,0);assert.equal(h.backend.passwordCalls.length,0);
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});});
 assert.equal(h.renderer.root.findAllByProps({role:'dialog'}).length,1,'the failed photo stays open for a retry');
 assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Your profile is up to date/);
 assert.match(JSON.stringify(h.renderer.toJSON()),/Your photo change wasn’t saved/);
 await act(async()=>h.renderer.root.findByProps({id:'profile-avatar-cancel'}).props.onClick());
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});});
 assert.equal(h.renderer.root.findAllByProps({role:'dialog'}).length,0,'abandoning the crop lets the profile close');
});


test('authenticated Team Access survives unavailable photos and reconciles invitations', {timeout:12000}, async t=>{
 const {teamAccessBackend}=await import('./team-access-backend.fixture.mjs');
 const backend=await teamAccessBackend(t);
 const {state,db,owner,invitee,avatarPath}=backend;
 const columns=(await db.query("select column_name from information_schema.columns where table_schema='public' and table_name='staff_profiles' order by ordinal_position")).rows;
 assert.deepEqual(columns.map(row=>row.column_name),['user_id','avatar_path','updated_at']);

 const h=await harness(t,{teamBackend:backend});
 const direct=(method='GET',body,token='test-token',suffix='')=>h.teamRequest(new Request('https://gary.example/api/admin/team'+suffix,{
  method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),
 }));
 const rows=()=>h.renderer.root.findAllByProps({className:'team-member'});
 const form=()=>h.renderer.root.findByProps({className:'admin-panel enquiry-form team-invite-form'});
 const button=(node,label)=>node.findAllByType('button').find(b=>elementText(b).includes(label));
 const edit=(name,value)=>form().findByProps({name}).props.onChange({target:{value}});
 const submit=()=>form().props.onSubmit({preventDefault(){}});
 const firstPhoto=deferred(),photoResponse=deferred();
 state.onPhotoRead=firstPhoto.resolve;
 state.photoWait=photoResponse.promise;
 state.photoError={code:'42703'};
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();});
 await act(async()=>{await firstPhoto.promise;});
 assert.equal(rows().length,1);
 assert.equal(rows()[0].findAllByType('img').length,0);
 assert.equal(rows()[0].findByProps({className:'team-avatar'}).findAllByType('svg').length,1);
 assert.equal(form().findByProps({name:'email'}).props.disabled,false,'Pending photos must not block onboarding');
 await act(async()=>{photoResponse.resolve();await delay(0);});
 assert.equal(rows().length,1);
 assert.equal(rows()[0].findAllByProps({role:'alert'}).length,0);
 assert.deepEqual(state.photoRequests,['*']);

 await act(async()=>{edit('full_name','New Colleague');});
 await act(async()=>{edit('email','colleague..invalid@gmail.com');});
 await act(submit);
 assert.equal(form().findByProps({name:'email'}).props['aria-invalid'],true);
 assert.match(form().findByProps({id:'team-onboarding-error'}).children.join(''),/valid staff email/);
 assert.equal(h.backend.teamCalls.filter(call=>call.method==='POST').length,0);
 await act(async()=>{edit('email','  COLLEAGUE@GMAIL.COM  ');});
 assert.equal(button(form(),'Check account').props.disabled,false);
 await act(submit);
 assert.equal(slideButton(form()).props['aria-label'],'Send invitation');

 const started=deferred(),release=deferred();
 state.onInvite=started.resolve;
 state.inviteWait=release.promise;
 await act(async()=>{slideButton(form()).props.onClick({detail:0});await started.promise;});
 assert.equal(slideButton(form()).props['aria-busy'],true);assert.equal(slideButton(form()).props['aria-label'],'Sending email…');
 const invitation={email:invitee.email,full_name:'New Colleague',role:'editor',action:'send',request_id:crypto.randomUUID()};
 const concurrent=await direct('POST',invitation,'test-token','/invitations');
 assert.equal(concurrent.status,200);
 const reconciled=await concurrent.json();
 assert.equal(reconciled.state,'record');assert.equal(reconciled.invitation.last_sent_at,null);
 await act(async()=>{release.resolve();await delay(50);});
 assert.deepEqual(state.invitations,[{email:invitee.email,redirectTo:'https://staff.garyhome.vn/auth/invite'}]);
 assert.equal(rows().length,1);

 const sentRow=h.renderer.root.findByProps({className:'team-invitation'});
 assert.match(JSON.stringify(sentRow.findByProps({className:'team-state active'}).children),/Verification email sent/);
 assert.equal(slideButton(sentRow).props.disabled,true);
 assert.equal(h.backend.teamCalls.filter(call=>call.method==='GET').length,1,'Sending an invitation must not reload the directory');
 await backend.verifyInvite();
 assert.equal((await direct('GET',undefined,'invitee-token')).status,403);
 const result=await backend.client(invitee.id).rpc('home_staff_invitation_for_recipient',{p_id:reconciled.invitation.id,p_accept:true});
 assert.deepEqual(result.data,{state:'accepted',role:'editor'});

 state.photoError=null;
 assert.equal(state.invitations.length,1);
 const inviteeDirectory=await direct('GET',undefined,'invitee-token');
 assert.equal(inviteeDirectory.status,200);
 assert.deepEqual((await inviteeDirectory.json()).members.map(member=>member.user_id),[invitee.id]);
 assert.equal((await direct('POST',invitation,'invitee-token','/invitations')).status,403);
 assert.equal((await direct('PATCH',{user_id:owner.id,role:'editor',active:false})).status,403);

 const read=deferred();
 state.onPhotoRead=read.resolve;
 await act(async()=>{h.browser.dispatchEvent(new Event('gary-staff-directory-changed'));await read.promise;await delay(5);});
 assert.ok(rows().find(row=>row.findByType('strong').children.includes('New Colleague')));
 const ownerPhoto=rows().find(row=>row.findByType('strong').children.includes('Project Owner')).findByType('img');
 assert.equal(ownerPhoto.props.src,'https://uploads.example.invalid/'+avatarPath);
 await act(async()=>{ownerPhoto.props.onError();});
 assert.equal(rows().flatMap(row=>row.findAllByType('img')).length,0);
 assert.equal(rows().length,2);

 const patch=(active)=>direct('PATCH',{user_id:invitee.id,role:'editor',active});
 assert.equal((await patch(false)).status,200);
 assert.equal((await direct('GET',undefined,'invitee-token')).status,403);
 assert.deepEqual((await backend.client(invitee.id).rpc('home_staff_invitation_for_recipient',{p_id:reconciled.invitation.id,p_accept:true})).data,{state:'ended'});
 const disabled=await direct('POST',{action:'inspect',email:invitee.email,role:'editor'},'test-token','/invitations');
 assert.equal((await disabled.json()).state,'member');
 assert.equal((await patch(true)).status,200);
 const active=await direct('POST',{action:'inspect',email:invitee.email,role:'editor'},'test-token','/invitations');
 assert.equal((await active.json()).state,'member');
 assert.equal((await direct('DELETE',{user_id:invitee.id})).status,200);
 assert.equal((await direct('GET',undefined,'invitee-token')).status,403);
 assert.equal((await db.query('select email from auth.users where id=$1',[invitee.id])).rows[0].email,invitee.email);
 assert.equal(state.invitations.length,1);
});

test('a recipient verifies, sets a password and claims the intended role from the Home invitation screen', {timeout:12000}, async t=>{
 const {teamAccessBackend}=await import('./team-access-backend.fixture.mjs');
 const backend=await teamAccessBackend(t),token='f'.repeat(64);
 const h=await harness(t,{teamBackend:backend,guest:true,page:'invite',path:'/auth/invite',
  url:'https://staff.garyhome.vn/auth/invite#type=invite&token_hash='+token});
 const invitation=await h.teamRequest(new Request('https://staff.garyhome.vn/api/admin/team/invitations',{
  method:'POST',headers:{Authorization:'Bearer test-token','Content-Type':'application/json'},
  body:JSON.stringify({action:'send',email:backend.invitee.email,full_name:'New Staff',role:'manager',request_id:crypto.randomUUID()}),
 }));
 assert.equal((await invitation.json()).state,'sent');
 assert.equal(h.browser.location.hash,'');
 assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);
 await act(async()=>{await h.renderer.root.findByProps({className:'button password-verify-button'}).props.onClick();await delay(15);});
 const password='A fixture password for a new staff login';
 const form=h.renderer.root.findByProps({className:'enquiry-form password-create-form'});
 assert.ok(form.findAllByType('button').some(button=>button.children.includes('Save password and accept')));
 backend.state.loseAcceptanceResponse=true;
 await act(async()=>{await form.props.onSubmit({preventDefault(){},currentTarget:{fields:{password,confirm:password}}});});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Couldn’t confirm Home access/);
 const accept=h.renderer.root.findAllByType('button').find(button=>button.children.includes('Accept invitation'));
 await act(async()=>{await accept.props.onClick();});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Your Home access is ready/);
 assert.equal(h.site.staffRole,'manager');
 assert.equal(h.backend.passwordCalls.length,1);
 assert.equal((await backend.db.query('select count(*)::int as assignments from team_members where user_id=$1',[backend.invitee.id])).rows[0].assignments,1);
});

test('a signup confirmation can accept Home access using the existing password', {timeout:12000}, async t=>{
 const {teamAccessBackend}=await import('./team-access-backend.fixture.mjs');
 const backend=await teamAccessBackend(t),signup=await backend.account('existing-signup@gmail.com');
 const h=await harness(t,{teamBackend:backend,guest:true,page:'invite',path:'/auth/invite',url:'https://staff.garyhome.vn/auth/invite'});
 const sent=await h.teamRequest(new Request('https://staff.garyhome.vn/api/admin/team/invitations',{
  method:'POST',headers:{Authorization:'Bearer test-token','Content-Type':'application/json'},
  body:JSON.stringify({action:'send',email:signup.email,full_name:'Existing Login',role:'editor',request_id:crypto.randomUUID()}),
 }));
 assert.equal((await sent.json()).state,'sent');
 assert.equal(backend.state.signupResends.length,1);
 await backend.verifyInvite(signup);
 await h.emitEvent('SIGNED_IN',{...authSession(signup.id),access_token:signup.id});
 await act(async()=>{await h.site.revalidateSession();await delay(5);});
 assert.equal(h.renderer.root.findAllByProps({name:'password'}).length,0);
 const accept=h.renderer.root.findAllByType('button').find(button=>button.children.includes('Accept invitation'));
 assert.ok(accept);
 await act(async()=>{await accept.props.onClick();});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Your Home access is ready/);
 assert.equal(h.site.staffRole,'editor');
 assert.equal(h.backend.passwordCalls.length,0);
});

test('an expired staff verification link directs the recipient to an administrator for a resend',async t=>{
 const h=await harness(t,{guest:true,page:'invite',url:'https://staff.garyhome.vn/auth/invite#error=access_denied&error_code=otp_expired'});
 assert.match(JSON.stringify(h.renderer.toJSON()),/resend verification from Team Access/);
 assert.equal(h.renderer.root.findAllByType('form').length,0);
 assert.deepEqual(h.backend.authCalls,[]);
});

test('a verified login discovered during invitation submission stays assignable after a directory refresh',async t=>{
 const h=await harness(t);
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});
 const form=()=>h.renderer.root.findByProps({className:'admin-panel enquiry-form team-invite-form'});
 await act(async()=>{form().findByProps({name:'full_name'}).props.onChange({target:{value:'Returning colleague'}});});
 await act(async()=>{form().findByProps({name:'email'}).props.onChange({target:{value:'returning@gmail.com'}});});
 h.backend.invitationOutcome={state:'verified'};
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});await delay(5);});
 await act(async()=>{await slideButton(form()).props.onClick({detail:0});await delay(5);});
 await act(async()=>{h.browser.dispatchEvent(new Event('gary-staff-directory-changed'));await delay(5);});
 assert.ok(form().findAllByType('button').some(button=>elementText(button).includes('Assign staff role')));
 await act(async()=>{await form().props.onSubmit({preventDefault(){}});await delay(5);});
 const posts=h.backend.teamCalls.filter(call=>call.method==='POST');
 assert.deepEqual(posts.map(call=>call.input.mode),['assign']);
 assert.equal(Object.hasOwn(posts[0].input,'password'),false);
});

test('staff can reveal their own sign-in password and clear it to restore masking',async t=>{
 const h=await harness(t,{guest:true,page:'staff'});
 const form=()=>h.renderer.root.findByProps({'aria-label':'Staff account access'});
 await act(async()=>form().findByProps({'aria-label':'Show password'}).props.onClick({preventDefault(){}}));
 assert.equal(form().findByProps({name:'password'}).props.type,'text');
 await act(async()=>h.site.setLanguage('vi'));
 assert.ok(h.renderer.root.findByProps({'aria-label':'Ẩn mật khẩu'}));
 const input=h.renderer.root.findByProps({name:'password'});
 await act(async()=>input.props.onChange({target:{value:''}}));
 assert.equal(h.renderer.root.findByProps({name:'password'}).props.type,'password');
});

test('the public header About Us menu excludes agent and testimonial links',async t=>{
 const h=await harness(t,{page:'header',path:'/'});
 const trigger=()=>h.renderer.root.findByProps({'aria-controls':'about-navigation-links'});await act(async()=>trigger().props.onClick());assert.equal(trigger().props['aria-expanded'],true);
 const menu=h.renderer.root.findByProps({id:'about-navigation-links'}),paths=menu.findAllByType('a').map(n=>n.props.href);assert.deepEqual(paths,['/en/services','/en/vinhomes','/en/tips-and-news','/en/contact','/en/landlords']);assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Our Agents|Testimonials/);
 await act(async()=>h.site.setLanguage('vi'));assert.ok(h.renderer.root.findByProps({id:'about-navigation-links'}).findAllByType('a').some(link=>link.props.href==='/vi/services'&&link.children.includes('Dịch vụ khác')));
 const event=new Event('keydown');Object.defineProperty(event,'key',{value:'Escape'});await act(async()=>h.browser.dispatchEvent(event));assert.equal(h.renderer.root.findByProps({id:'about-navigation-links'}).props.inert,true);
});
test('the landlord page translates and submits through the private introduction API',async t=>{
 const h=await harness(t,{page:'landlords'});const form=h.renderer.root.findByType('form');assert.ok(h.renderer.root.findAllByType('input').some(n=>n.props.name==='owner_name'));
 const fields={owner_name:'Property Owner',email:'owner@example.invalid',phone:'',message:'Apartment in Hanoi available for rental.',address:'12 Example Street, Hanoi',district_slug:'tay-ho',property_type:'Apartment',bedrooms:'2',bathrooms:'1',area_sqm:'75',expected_rent:'800',consent:'on',website:''};
 await act(async()=>{await form.props.onSubmit({preventDefault(){},currentTarget:{fields}});await delay(5);});assert.equal(h.backend.landlordCalls.length,2);assert.equal(h.backend.landlordCalls[1].body.action,'finalize');assert.equal(h.backend.landlordCalls[1].body.details.property_type,'Apartment');assert.equal(h.backend.landlordCalls[1].headers.get('authorization'),'Bearer test-token');
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Đã nhận thông tin bất động sản/);
});


test('Tips & News links original sourced articles and undated rental guides in both languages',async t=>{
 const h=await harness(t,{page:'tips'});const paths=h.renderer.root.findAllByType('a').map(n=>n.props.href).filter(x=>x?.startsWith('/en/tips-and-news/'));assert.equal(new Set(paths).size,6);assert.ok(paths.includes('/en/tips-and-news/viewing-checklist'));
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/CẨM NANG THUÊ NHÀ/);assert.equal(h.renderer.root.findAllByType('time').length,3);assert.equal(h.renderer.root.findAllByType('time')[0].props.dateTime,'2026-10-26');
});

test('landlord uploads keep the draft and completed files across language changes and manual retry',async t=>{
 const h=await harness(t,{page:'landlords'}),fields={owner_name:'Property Owner',email:'owner@example.invalid',phone:'',address:'12 Example Street, Hanoi',district_slug:'tay-ho',property_type:'Apartment',bedrooms:'2',bathrooms:'1',area_sqm:'75',expected_rent:'800',message:'Current property details for the review.',consent:'on',website:''};
 const fileInput=()=>h.renderer.root.findByProps({type:'file'}),submit=()=>h.renderer.root.findByType('form').props.onSubmit({preventDefault(){},currentTarget:{fields}});
 const files=[new File([new Uint8Array(128)],'first.png',{type:'image/png'}),new File([new Uint8Array(128)],'second.png',{type:'image/png'})];
 await act(async()=>fileInput().props.onChange({target:{files,value:'selected'}}));h.backend.privateUploadError='second.png';
 await act(async()=>{await submit();await delay(5);});assert.equal(h.backend.privateUploads.length,2);assert.equal(h.backend.landlordCalls.length,1);assert.ok(h.renderer.root.findAllByProps({role:'alert'}).length);
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findAllByProps({className:'landlord-file-list'})[0].findAllByType('li').length,2);assert.equal(h.backend.privateUploads.length,2);
 h.backend.privateUploadError=null;await act(async()=>{await submit();await delay(5);});assert.equal(h.backend.privateUploads.length,3);assert.equal(h.backend.privateUploads[2].name,'second.png');assert.equal(h.backend.landlordCalls.filter(call=>call.body.action==='prepare').length,1);assert.equal(h.backend.landlordCalls.filter(call=>call.body.action==='finalize').length,1);assert.match(JSON.stringify(h.renderer.toJSON()),/Đã nhận thông tin bất động sản/);
});
test('Services uses a cover with different image bytes from the home hero',async t=>{
 const h=await harness(t,{page:'services'});const image=h.renderer.root.findByProps({className:'about-section-hero'}).findByType('img');assert.notEqual(image.props.src,fixture.settings.hero_image);assert.notDeepEqual(fs.readFileSync(path.join(base,'public',image.props.src)),fs.readFileSync(path.join(base,'public',fixture.settings.hero_image)));
});

test('the private property queue preserves a review during translation and only reloads when requested',async t=>{
 const h=await harness(t),id='record-1';h.backend.rows.landlord_submissions=[{id,address:'12 Example Street',owner_name:'Private Owner',email:'private@example.invalid',phone:'',district_slug:'tay-ho',property_type:'Apartment',bedrooms:2,bathrooms:1,area_sqm:75,expected_rent:800,currency:'USD',message:'Private property introduction.',status:'new',assigned_to:null,staff_notes:'Existing note',listing_id:null,created_at:'2026-10-26T00:00:00Z'}];
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Introduced properties'}).props.onClick();await delay(5);});
 const list=()=>h.renderer.root.findByProps({className:'landlord-records'});await act(async()=>{list().findByType('button').props.onClick();await delay(5);});const notes=h.renderer.root.findByProps({name:'staff_notes'});
 const count=()=>h.backend.privateReads.filter(table=>table==='landlord_submissions').length;const before=count();assert.equal(before,1);
 await act(async()=>{h.site.setLanguage('vi');await delay(25);});assert.equal(count(),before);assert.equal(h.renderer.root.findByProps({name:'staff_notes'}),notes);assert.match(JSON.stringify(h.renderer.toJSON()),/Bất động sản được giới thiệu/);
 const form=h.renderer.root.findByProps({className:'editor-form landlord-review'});await act(async()=>{await form.props.onSubmit({preventDefault(){},currentTarget:{fields:{decision:'reviewing',staff_notes:'A new internal note',assignee:''}}});await delay(5);});const saved=h.backend.rpcCalls.filter(call=>call.name==='review_landlord_submission');assert.equal(saved.length,1);assert.equal(saved[0].args.notes,'A new internal note');assert.equal(count(),before);assert.equal(saved[0].args.assignee,null);
 await h.emit(null);assert.equal(h.renderer.root.findAllByProps({className:'landlord-review'}).length,0);
});

test('admin directory shows peer admins with no management controls and filters out owner accounts',async t=>{
 const h=await harness(t,{role:'admin'});h.backend.teamRows=['owner','admin','manager','editor'].map(role=>({user_id:'directory-'+role,display_name:'Directory '+role,email:role+'@gmail.com',role,active:true,confirmed:true}));
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});const rows=h.renderer.root.findAllByProps({className:'team-member'});assert.equal(rows.length,3);assert.ok(!rows.some(row=>row.findByType('strong').children.join('')==='Directory owner'));
 const peer=rows.find(row=>row.findByType('strong').children.join('')==='Directory admin');assert.ok(peer);assert.equal(peer.findAllByType('button').length,0);assert.match(peer.findByProps({className:'team-protected'}).children.filter(child=>typeof child==='string').join(''),/View only/);
 const manager=rows.find(row=>row.findByType('strong').children.join('')==='Directory manager');assert.ok(manager.findAllByType('button').length>0);assert.equal(h.backend.teamCalls.filter(call=>call.method!=='GET').length,0);
 await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Chỉ xem/);
});
test('staff can see a read-only peer directory without creation, access or password controls',async t=>{
 const h=await harness(t,{role:'editor'});h.backend.teamRows=['owner','admin','manager','editor','editor'].map((role,index)=>({user_id:'directory-'+index,display_name:'Directory '+role+' '+index,email:'directory'+index+'@gmail.com',role,active:true,confirmed:true}));
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Team access'}).props.onClick();await delay(5);});const rows=h.renderer.root.findAllByProps({className:'team-member'});assert.equal(rows.length,2);assert.ok(rows.every(row=>row.findByType('strong').children.join('').startsWith('Directory editor')));assert.equal(h.renderer.root.findAllByProps({className:'admin-panel enquiry-form team-invite-form'}).length,0);assert.ok(rows.every(row=>row.findAllByType('button').length===0));
 const count=h.backend.teamCalls.length;await act(async()=>{h.site.setLanguage('vi');await delay(10);});assert.equal(h.backend.teamCalls.length,count);assert.match(JSON.stringify(h.renderer.toJSON()),/Bạn có thể xem các nhân viên khác/);
});

test('guest favourites automatically merge into the logged-in account without duplicates or replacing existing saves',async t=>{
 const ids=fixture.properties.slice(0,3).map(p=>p.id),h=await harness(t,{guest:true,customer:true,publicOnly:true,storage:{'gary-saved':JSON.stringify([ids[0],ids[1],ids[0]])}});h.backend.rows.saved_homes=[{user_id:'customer',property_id:ids[2]}];
 await h.emit(authSession('customer'));await act(async()=>{await delay(35);});assert.deepEqual(new Set(h.site.saved),new Set(ids));const writes=h.backend.calls.filter(call=>call.table==='saved_homes'&&call.method==='upsert');assert.equal(writes.length,1);assert.ok(writes[0].payload.every(row=>row.user_id==='customer'));assert.equal(h.stored.get('gary-saved'),undefined);
 await h.emit(authSession('customer'));assert.equal(h.backend.calls.filter(call=>call.table==='saved_homes'&&call.method==='upsert').length,1);assert.deepEqual(new Set(h.site.saved),new Set(ids));
});
test('failed guest-favourite sync retains the cache and supports a manual retry without automatic write loops',async t=>{
 const id=fixture.properties[0].id,h=await harness(t,{guest:true,customer:true,publicOnly:true,storage:{'gary-saved':JSON.stringify([id])}});h.backend.writeErrors.set('saved_homes',new Error('Offline'));await h.emit(authSession('customer'));await act(async()=>{await delay(25);});assert.ok(h.stored.get('gary-saved')?.includes(id));assert.ok(h.site.savedError);const before=h.backend.calls.filter(call=>call.table==='saved_homes'&&call.method==='upsert').length;await act(async()=>h.site.setLanguage('vi'));assert.equal(h.backend.calls.filter(call=>call.table==='saved_homes'&&call.method==='upsert').length,before);
 h.backend.writeErrors.delete('saved_homes');await act(async()=>{await h.site.importSaved();await delay(10);});assert.ok(h.site.saved.includes(id));assert.equal(h.stored.get('gary-saved'),undefined);
});
test('a pending guest-favourite transfer never crosses into another account',async t=>{
 const id=fixture.properties[0].id,h=await harness(t,{guest:true,customer:true,publicOnly:true,storage:{'gary-saved':JSON.stringify([id])}}),pending=deferred();h.backend.writes.set('saved_homes',pending);await h.emit(authSession('customer'));await h.emit(authSession('other-customer'));assert.ok(!h.site.saved.includes(id));assert.equal(h.backend.calls.filter(call=>call.table==='saved_homes'&&call.method==='upsert').length,1);
 await act(async()=>{pending.resolve({data:[{property_id:id}],error:null});await delay(10);});assert.equal(h.site.user.id,'other-customer');assert.ok(!h.site.saved.includes(id));assert.ok(h.stored.get('gary-saved')?.includes(id));
});

test('Apartments opens on desktop hover with the same menu behavior as About Us',async t=>{
 const h=await harness(t,{guest:true,page:'header',path:'/'}),apartments=()=>h.renderer.root.findByProps({className:'district-navigation'}),about=()=>h.renderer.root.findByProps({className:'about-navigation'}),apartmentTrigger=()=>h.renderer.root.findByProps({'aria-controls':'apartment-districts'}),aboutTrigger=()=>h.renderer.root.findByProps({'aria-controls':'about-navigation-links'});
 await act(async()=>apartments().props.onPointerEnter({pointerType:'mouse'}));assert.equal(apartmentTrigger().props['aria-expanded'],true);assert.equal(aboutTrigger().props['aria-expanded'],false);
 await act(async()=>about().props.onPointerEnter({pointerType:'mouse'}));assert.equal(apartmentTrigger().props['aria-expanded'],false);assert.equal(aboutTrigger().props['aria-expanded'],true);
 await act(async()=>apartments().props.onPointerEnter({pointerType:'mouse'}));await act(async()=>apartments().props.onPointerLeave({pointerType:'mouse'}));assert.equal(apartmentTrigger().props['aria-expanded'],false);
 await act(async()=>apartments().props.onPointerEnter({pointerType:'touch'}));assert.equal(apartmentTrigger().props['aria-expanded'],false);
 await act(async()=>apartmentTrigger().props.onClick());assert.equal(apartmentTrigger().props['aria-expanded'],true);
 await act(async()=>apartments().props.onBlur({currentTarget:{contains:()=>false},relatedTarget:null}));assert.equal(apartmentTrigger().props['aria-expanded'],true,'touch blur must keep the apartment menu open');
 await act(async()=>apartments().props.onBlur({currentTarget:{contains:()=>false},relatedTarget:{}}));assert.equal(apartmentTrigger().props['aria-expanded'],false);
});

test('About Us opens on desktop hover, closes outside its container and stays click-operated on touch',async t=>{
 const h=await harness(t,{guest:true,page:'header',path:'/'}),about=()=>h.renderer.root.findByProps({className:'about-navigation'}),trigger=()=>h.renderer.root.findByProps({'aria-controls':'about-navigation-links'});
 await act(async()=>about().props.onPointerEnter({pointerType:'mouse'}));assert.equal(trigger().props['aria-expanded'],true);await act(async()=>about().props.onPointerLeave({pointerType:'mouse'}));assert.equal(trigger().props['aria-expanded'],false);await act(async()=>about().props.onPointerEnter({pointerType:'touch'}));assert.equal(trigger().props['aria-expanded'],false);await act(async()=>trigger().props.onClick());assert.equal(trigger().props['aria-expanded'],true);await act(async()=>about().props.onBlur({currentTarget:{contains:()=>false},relatedTarget:{}}));assert.equal(trigger().props['aria-expanded'],false);
 const nav=h.renderer.root.findByProps({id:'site-navigation'}),items=nav.children.filter(child=>typeof child!=='string');assert.deepEqual(items.slice(0,3).map(item=>item.props.className),['desktop-favourites','district-navigation','about-navigation']);assert.ok(items[3].props.className.includes('header-feedback'));assert.equal(items[3].props.href,'/feedback');
});

test('touch blur keeps About links mounted until the visitor follows a destination',async t=>{
 const h=await harness(t,{guest:true,page:'header',path:'/'}),about=()=>h.renderer.root.findByProps({className:'about-navigation'}),trigger=()=>h.renderer.root.findByProps({'aria-controls':'about-navigation-links'});
 await act(async()=>trigger().props.onClick());
 await act(async()=>about().props.onBlur({currentTarget:{contains:()=>false},relatedTarget:null}));
 assert.equal(trigger().props['aria-expanded'],true,'touch blur must not remove the tapped destination before click');
 const links=about().findAllByType('a');assert.ok(links.length>0);
 const destination=links.find(link=>link.props.href==='/en/contact');assert.ok(destination);
 await act(async()=>destination.props.onClick());assert.equal(trigger().props['aria-expanded'],false);
});

test('area links retain their rental context through translation and enquiry submission',async t=>{
 const h=await harness(t,{guest:true,page:'contact',url:'https://gary.example/contact?area=cau-giay',path:'/contact'}),form=h.renderer.root.findByType('form'),message=form.findByProps({name:'message'});
 assert.match(JSON.stringify(h.renderer.toJSON()),/Rental search in Cầu Giấy/);
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findByType('form'),form);assert.equal(form.findByProps({name:'message'}),message);assert.match(JSON.stringify(h.renderer.toJSON()),/Tìm nhà thuê tại Cầu Giấy/);
 const fields={name:'A customer',email:'customer@example.invalid',phone:'',message:'Near my office, please.',preferred_date:'',consent:'on',website:''};
 await act(async()=>{await form.props.onSubmit({preventDefault(){},currentTarget:{fields}});await delay(5);});assert.equal(h.backend.enquiryPosts.length,1);assert.equal(h.backend.enquiryPosts[0].data.message,'Tìm nhà thuê tại Cầu Giấy\n\nNear my office, please.');
});

test('restaurant and office consultancy links translate and open the real contact flow',async t=>{
 const h=await harness(t,{page:'services'}),links=()=>h.renderer.root.findAllByType('a').filter(n=>/^\/(en|vi)\/contact\?service=/.test(n.props.href));assert.deepEqual(links().map(n=>n.props.href),['/en/contact?service=restaurant','/en/contact?service=office']);assert.match(JSON.stringify(h.renderer.toJSON()),/Opening a restaurant/);await act(async()=>h.site.setLanguage('vi'));assert.match(JSON.stringify(h.renderer.toJSON()),/Mở văn phòng/);assert.deepEqual(links().map(n=>n.props.href),['/vi/contact?service=restaurant','/vi/contact?service=office']);
});

test('commercial enquiries preserve their draft through translation and send the selected service to the inbox',async t=>{
 const h=await harness(t,{guest:true,page:'contact',url:'https://gary.example/contact?service=restaurant',path:'/contact'}),form=h.renderer.root.findByType('form'),message=form.findByProps({name:'message'});assert.match(JSON.stringify(h.renderer.toJSON()),/Restaurant opening consultancy/);
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findByType('form'),form);assert.equal(form.findByProps({name:'message'}),message);assert.match(JSON.stringify(h.renderer.toJSON()),/Tư vấn mở nhà hàng/);
 const fields={name:'A customer',email:'customer@example.invalid',phone:'',message:'A small restaurant space in Hanoi.',preferred_date:'',consent:'on',website:''};await act(async()=>{await form.props.onSubmit({preventDefault(){},currentTarget:{fields}});await delay(5);});assert.equal(h.backend.enquiryPosts.length,1);assert.equal(h.backend.enquiryPosts[0].data.message,'Tư vấn mở nhà hàng\n\nA small restaurant space in Hanoi.');assert.equal(h.backend.enquiryPosts[0].data.kind,'general');assert.equal(h.backend.enquiryPosts[0].data.property_id,null);
});

test('Vinhomes enquiries carry the exact apartment reference and still require a customer message',async t=>{
 const h=await harness(t,{customer:true,page:'contact',url:'https://gary.example/contact?project=smart-city',path:'/contact'}),form=h.renderer.root.findByType('form');assert.match(JSON.stringify(h.renderer.toJSON()),/Vinhomes Smart City · S403 · GH202/);const fields={name:'A customer',email:'customer@example.invalid',message:'',consent:'on',website:''};await act(async()=>{await form.props.onSubmit({preventDefault(){},currentTarget:{fields}});await delay(5);});assert.equal(h.backend.enquiryPosts?.length||0,0);
 fields.message='Please arrange a viewing for this home.';await act(async()=>{await form.props.onSubmit({preventDefault(){},currentTarget:{fields}});await delay(5);});assert.equal(h.backend.enquiryPosts.length,1);assert.equal(h.backend.enquiryPosts[0].data.message,'Vinhomes Smart City · S403 · GH202\n\nPlease arrange a viewing for this home.');assert.equal(h.backend.enquiryPosts[0].headers.get('authorization'),'Bearer test-token');
});


test('Studio opens help requests from the menu, and a notice opens its own request',async t=>{
 const h=await harness(t),request=(id,name)=>({id,reference:'GARY-'+id,kind:'help',name,email:'',phone:'+84 912 345 678',message:'I need a home.',services:[],representative:'',rating:null,status:'new',staff_note:'',updated_by_name:'',created_at:'2026-12-30T03:00:00Z',updated_at:'2026-12-30T03:00:00Z'});
 const words=node=>typeof node==='string'?node:node.children.map(words).join(''),forms=()=>h.renderer.root.findAllByProps({className:'editor-form submission-review-editor'}).map(words);
 const menu=()=>act(async()=>{h.renderer.root.findByProps({'aria-label':'Help requests'}).props.onClick();await delay(5);}),reads=()=>h.backend.privateReads.filter(table=>table==='help_requests').length;
 h.backend.rows.help_requests=[request('r1','Taylor'),request('r2','Robin')];h.backend.notifications=[{id:'n1',created_at:'2026-12-30T03:00:00Z',action:'help.received',category:'help',details:{record_id:'r2'},unread:true}];
 assert.equal(reads(),0,'nothing is read until the page opens');
 await menu();assert.equal(reads(),1);assert.equal(h.renderer.root.findByProps({className:'submission-records'}).findAllByType('button').length,2);assert.deepEqual(forms(),[]);
 await act(async()=>{h.renderer.root.findByProps({className:'icon-button studio-notification-trigger'}).props.onClick();await delay(5);});
 await act(async()=>{h.renderer.root.findAllByType('button').find(button=>words(button).startsWith('New help request')).props.onClick();await delay(5);});
 assert.equal(forms().length,1);assert.match(forms()[0],/^Robin/);
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Client Database'}).props.onClick();await delay(5);});await menu();assert.deepEqual(forms(),[],'the menu opens the list again');
});

test('Studio groups listings and galleries under rentals and separates assistance and editorial work',async t=>{
 const h=await harness(t),nav=h.renderer.root.findByProps({className:'branched-menu studio-branched-menu'});
 const children=label=>nav.findByProps({'aria-label':label}).parent.findAllByType('button').map(n=>n.props['data-id']).filter(Boolean);
 assert.deepEqual(children('Rentals & content'),['properties','landlords','neighbourhoods','rental-content']);assert.deepEqual(children('Customer care'),['enquiries','requests','customers','feedback']);assert.deepEqual(children('Assistance & publishing'),['assistance','news','tips']);
 assert.equal(nav.findAllByProps({'data-id':'media'}).length,0);
 await act(async()=>nav.findByProps({'aria-label':'Listings'}).props.onClick());const workspace=h.renderer.root.findByProps({'aria-label':'Listing workspace'});await act(async()=>workspace.findAllByType('button')[1].props.onClick());assert.ok(h.renderer.root.findByProps({className:'admin-media-grid'}));assert.equal(nav.findByProps({'aria-label':'Listings'}).props['aria-current'],'page');
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findAllByProps({'aria-label':'Hỗ trợ & biên tập'}).length,1);assert.equal(h.renderer.root.findAllByProps({'aria-label':'Thành viên & thư viện'}).length,1);
});

test('gallery sections separate feedback screenshots and retain a feedback draft across tabs and translation',async t=>{
 const h=await harness(t);await act(async()=>h.site.setContent(previous=>({...previous,activities:JSON.parse(fs.readFileSync(path.join(base,'data/activities.json'),'utf8'))})));
 await act(async()=>h.renderer.root.findByProps({'aria-label':'People & galleries'}).props.onClick());const gallery=()=>h.renderer.root.findByProps({className:'rental-cms'}),tabs=()=>gallery().findByProps({'aria-label':h.site.language==='vi'?'Mục nội dung':'Content section'}).findAllByType('button');assert.equal(tabs().length,3);assert.equal(gallery().findAllByProps({className:'rental-cms-row'}).length,17);
 await act(async()=>tabs()[2].props.onClick());assert.equal(gallery().findAllByProps({className:'rental-cms-row'}).length,1);await act(async()=>gallery().findByProps({className:'rental-cms-row'}).props.onClick());const caption=gallery().findAllByType('textarea')[0];await act(async()=>caption.props.onChange({target:{value:'Approved screenshot caption draft'}}));await act(async()=>tabs()[1].props.onClick());await act(async()=>tabs()[2].props.onClick());assert.equal(gallery().findAllByType('textarea')[0].props.value,'Approved screenshot caption draft');await act(async()=>h.site.setLanguage('vi'));assert.equal(gallery().findAllByType('textarea')[0].props.value,'Approved screenshot caption draft');
 await act(async()=>{gallery().findByType('form').props.onSubmit({preventDefault(){}});await delay(10);});assert.equal(h.backend.calls.filter(c=>c.table==='site_activities').at(-1).payload.category,'feedback');
});

test('news drafts survive language and session refresh, save privately and clear from public content after sign-out',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'News articles'}).props.onClick());await act(async()=>h.renderer.root.findAllByType('button').find(b=>b.children.includes('New article')).props.onClick());const form=h.renderer.root.findByType('form');await act(async()=>{form.findAllByType('input').find(input=>input.props.name==='article_slug').props.onChange({target:{value:'https://www.garyhome.vn/tips-and-news/private-editorial-ui-test'}});form.findByProps({name:'article_title_en'}).props.onChange({target:{value:'Private unfinished news draft'}});});
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findByType('form'),form);assert.equal(form.findByProps({name:'article_title_en'}).props.value,'Private unfinished news draft');await act(async()=>{await h.site.refresh();await delay(5);});assert.equal(form.findByProps({name:'article_title_en'}).props.value,'Private unfinished news draft');
 await act(async()=>{form.props.onSubmit({preventDefault(){}});await delay(10);});const saved=h.backend.calls.filter(c=>c.table==='editorial_articles').at(-1);assert.equal(saved.method,'insert');assert.equal(saved.payload.status,'draft');assert.equal(saved.payload.kind,'news');assert.ok(h.site.content.editorial.some(row=>row.slug==='private-editorial-ui-test'));await h.emit(null);assert.ok(h.site.content.editorial.every(row=>row.status==='published'));assert.ok(!h.site.content.editorial.some(row=>row.slug==='private-editorial-ui-test'));
});

test('rental-tip edits made during a slow save remain a draft with the latest concurrency timestamp',async t=>{
 const h=await harness(t,{role:'manager'});await act(async()=>h.renderer.root.findByProps({'aria-label':'Rental tips'}).props.onClick());await act(async()=>h.renderer.root.findByProps({className:'admin-panel editorial-list'}).findAllByType('button')[0].props.onClick());const form=()=>h.renderer.root.findByType('form');assert.ok(!form().findAllByType('button').some(b=>b.children.includes('Delete article')));const current=h.site.content.editorial.find(row=>'https://www.garyhome.vn/tips-and-news/'+row.slug===form().findAllByType('input').find(input=>input.props.name==='article_slug').props.value),pending=deferred(),stamp='2026-10-26T18:00:00.123456Z';assert.ok(current);h.backend.writes.set('editorial_articles',pending);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});await act(async()=>form().findByProps({name:'article_title_en'}).props.onChange({target:{value:'A newer unsaved rental tip title'}}));await act(async()=>{pending.resolve({data:{...current,updated_at:stamp},error:null});await delay(10);});assert.equal(form().findByProps({name:'article_title_en'}).props.value,'A newer unsaved rental tip title');h.backend.writes.delete('editorial_articles');await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});const calls=h.backend.calls.filter(c=>c.table==='editorial_articles');assert.equal(calls.length,2);assert.equal(calls[1].filters.updated_at,stamp);assert.equal(calls[1].payload.title_en,'A newer unsaved rental tip title');
});

test('editorial publication errors translate in place and preserve the incomplete draft',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findByProps({'aria-label':'News articles'}).props.onClick());await act(async()=>h.renderer.root.findByProps({className:'admin-panel editorial-list'}).findAllByType('button')[0].props.onClick());const form=h.renderer.root.findByType('form');await act(async()=>form.findByProps({name:'article_title_vi'}).props.onChange({target:{value:''}}));await act(async()=>{form.props.onSubmit({preventDefault(){}});await delay(5);});assert.match(JSON.stringify(h.renderer.root.findByProps({role:'alert'}).children),/Before publishing/);assert.equal(h.backend.calls.filter(c=>c.table==='editorial_articles').length,0);await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findByType('form'),form);assert.equal(form.findByProps({name:'article_title_vi'}).props.value,'');assert.match(JSON.stringify(h.renderer.root.findByProps({role:'alert'}).children),/Trước khi đăng/);
});


test('fresh editorial page props update a persistent public snapshot without discarding private staff drafts',async t=>{
 const original=fixture.editorial[0],newRow={...original,id:'fresh-public-story',slug:'fresh-public-story',title_en:'Freshly published story'},serverRows=[...fixture.editorial,newRow],draft={...original,id:'private-draft',slug:'private-draft',status:'draft',title_en:'Private local article'};
 const h=await harness(t,{page:'tips',editorialPageRows:serverRows,deferPage:true});await act(async()=>h.site.setContent(previous=>({...previous,editorial:[...fixture.editorial,draft]})));await h.mountPage();assert.ok(h.site.content.editorial.some(a=>a.id===newRow.id));assert.ok(h.site.content.editorial.some(a=>a.id===draft.id));assert.ok(h.renderer.root.findAllByType('a').some(a=>a.props.href==='/en/tips-and-news/fresh-public-story'));const before=h.backend.privateReads.filter(table=>table==='editorial_articles').length;await act(async()=>h.site.setLanguage('vi'));assert.equal(h.backend.privateReads.filter(table=>table==='editorial_articles').length,before);await h.emit(null);assert.ok(h.site.content.editorial.some(a=>a.id===newRow.id));assert.ok(!h.site.content.editorial.some(a=>a.id===draft.id));
});


test('a notification read started before Mark all read cannot restore stale unread badges',async t=>{
 const h=await harness(t,{page:'staff'});
 const row={id:'test-notification',created_at:'2026-10-27T09:00:00Z',action:'enquiry_created',category:'enquiries',details:{},unread:true};h.backend.notifications=[row];
 await act(async()=>{h.browser.dispatchEvent(new Event('gary-team-access-changed'));await delay(5);});
 await act(async()=>{h.renderer.root.findByProps({className:'icon-button studio-notification-trigger'}).props.onClick();await delay(5);});
 const mark=deferred();h.backend.rpcPending.set('mark_studio_notifications_read',mark);
 await act(async()=>{h.renderer.root.findAllByType('button').find(b=>b.children.includes('Mark all read')).props.onClick();await delay(5);});
 const stale=deferred();h.backend.rpcPending.set('get_studio_notifications',stale);
 await act(async()=>{h.browser.dispatchEvent(new Event('gary-team-access-changed'));await delay(5);});
 h.backend.rpcPending.delete('get_studio_notifications');h.backend.notifications=[{...row,unread:false}];
 await act(async()=>{mark.resolve({error:null});await delay(5);});
 await act(async()=>{stale.resolve({data:{items:[row],unread_count:1},error:null});await delay(5);});
 assert.equal(h.renderer.root.findAllByProps({className:'notification-count'}).length,0);assert.equal(h.renderer.root.findAllByProps({className:'notification-unread-dot'}).length,0);
});


test('password visibility can be enabled before typing and resets when an uncontrolled login is cleared',async t=>{
 const h=await harness(t,{guest:true,page:'staff'});
 const input=()=>h.renderer.root.findByProps({name:'password'});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Show password'}).props.onClick({preventDefault(){}}));assert.equal(input().props.type,'text');
 await act(async()=>input().props.onChange({target:{value:'An exact staff password'}}));assert.equal(input().props.type,'text');
 await act(async()=>input().props.onChange({target:{value:''}}));assert.equal(input().props.type,'password');
});


test('both signed-in portals expose bilingual help and customers have no upload controls',async t=>{
 const h=await harness(t,{customer:true});
 await act(async()=>{h.renderer.root.findAllByType('button').find(b=>b.children.includes('How to use')).props.onClick();await delay(5);});
 const help=()=>h.renderer.root.findByProps({'aria-label':'How to use Gary Home'});
 assert.ok(help().findAllByType('h3').some(n=>n.children.some(c=>c?.props?.children==='Find a home and save your favourites')));
 assert.equal(help().findAllByType('input').some(n=>n.props.type==='file'),false);assert.equal(help().findAllByType('button').some(n=>n.children.includes('Add guide')),false);
 const reads=h.backend.privateReads.filter(table=>table==='portal_guides').length;await act(async()=>h.site.setLanguage('vi'));
 assert.ok(h.renderer.root.findByProps({'aria-label':'Hướng dẫn sử dụng Gary Home'}));assert.equal(h.backend.privateReads.filter(table=>table==='portal_guides').length,reads);
});

test('the owner creates, uploads and publishes a guide without losing a bilingual draft',async t=>{
 const h=await harness(t,{page:'staff'});
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Help & onboarding'}).props.onClick();await delay(5);});
 await act(async()=>h.renderer.root.findAllByType('button').find(b=>b.children.includes('Manage guides')).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(b=>b.props['aria-label']?.startsWith('Edit guide:')).props.onClick());
 assert.equal(h.renderer.root.findByProps({'aria-label':'Upload guide files'}).props.disabled,true);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Close editor'}).props.onClick());
 await act(async()=>{h.renderer.root.findAllByType('button').find(b=>b.children.includes('Add guide')).props.onClick();await delay(5);});
 const form=()=>h.renderer.root.findByProps({className:'enquiry-form help-editor-form'});
 await act(async()=>{form().findByProps({name:'guide_title_en'}).props.onChange({target:{value:'A real owner walkthrough'}});form().findByProps({name:'guide_title_vi'}).props.onChange({target:{value:'Hướng dẫn của chủ sở hữu'}});form().findByProps({name:'guide_body_en'}).props.onChange({target:{value:'1. Open Listings and check the property ID.'}});form().findByProps({name:'guide_body_vi'}).props.onChange({target:{value:'1. Mở Tin đăng và kiểm tra mã tin.'}});});
 await act(async()=>{h.site.setLanguage('vi');});assert.equal(form().findByProps({name:'guide_title_en'}).props.value,'A real owner walkthrough');
 await act(async()=>{form().findByProps({'aria-label':'Tải tệp hướng dẫn'}).props.onChange({target:{files:[new File(['real-pdf-test'],'walkthrough.pdf',{type:'application/pdf'})],value:'selected'}});await delay(10);});
 assert.equal(h.backend.helpUploads.length,1);assert.equal(h.backend.rows.portal_guide_files.length,1);assert.ok(h.backend.calls.find(c=>c.table==='portal_guide_files').payload.guide_version);
 await act(async()=>{await hold(form(),'publish');await delay(5);});
 assert.equal(h.renderer.root.findAllByProps({className:'help-editor-dialog'}).length,0);assert.equal(h.backend.rows.portal_guides.find(g=>g.title_en==='A real owner walkthrough').published,true);assert.match(JSON.stringify(h.renderer.toJSON()),/Đã lưu và xuất bản hướng dẫn/);
});

test('lower staff roles can read onboarding but never get its manager controls',async t=>{
 const h=await harness(t,{page:'staff',role:'admin'});
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Help & onboarding'}).props.onClick();await delay(5);});
 const help=h.renderer.root.findByProps({'aria-label':'How to use Gary Home'});
 assert.equal(help.findAllByType('button').some(b=>b.children.includes('Add guide')||b.children.includes('Manage guides')),false);
 assert.equal(h.backend.calls.some(c=>['portal_guides','portal_guide_files'].includes(c.table)),false);
});

test('the help viewer signs private files on demand and clears them on role changes',async t=>{
 const h=await harness(t,{page:'staff'}),guide=h.backend.rows.portal_guides.find(g=>g.audience==='staff');
 guide.files=[{id:'help-pdf',guide_id:guide.id,storage_path:'owner/'+guide.id+'/help.pdf',mime_type:'application/pdf',original_name:'private-onboarding.pdf',size_bytes:100,created_at:'2026-10-28'}];
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Help & onboarding'}).props.onClick();await delay(5);});assert.equal(h.backend.helpSigned,undefined);
 await act(async()=>h.renderer.root.findAllByType('button').find(b=>b.children.includes(guide.title_en)).props.onClick());
 await act(async()=>{h.renderer.root.findByProps({className:'help-file'}).props.onClick();await delay(5);});
 assert.equal(h.backend.helpSigned.length,2);assert.ok(h.backend.helpSigned.every(call=>call.bucket==='portal-guides'&&call.expires===900));assert.match(h.renderer.root.findByType('iframe').props.src,/private.example.invalid/);const source=h.renderer.root.findByType('iframe').props.src;await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findByType('iframe').props.src,source);assert.equal(h.backend.helpSigned.length,2);
 h.backend.role='manager';await h.emit(authSession('owner'));assert.equal(h.renderer.root.findAllByProps({className:'help-media-dialog'}).length,0);
});

async function openHelpWithLatency(h,open){
 h.backend.latency=5;
 const reads=()=>(h.backend.privateReads??[]).filter(table=>table==='portal_guides').length;
 const settle=async()=>{for(let i=0;i<8;i++)await act(async()=>{await delay(5);});};
 await act(async()=>{open();});await settle();
 const opened=reads();await settle();
 assert.equal(opened,1);assert.equal(reads(),1);assert.equal(h.site.sessionPhase,'ready');
 assert.doesNotMatch(JSON.stringify(h.renderer.toJSON()),/Loading your guides|Restoring your session/);
 assert.ok(h.renderer.root.findAllByProps({className:'help-guide-card'}).length>0);
}

test('owner help loads guides once under network latency without cycling session recovery',async t=>{
 const h=await harness(t,{page:'staff'});
 await openHelpWithLatency(h,()=>h.renderer.root.findByProps({'aria-label':'Help & onboarding'}).props.onClick());
});

test('customer help loads guides once under network latency without cycling session recovery',async t=>{
 const h=await harness(t,{customer:true});
 await openHelpWithLatency(h,()=>h.renderer.root.findAllByType('button').find(b=>b.children.includes('How to use')).props.onClick());
});

for(const portal of ['customer','staff'])test(`${portal} help never lists a video that was deleted, and keeps the guide's other files`,async t=>{
 const h=await harness(t,portal==='customer'?{customer:true}:{page:'staff',role:'editor'});
 const file=(id,mime_type,original_name)=>({id,guide_id:'walkthrough',storage_path:'owner/walkthrough/'+original_name,mime_type,original_name,size_bytes:100,created_at:'2026-10-28T09:53:46Z'});
 const guide=(id,title_en,files)=>({id,title_en,title_vi:title_en,summary_en:'Summary',summary_vi:'Summary',body_en:'Written steps',body_vi:'Written steps',audience:'both',minimum_role:null,published:true,sort_order:1000,files,created_at:'2026-10-28T09:53:12Z',updated_at:'2026-10-28T09:55:23Z'});
 h.backend.rows.portal_guides.push(guide('walkthrough','Whole walkthrough',[file('old-video','video/mp4','home_website_manual.mp4'),file('steps','application/pdf','steps.pdf')]),guide('video-only','Recording only',[file('old-clip','video/webm','clip.webm')]));
 await openHelpWithLatency(h,()=>portal==='customer'?h.renderer.root.findAllByType('button').find(b=>b.children.includes('How to use')).props.onClick():h.renderer.root.findByProps({'aria-label':'Help & onboarding'}).props.onClick());
 const text=()=>JSON.stringify(h.renderer.toJSON()),card=title=>JSON.stringify(h.renderer.root.findAllByProps({className:'help-guide-card'}).find(node=>node.findAllByType('button').some(b=>b.children.includes(title))).findByProps({className:'help-card-bottom'}).findAllByType('span').map(node=>node.children));
 assert.equal(h.renderer.root.findAllByProps({className:'help-intro'}).length,1);assert.equal(h.renderer.root.findAllByType('video').length,0);assert.equal(h.backend.helpSigned,undefined,'opening help asks for no file');
 assert.match(card('Whole walkthrough'),/1 visual resources/);assert.doesNotMatch(card('Recording only'),/visual resources/);
 const open=title=>act(async()=>h.renderer.root.findAllByType('button').find(b=>b.children.includes(title)).props.onClick());
 await open('Whole walkthrough');assert.equal(h.renderer.root.findAllByProps({className:'help-file'}).length,1);assert.match(text(),/steps\.pdf/);assert.doesNotMatch(text(),/home_website_manual|\.mp4/);
 await open('All guides');await open('Recording only');assert.equal(h.renderer.root.findAllByProps({className:'help-attachments'}).length,0);assert.match(text(),/Written steps/);
});

test('Gary apps follow the public-header language without opening authentication',async t=>{
 const h=await harness(t,{page:'header',path:'/',guest:true});
 const summary=()=>h.renderer.root.findAllByType('summary').find(node=>node.props['aria-label']===(h.site.language==='vi'?'Khám phá các trang và dịch vụ Gary':'Explore Gary apps and services'));
 await act(async()=>summary().props.onClick({preventDefault(){}}));assert.equal(h.renderer.root.findAllByType('details').filter(node=>node.props.open).length,1);
 await act(async()=>h.site.setLanguage('vi'));assert.equal(h.renderer.root.findAllByType('details').filter(node=>node.props.open).length,1);assert.match(JSON.stringify(h.renderer.toJSON()),/Việc làm giảng dạy, tuyển dụng/);
 const links=h.renderer.root.findAllByType('a');assert.ok(links.some(node=>node.props.href==='https://jobs.garyhome.vn/'));assert.ok(links.some(node=>node.props.href==='https://visa.garyhome.vn/'));assert.equal(h.backend.authCalls.length,0);
});


test('a late guest import keeps a newer favourite removal and reserves only imported additions',async t=>{
 const [a,b]=fixture.properties.slice(0,2).map(p=>p.id),h=await harness(t,{guest:true,customer:true,publicOnly:true,storage:{'gary-saved':JSON.stringify([a,b])}});
 h.backend.rows.saved_homes=[{user_id:'customer',property_id:a}];
 const waiting=deferred();h.backend.writes.set('saved_homes',waiting);
 await h.emit(authSession('customer'));await act(async()=>{await delay(10);});
 assert.ok(h.site.saved.includes(a));assert.ok(!h.site.saved.includes(b));assert.deepEqual(h.site.pendingSaved,[b]);
 const before=h.backend.calls.length;await act(async()=>h.site.toggleSaved(b));assert.equal(h.backend.calls.length,before,'pending import must not race another upsert');
 h.backend.writes.delete('saved_homes');
 await act(async()=>{h.site.toggleSaved(a);await delay(15);});assert.ok(!h.site.saved.includes(a));
 await act(async()=>{waiting.resolve({data:[{property_id:b}],error:null});await delay(15);});
 assert.deepEqual(h.site.saved,[b]);assert.deepEqual(h.site.pendingSaved,[]);assert.equal(h.stored.get('gary-saved'),undefined);
 assert.ok(!h.backend.rows.saved_homes.some(row=>row.property_id===a));
});

test('CRM drafts survive same-account reauthentication but clear on explicit sign-out or another account',async t=>{
 const h=await harness(t);
 const openCustomers=async()=>{await act(async()=>{h.renderer.root.findByProps({'aria-label':'Client Database'}).props.onClick();await delay(10);});};
 const detail=()=>h.renderer.root.findByProps({className:'admin-panel customer-detail'});
 const add=async value=>{await act(async()=>h.renderer.root.findAllByType('button').find(b=>b.children.includes('Add customer')).props.onClick());await act(async()=>detail().findAllByType('input')[0].props.onChange({target:{value}}));};
 await openCustomers();await add('Unsaved CRM draft');
 await h.emit(null);await h.emit(authSession('owner'));assert.equal(detail().findAllByType('input')[0].props.value,'Unsaved CRM draft');
 await h.emit(null);await h.emit(authSession('another-owner'));assert.equal(h.renderer.root.findAllByProps({className:'admin-panel customer-detail'}).length,0);
 await openCustomers();await add('Another private draft');
 const account=staffAccount(h);await account.toggle();
 await act(async()=>{account.panel().findByProps({className:'header-account-signout'}).props.onClick();await delay(10);});
 await h.emit(authSession('another-owner'));assert.equal(h.renderer.root.findAllByProps({className:'admin-panel customer-detail'}).length,0);
});

test('Customers Refresh loads newly arrived enquiry-only contacts as well as profiles and CRM records',async t=>{
 const h=await harness(t);await act(async()=>{h.renderer.root.findByProps({'aria-label':'Client Database'}).props.onClick();await delay(10);});
 h.backend.rows.enquiries=[{id:'new-enquiry',property_id:null,name:'New Guest Customer',email:'new@example.invalid',phone:'',message:'Please contact me about a rental',preferred_date:null,kind:'contact',consent:true,status:'new',created_at:'2026-11-01T00:00:00Z',user_id:null,appointment_at:null,customer_update:'',cancelled_at:null,enquiry_notes:[]}];
 await act(async()=>{h.renderer.root.findByProps({className:'customer-toolbar'}).findAllByType('button').find(b=>b.children.includes('Refresh')).props.onClick();await delay(15);});
 assert.equal(h.site.enquiries.length,1);assert.ok(h.renderer.root.findAll(n=>n.type==='strong'&&n.children.includes('New Guest Customer')).length);
 assert.ok(h.backend.privateReads.includes('customer_profiles'));assert.ok(h.backend.privateReads.includes('customer_records'));
});

test('Studio and customer directory load past the API row cap without dropping later rows',async t=>{
 const h=await harness(t,{rowCap:1});
 h.backend.rows.properties=fixture.properties.slice(0,3);h.backend.rows.enquiries=[0,1,2].map(i=>({id:'page-enquiry-'+i,property_id:null,name:'Guest '+i,email:'guest'+i+'@example.invalid',phone:'',message:'A private enquiry',kind:'contact',consent:true,status:'new',created_at:'2026-11-01T00:00:00Z',user_id:null,enquiry_notes:[]}));
 h.backend.rows.customer_profiles=[0,1,2].map(i=>({user_id:'page-profile-'+i,full_name:'Profile '+i,email:'profile'+i+'@example.invalid',phone:'',updated_at:'2026-11-01T00:00:00Z'}));
 h.backend.rows.customer_records=[0,1,2].map(i=>({customer_key:'manual:'+i,user_id:null,name:'Record '+i,email:'record'+i+'@example.invalid',phone:'',stage:'new',follow_up_on:null,notes:'',updated_at:'2026-11-01T00:00:00Z'}));
 await act(async()=>{await h.site.refresh();await delay(5);});assert.equal(h.site.content.properties.length,3);assert.equal(h.site.enquiries.length,3);
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Client Database'}).props.onClick();await delay(15);});
 assert.equal(h.renderer.root.findAll(n=>n.type==='button'&&typeof n.props.className==='string'&&n.props.className.startsWith('customer-row ')).length,9);
 for(const table of ['properties','enquiries','customer_profiles','customer_records']){
  const reads=h.backend.selects.filter(call=>call.table===table&&call.range);
  assert.ok(reads.some(call=>call.range[0]===2),table+' reads its last row');
  assert.ok(reads.some(call=>call.range[0]===0&&call.count)||reads.some(call=>call.range[0]===3),table+' stops only at an exact total or an empty page');
 }
});


test('Customers Refresh updates a selected conversation history without replacing unsaved CRM notes',async t=>{
 const h=await harness(t);
 const first={id:'selected-enquiry-1',property_id:null,name:'Selected Guest',email:'selected@example.invalid',phone:'',message:'First conversation',preferred_date:null,kind:'contact',consent:true,status:'new',created_at:'2026-11-01T00:00:00Z',user_id:null,appointment_at:null,customer_update:'',cancelled_at:null,enquiry_notes:[]};
 h.backend.rows.enquiries=[first];await act(async()=>{await h.site.refresh();h.renderer.root.findByProps({'aria-label':'Client Database'}).props.onClick();await delay(10);});
 await act(async()=>h.renderer.root.findAll(n=>n.type==='button'&&typeof n.props.className==='string'&&n.props.className.startsWith('customer-row '))[0].props.onClick());
 const detail=()=>h.renderer.root.findByProps({className:'admin-panel customer-detail'});
 await act(async()=>detail().findAllByType('textarea')[0].props.onChange({target:{value:'Keep this unsaved note'}}));
 assert.equal(detail().findByProps({className:'customer-history'}).findAllByType('button').length,1);
 h.backend.rows.enquiries.push({...first,id:'selected-enquiry-2',message:'Another conversation',created_at:'2026-11-01T01:00:00Z'});
 await act(async()=>{h.renderer.root.findByProps({className:'customer-toolbar'}).findAllByType('button').find(b=>b.children.includes('Refresh')).props.onClick();await delay(15);});
 assert.equal(detail().findByProps({className:'customer-history'}).findAllByType('button').length,2);
 assert.equal(detail().findAllByType('textarea')[0].props.value,'Keep this unsaved note');
});

test('quiet session revalidation preserves the Studio shell and editable draft',async t=>{
 const h=await harness(t);await h.editSettings('Draft kept during connection recovery');
 const sidebar=h.renderer.root.findByProps({className:'admin-sidebar'});
 const draft=h.renderer.root.findAllByType('textarea')[0],pending=deferred();h.backend.sessionRead=pending;
 const banners=()=>h.renderer.root.findAllByProps({className:'session-banner'});
 let restoring;await act(async()=>{restoring=h.site.reconnect();await delay(5);});
 assert.equal(h.site.sessionPhase,'ready');assert.equal(h.site.sessionResolved,true);assert.equal(banners().length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'lattice-pending'}).length,0);
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(h.renderer.root.findAllByType('textarea')[0],draft);
 assert.equal(h.renderer.root.findByProps({className:'admin-sidebar'}),sidebar);
 assert.equal(draft.props.disabled,undefined);assert.equal(draft.props.value,'Draft kept during connection recovery');
 await act(async()=>{h.network.onLine=false;h.browser.dispatchEvent(new Event('offline'));});
 assert.equal(h.site.sessionPhase,'offline');assert.equal(banners().length,1);assert.match(JSON.stringify(h.renderer.toJSON()),/ngoại tuyến|mất kết nối|chưa có kết nối|đang offline/i);
 h.backend.sessionRead=null;pending.resolve({data:{session:authSession('owner')},error:null});await act(async()=>{await restoring;});
 await act(async()=>{h.network.onLine=true;h.browser.dispatchEvent(new Event('online'));await delay(5);});
 assert.equal(h.site.sessionPhase,'ready');assert.equal(banners().length,0);assert.equal(draft.props.value,'Draft kept during connection recovery');
 assert.equal(h.renderer.root.findByProps({className:'admin-sidebar'}),sidebar);
});

test('authentication uses delayed bilingual Dots before the text-only session check and retry',async t=>{
 const pending=deferred(),auth=deferred();
 const h=await harness(t,{guest:true,path:'/admin',url:'https://gary.example/admin',configPending:pending,authPending:auth});
 const connection=h.renderer.root.findByProps({className:'lattice-pending'});
 assert.equal(h.site.sessionResolved,false);assert.equal(h.site.user,null);assert.equal(h.site.ready,false);
 assert.equal(connection.findAllByProps({className:'lattice-loader'}).length,0);
 assert.equal(connection.findByProps({role:'status'}).children.join(''),'Connecting to sign-in…');
 assert.equal(h.renderer.root.findAllByType('form').length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'admin-shell'}).length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'session-banner'}).length,0);
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(h.renderer.root.findByProps({className:'lattice-pending'}),connection);
 await act(async()=>{await delay(220);});
 const dots=connection.findByProps({className:'lattice-loader'});
 assert.equal(dots.props.style['--ll-n'],3);
 assert.equal(dots.findByProps({className:'lattice-loader__layer lattice-loader__run'}).children[1].props.style.animationDelay,'216ms');
 assert.equal(dots.findByProps({className:'lattice-loader__label'}).children.join(''),'Đang kết nối để đăng nhập…');
 await act(async()=>{pending.resolve();await delay(10);});
 const gate=h.renderer.root.findByProps({className:'session-placeholder'});
 assert.match(gate.findByProps({role:'status'}).children.join(''),/Đang kiểm tra quyền truy cập/);
 assert.equal(h.renderer.root.findAllByProps({className:'lattice-pending'}).length,0);
 await act(async()=>{auth.resolve({data:{session:null},error:new Error('Connection unavailable')});await delay(10);});
 assert.equal(gate.props['aria-busy'],false);
 const reconnect=gate.findByType('button');
 assert.equal(reconnect.children.join(''),'Kết nối lại');
 h.backend.sessionRead=null;
 await act(async()=>{reconnect.props.onClick();await delay(10);});
 assert.equal(h.site.sessionResolved,true);assert.equal(h.site.user,null);
 assert.equal(h.renderer.root.findAllByProps({className:'session-placeholder'}).length,0);
 assert.equal(h.renderer.root.findAllByType('form').length,1);
});

test('Studio starts delayed Ripple after session restoration and stops it on a failed initial load',async t=>{
 const auth=deferred(),data=deferred(),h=await harness(t,{path:'/admin',url:'https://gary.example/admin',authPending:auth});
 h.backend.pending.set('properties',data);
 assert.equal(h.site.sessionResolved,false);
 assert.equal(h.renderer.root.findAllByType('form').length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'admin-sidebar'}).length,0);
 h.backend.sessionRead=null;await act(async()=>{auth.resolve({data:{session:authSession('owner')},error:null});await delay(10);});
 const sidebar=h.renderer.root.findByProps({className:'admin-sidebar'});
 const workspace=()=>h.renderer.root.findAllByProps({className:'lattice-pending'});
 assert.equal(h.site.sessionResolved,true);assert.equal(h.site.editor,true);assert.equal(h.site.studioDataReady,false);
 assert.equal(h.renderer.root.findAllByProps({className:'session-placeholder'}).length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'lattice-loader'}).length,0);
 assert.match(workspace()[0].findByProps({className:'sr-only'}).children.join(''),/Loading staff workspace/);
 await act(async()=>{await delay(220);});
 assert.equal(workspace().length,1);
 const ripple=workspace()[0].findByProps({className:'lattice-loader'});
 assert.equal(ripple.props.style['--ll-n'],4);
 assert.equal(ripple.findByProps({className:'lattice-loader__layer lattice-loader__run'}).children[5].props.style.animationDelay,'0ms');
 assert.equal(workspace()[0].findByProps({className:'lattice-loader__label'}).children.join(''),'Loading staff workspace…');
 assert.equal(h.renderer.root.findByProps({className:'admin-sidebar'}),sidebar);
 await act(async()=>{data.resolve({data:null,error:new Error('Read failed')});await delay(10);});
 assert.equal(workspace().length,0);
 assert.match(h.renderer.root.findByProps({role:'alert'}).children.join(''),/Couldn’t load the staff workspace/);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Overview'}).props.onClick());
 assert.equal(workspace().length,0);
 h.backend.pending.delete('properties');
 const retry=h.renderer.root.findAllByType('button').find(node=>node.children.includes('Retry loading workspace'));
 await act(async()=>{retry.props.onClick();await delay(10);});
 assert.equal(h.site.studioDataReady,true);
 assert.equal(h.renderer.root.findByProps({className:'admin-sidebar'}),sidebar);
 assert.equal(h.renderer.root.findAllByProps({className:'lattice-pending'}).length,0);
});

test('Customer Portal uses one Ripple with its saved card skeleton and retries a failed read',async t=>{
 const auth=deferred(),saved=deferred(),profile=deferred();
 const h=await harness(t,{customer:true,path:'/account',url:'https://gary.example/account?tab=saved',authPending:auth});
 h.backend.pending.set('saved_homes',saved);
 h.backend.pending.set('customer_profiles',profile);
 await act(async()=>{auth.resolve({data:{session:authSession('customer')},error:null});await delay(10);});
 const loading=()=>h.renderer.root.findAllByProps({className:'lattice-pending'});
 assert.equal(loading().length,1);
 assert.equal(loading()[0].findAllByProps({className:'lattice-loader'}).length,0);
 assert.equal(loading()[0].findByProps({className:'content-skeleton content-skeleton--cards'}).props['aria-hidden'],'true');
 await act(async()=>{await delay(220);});
 assert.equal(loading()[0].findByProps({className:'lattice-loader'}).props.style['--ll-n'],4);
 assert.match(loading()[0].findByProps({role:'status'}).children.join(''),/Loading your saved homes/);
 await act(async()=>{saved.resolve({data:null,error:new Error('Read failed')});await delay(10);});
 assert.equal(loading().length,0);
 const retry=h.renderer.root.findAllByType('button').find(node=>node.children.includes('Retry loading saved homes'));
 h.backend.pending.delete('saved_homes');
 await act(async()=>{retry.props.onClick();await delay(10);});
 assert.equal(h.site.savedReady,true);assert.equal(loading().length,0);
 await act(async()=>{profile.resolve({data:null,error:null});await delay(10);});
});

test('public navigation reveals Orbit after a delay with one accessible status',async t=>{
 const h=await harness(t,{guest:true,page:'loading',path:'/vi/homes',url:'https://gary.example/vi/homes'});
 assert.equal(h.sessionReads,1);
 const pending=()=>h.renderer.root.findByProps({className:'page-loading'});
 const label=()=>h.renderer.root.findAllByProps({className:'lattice-loader__label'}).map(node=>node.children.join('')).join('');
 assert.equal(h.renderer.root.findAllByProps({className:'lattice-loader'}).length,0);
 assert.match(pending().findByProps({className:'sr-only'}).children.join(''),/Đang tải tin đăng/);
 const status=pending().findByProps({role:'status'});
 assert.equal(status.props['aria-busy'],undefined);
 assert.equal(pending().findByProps({className:'content-skeleton content-skeleton--catalogue'}).props['aria-hidden'],'true');
 await act(async()=>{await delay(220);});
 assert.match(label(),/Đang tải tin đăng/);
 const feedback=pending().findByProps({className:'lattice-feedback'});
 assert.equal(feedback.props['aria-hidden'],'true');
 const orbit=feedback.findByProps({className:'lattice-loader'});
 assert.equal(orbit.props.style['--ll-cycle'],'864ms');
 assert.equal(orbit.props.style['--ll-color'],'currentColor');
 assert.equal(orbit.props['data-status'],'working');
 assert.equal(pending().findByProps({role:'status'}),status);
 await h.navigate('/vi/homes/fixture');assert.match(label(),/Đang tải thông tin bất động sản/);
 await h.navigate('/en/contact');assert.match(label(),/Loading page…/);
 await h.navigate('/account');assert.equal(label(),'');
 assert.equal(h.sessionReads,1);
 assert.equal(h.renderer.root.findAllByProps({className:'session-banner'}).length,0);
 assert.equal(h.renderer.root.findAllByProps({className:'session-placeholder'}).length,0);
});

test('publishing R2 media waits for verified promotion and retains form edits on failure',async t=>{
 const publicOrigin='https://fixture.r2.dev',bucket='garyhome-r2-staging';
 const r2Config={provider:'r2',configured:true,bucket,publicOrigin,lifecycle:{draftBucket:bucket+'-drafts',deletionBucket:bucket+'-deletion'}};
 const original=fixture.properties.find(row=>row.status==='published'),url=`${publicOrigin}/properties/listings/${original.id}/30000000-0000-4000-8000-000000000001/room.jpg`;
 const h=await harness(t,{staffProperties:[{...original,images:[url]}],r2Config});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'});
 const field=form().findAllByType('label').find(node=>node.children.includes('Property title · English')).findByType('input');
 await act(async()=>field.props.onChange({target:{value:'Retained edited R2 title'}}));
 h.backend.r2PublishFails=true;
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(15);});
 assert.equal(h.backend.r2PublishCalls[0].savedWrites,0);assert.ok(form());
 assert.match(JSON.stringify(h.renderer.toJSON()),/Couldn’t confirm published media/);
 h.backend.r2PublishFails=false;
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(20);});
 assert.equal(h.backend.r2PublishCalls[1].savedWrites,0);
 assert.equal(h.site.content.properties.find(row=>row.id===original.id).title_en,'Retained edited R2 title');
 assert.equal(h.site.content.properties.find(row=>row.id===original.id).images[0],url);
});

test('R2 rename creates a draft replacement and retires the old object only after a successful save',async t=>{
 const publicOrigin='https://fixture.r2.dev',bucket='garyhome-r2-staging';
 const r2Config={provider:'r2',configured:true,bucket,publicOrigin,lifecycle:{draftBucket:bucket+'-drafts',deletionBucket:bucket+'-deletion'}};
 const original=fixture.properties.find(row=>row.status==='published'),url=`${publicOrigin}/properties/listings/${original.id}/30000000-0000-4000-8000-000000000001/room.jpg`;
 const h=await harness(t,{staffProperties:[{...original,images:[url]}],r2Config});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'});
 await act(async()=>form().findAllByType('label').find(node=>node.children.includes('New R2 filename')).findByType('input').props.onChange({target:{value:'renamed.jpg'}}));
 await act(async()=>{form().findAllByType('button').find(node=>node.children.includes('Rename photo')).props.onClick();await delay(15);});
 assert.equal(h.backend.r2CleanupCalls,undefined);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(20);});
 const renamed=`${publicOrigin}/properties/listings/${original.id}/30000000-0000-4000-8000-000000000009/renamed.jpg`;
 assert.deepEqual(h.site.content.properties.find(row=>row.id===original.id).images,[renamed]);
 assert.deepEqual(h.backend.r2CleanupCalls[0].removed,[url]);
});

test('saved R2 gallery removal persists the checkpoint and starts cleanup after the confirmed save',async t=>{
 const publicOrigin='https://fixture.r2.dev',r2Config={provider:'r2',configured:true,bucket:'garyhome-r2-staging',publicOrigin};
 const original=fixture.properties.find(row=>row.status==='published'),url=`${publicOrigin}/properties/listings/${original.id}/30000000-0000-4000-8000-000000000001/room.jpg`;
 const property={...original,images:[url,original.images[0]]};
 const target={ownerDocument:{hidden:false},disabled:false,closest:()=>null,focus(){}};
 const h=await harness(t,{staffProperties:[property],r2Config,r2CleanupFails:true,createNodeMock:node=>node.props['aria-label']==='Remove photo 1'?target:null});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'});
 await act(async()=>form().findByProps({'aria-label':'Remove photo 1'}).props.onClick({currentTarget:target,detail:0,preventDefault(){},stopPropagation(){}}));
 await act(async()=>form().findByProps({'aria-label':'Confirm removal of photo 1'}).props.onClick());
 assert.equal(h.backend.r2CleanupCalls,undefined,'editing keeps undo available until save');
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(20);});
 assert.deepEqual(h.backend.r2CleanupCalls,[{listingId:original.id,images:[original.images[0]],removed:[url]}]);
 assert.deepEqual(h.site.content.properties.find(row=>row.id===original.id).images,[original.images[0]]);
 assert.match(JSON.stringify(h.renderer.toJSON()),/R2 media deletion is queued for retry/);
});

test('admin image uploads retain originals and metadata through cover changes, reordering, saving and reopening',async t=>{
 const target={ownerDocument:{hidden:false,activeElement:null},disabled:false,isConnected:true,closest:()=>null,focus(){}};
 const h=await harness(t,{role:'admin',createNodeMock:node=>node.props.className==='editor-photo-remove'?target:null});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),photos=()=>form().findByProps({className:'editor-photo-grid'});
 const picker=()=>form().findAllByType('input').find(node=>node.props.type==='file'&&node.props.multiple);
 const names=['3-bedroom-apartment-tay-ho-1-2-3.JPG','Căn hộ Tây Hồ (Lake View) 02.jpg','Balcony.JPG'];
 const captions=()=>photos().findAll(node=>node.type==='figure'&&node.findAllByProps({className:'editor-photo-remove'}).length>0).map(photo=>photo.findByType('figcaption')).map(node=>node.findAllByType('span').at(-1).children.join(''));
 const sources=()=>photos().findAllByProps({className:'editor-photo-preview'}).map(node=>node.findByType('img').props.src);
 for(const name of names){
  h.backend.optimizePhoto=deferred();h.backend.upload=deferred();const target={files:[jpegFile(name)],value:'selected'};let pending;
  const status=()=>form().findAllByProps({role:'status'}).map(node=>node.children.join('')).find(text=>text.includes(name));
  await act(async()=>{pending=picker().props.onChange({target});await delay(5);});assert.equal(target.value,'');
  assert.equal(status(),`Optimizing ${name}…`);
  assert.equal(form().findByProps({role:'progressbar'}).props['aria-valuenow'],undefined);
  await act(async()=>{h.backend.optimizePhoto.resolve();await delay(5);});
  assert.equal(status(),`Uploading ${name}`);
  await act(async()=>h.backend.lastPhotoProgress({phase:'uploading',bytes:6,total:12,percent:50,startedAt:Date.now(),lastActivityAt:Date.now(),retrying:false}));
  assert.equal(form().findByProps({role:'progressbar'}).props['aria-valuenow'],50);
  await act(async()=>{h.backend.upload.resolve({data:{path:'image'},error:null});await pending;});
 }
 assert.deepEqual(captions(),names);assert.equal(h.backend.imageUploads.length,3);
 for(const [index,upload] of h.backend.imageUploads.entries()){assert.equal(upload.bucket,'property-media');assert.match(upload.path,/^properties\/listings\/[0-9a-f-]+\/[0-9a-f-]+\/[a-z0-9-]+\.jpg$/);assert.equal(upload.file.type,'image/jpeg');assert.equal(upload.options.metadata.original_filename,names[index]);}
 const originalSources=sources();
 await act(async()=>photos().findByProps({'aria-label':'Edit photo 3'}).props.onClick());
 const captionFields=()=>form().findByProps({className:'editor-photo-panel'}).findAllByType('textarea');
 await act(async()=>captionFields()[0].props.onChange({target:{value:'Garden from the balcony'}}));
 await act(async()=>photos().findByProps({'aria-label':'Set photo 2 as cover (move to first position)'}).props.onClick());
 assert.deepEqual(captions(),[names[1],names[0],names[2]]);
 await act(async()=>photos().findByProps({'aria-label':'Reorder photo 3'}).props.onKeyDown({key:'ArrowUp',preventDefault(){}}));
 assert.deepEqual(sources(),[originalSources[1],originalSources[2],originalSources[0]]);
 await act(async()=>photos().findByProps({'aria-label':'Remove photo 3'}).props.onClick({currentTarget:target,detail:0,preventDefault(){},stopPropagation(){}}));
 assert.equal(captions().length,3,'A tap asks for confirmation before removing');
 await act(async()=>photos().findByProps({'aria-label':'Confirm removal of photo 3'}).props.onClick());
 assert.deepEqual(captions(),[names[1],names[2]]);
 assert.equal(photos().findAllByType('figcaption').length,3,'the removed photo stays available to restore');
 assert.equal(captionFields()[0].props.value,'Garden from the balcony');
 assert.equal(h.backend.imageUploads.length,3);
 for(const [label,value] of [['Property title · English','Image filename QA'],['Property title · Vietnamese','Kiểm tra tên ảnh'],['Public location / street','Tây Hồ']])await act(async()=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input').props.onChange({target:{value}}));
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 const saved=h.backend.calls.find(call=>call.table==='properties').payload;
 assert.deepEqual(saved.images,[originalSources[1],originalSources[2]]);
 assert.deepEqual(saved.images.map(src=>saved.image_filenames[src]),[names[1],names[2]]);
 assert.equal(saved.image_metadata[originalSources[2]].description_en,'Garden from the balcony');
 const row=h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('strong').some(strong=>elementText(strong).includes('Image filename QA')));
 await act(async()=>row.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 assert.deepEqual(captions(),[names[1],names[2]]);
 await act(async()=>photos().findByProps({'aria-label':'Edit photo 2'}).props.onClick());
 assert.equal(captionFields()[0].props.value,'Garden from the balcony');
});

test('moving photo 19 to the cover persists through save, refresh and reopening',async t=>{
 const h=await harness(t,{role:'admin'});
 const images=Array.from({length:19},(_,index)=>`https://media.example/storage/v1/object/public/property-media/properties/reorder/room-${String(index+1).padStart(2,'0')}.jpg`);
 const filenames=Object.fromEntries(images.map((src,index)=>[src,`Room ${index+1}.JPG`]));
 const metadata={[images[18]]:{description_en:'Draft caption for photo 19'}};
 const listing={...fixture.properties[0],id:'photo-reorder-19',listing_code:'GH-900019',slug:'photo-reorder-listing',title_en:'Photo reorder listing',title_vi:'Tin sắp xếp ảnh',status:'draft',published_at:null,images,image_filenames:filenames,image_metadata:metadata};
 h.backend.rows.properties=[...structuredClone(fixture.properties),listing];
 await act(async()=>h.site.refresh());
 assert.equal(h.site.content.properties.find(row=>row.id===listing.id).image_filenames,undefined);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const row=()=>h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('strong').some(strong=>strong.children.includes(listing.title_en)||strong.findAllByType('a').some(link=>link.children.includes(listing.title_en))));
 await act(async()=>row().findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 assert.ok(h.backend.selects.some(read=>read.table==='properties'&&read.columns==='*'&&read.filters.id===listing.id));
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),photos=()=>form().findByProps({className:'editor-photo-grid'});
 const sources=()=>photos().findAllByProps({className:'editor-photo-preview'}).map(node=>node.findByType('img').props.src);
 const orders=()=>photos().findAllByProps({className:'editor-photo-order'}).map(node=>node.children.join(''));
 const caption=()=>form().findByProps({className:'editor-photo-panel'}).findAllByType('textarea')[0];
 assert.deepEqual(sources(),images);
 assert.equal(orders()[0],'COVER');
 await act(async()=>photos().findByProps({'aria-label':'Edit photo 19'}).props.onClick());
 await act(async()=>caption().props.onChange({target:{value:'Unsaved caption stays with this file'}}));
 for(let position=19;position>16;position-=1)await act(async()=>photos().findByProps({'aria-label':`Reorder photo ${position}`}).props.onKeyDown({key:'ArrowUp',preventDefault(){}}));
 assert.equal(sources()[15],images[18]);
 assert.equal(orders()[15],'16');
 assert.equal(caption().props.value,'Unsaved caption stays with this file');
 for(let position=16;position>1;position-=1)await act(async()=>photos().findByProps({'aria-label':`Reorder photo ${position}`}).props.onKeyDown({key:'ArrowUp',preventDefault(){}}));
 const expected=[images[18],...images.slice(0,18)];
 assert.deepEqual(sources(),expected);
 assert.equal(orders()[0],'COVER');
 assert.equal(orders()[1],'2');
 assert.equal(caption().props.value,'Unsaved caption stays with this file');
 assert.equal(photos().findAllByType('figcaption')[0].findAllByType('span')[1].children.join(''),'room-19.jpg');
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(20);});
 const saved=h.backend.calls.filter(call=>call.table==='properties').at(-1);
 assert.equal(saved.method,'update');
 assert.deepEqual(saved.payload.images,expected);
 assert.deepEqual(saved.payload.image_filenames,filenames);
 assert.equal(saved.payload.image_metadata[images[18]].description_en,'Unsaved caption stays with this file');
 await act(async()=>row().findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 assert.deepEqual(sources(),expected);
 assert.equal(caption().props.value,'Unsaved caption stays with this file');
 const close=h.renderer.root.findAllByProps({'aria-label':'Close editor'});
 if(close.length)await act(async()=>close[0].props.onClick());
 h.backend.rows.properties=[...structuredClone(fixture.properties),saved.payload];
 await act(async()=>{await h.site.refresh();await delay(20);});
 await act(async()=>row().findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());
 assert.deepEqual(sources(),expected);
 assert.equal(orders()[0],'COVER');
 assert.equal(caption().props.value,'Unsaved caption stays with this file');
 assert.equal(photos().findAllByType('figcaption')[0].findAllByType('span')[1].children.join(''),'room-19.jpg');
});

test('a timed-out image identifies its full name and can be selected again without losing the draft',async t=>{
 const h=await harness(t,{role:'admin'});await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),picker=()=>form().findAllByType('input').find(node=>node.props.type==='file'&&node.props.multiple);
 const name='3-bedroom-apartment-tay-ho-lake-view-03.JPG',file=jpegFile(name);let pending;
 h.backend.upload=deferred();await act(async()=>{pending=picker().props.onChange({target:{files:[file],value:'selected'}});await delay(5);});
 await act(async()=>{h.backend.upload.resolve({data:null,error:{name:'RequestTimeoutError',message:'The request timed out.'}});await pending;});
 const error=()=>form().findByProps({className:'form-error image-upload-error'});assert.equal(error().findByType('strong').children.join(''),name);assert.match(error().findByType('span').children.join(''),/upload timed out/);
 await act(async()=>h.site.setLanguage('vi'));assert.match(error().findByType('span').children.join(''),/hết thời gian chờ/);assert.equal(error().findByType('strong').children.join(''),name);
 h.backend.upload=deferred();await act(async()=>{pending=picker().props.onChange({target:{files:[file],value:'selected'}});await delay(5);});
 await act(async()=>{h.backend.upload.resolve({data:{path:'image'},error:null});await pending;});
 assert.equal(form().findAllByProps({className:'form-error image-upload-error'}).length,0);assert.equal(form().findByProps({className:'editor-photo-grid'}).children.length,1);
});

test('a failed listing image batch retains each filename for retry',async t=>{
 const h=await harness(t,{role:'admin'});
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),picker=()=>form().findAllByType('input').find(node=>node.props.type==='file'&&node.props.multiple);
 const files=[jpegFile('first-room.jpg'),jpegFile('second-room.jpg')];let pending;
 h.backend.upload=deferred();await act(async()=>{pending=picker().props.onChange({target:{files,value:'selected'}});await delay(5);});
 await act(async()=>{h.backend.upload.resolve({data:null,error:{name:'RequestTimeoutError',message:'The request timed out.'}});await pending;});
 const error=form().findByProps({className:'form-error image-upload-error'});
 assert.deepEqual(error.findAllByType('strong').map(node=>node.children.join('')),files.map(file=>file.name));
 assert.equal(error.findAllByType('span').length,2);
 assert.ok(form().findAllByType('button').some(node=>node.children.includes('Retry upload')));
});

test('cancelling a listing upload stops the remaining files before closing the editor',async t=>{
 const h=await harness(t);await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const picker=h.renderer.root.findAllByType('input').find(node=>node.props.type==='file'&&node.props.multiple);h.backend.upload=deferred();let pending;
 await act(async()=>{pending=picker.props.onChange({target:{files:[jpegFile('first.JPG'),jpegFile('second.JPG')],value:'selected'}});await delay(5);});
 assert.equal(h.backend.imageUploads.length,1);
 const close=()=>h.renderer.root.findByProps({'aria-label':'Close editor'});assert.equal(close().props.disabled,true);
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Cancel upload')).props.onClick());
 await act(async()=>{h.backend.upload.resolve({data:{path:'image'},error:null});await pending;});assert.equal(h.backend.imageUploads.length,1);
 assert.equal(close().props.disabled,false);await act(async()=>close().props.onClick());
});

test('a successful photo batch completes without a circle mark, repeats, and the new published listing links to staging',async t=>{
 const origin='https://r2migration--garyhomerental.netlify.app';
 const h=await harness(t,{url:origin+'/admin',path:'/admin',portalOrigins:{public:origin,staff:origin}}),opened=[];
 h.browser.open=(...args)=>opened.push(args);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'}),picker=()=>form().findAllByType('input').find(node=>node.props.type==='file'&&node.props.multiple);
 assert.equal(h.renderer.root.findAllByProps({className:'editor-activity-slot'}).length,0);
 const field=label=>form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
 for(const [label,value] of [['Property title · English','Staging photo pilot'],['Property title · Vietnamese','Tin thử nghiệm'],['Public location / street','Tây Hồ']])await act(async()=>field(label).props.onChange({target:{value}}));
 assert.equal(form().findByProps({name:'listing_url'}).props.value,origin+'/homes/staging-photo-pilot');
 const uploadStatus=()=>form().findByProps({className:'listing-upload-status listing-photo-upload'});
 const statusRow=()=>uploadStatus().children.find(node=>node.props?.className==='listing-photo-upload-row');
 const filledContent=()=>uploadStatus().findByProps({className:'listing-photo-upload-filled-content'});
 async function batch(files,count){
  h.backend.upload=deferred();let pending;
  await act(async()=>{pending=picker().props.onChange({target:{files,value:'selected'}});await delay(5);});
  assert.equal(uploadStatus().props['data-phase'],'uploading');
  assert.equal(uploadStatus().findAllByProps({className:'status-mark'}).length,0);
  assert.ok(uploadStatus().findByProps({className:'listing-photo-upload-chip-fill'}).props['aria-hidden']);
  assert.equal(filledContent().findByType('p').children.join(''),statusRow().findByType('p').children.join(''));
  assert.equal(filledContent().findAllByProps({role:'status'}).length,0);
  assert.equal(filledContent().findAllByType('button').length,0);
  assert.equal(uploadStatus().findAllByType('button').length,1);
  if(count>1){
    assert.equal(statusRow().findByProps({className:'small muted'}).children.join(''),`Photo 1 of ${count}`);
    assert.equal(filledContent().findByProps({className:'small muted'}).children.join(''),`Photo 1 of ${count}`);
  }
  assert.equal(uploadStatus().findAllByProps({role:'progressbar'}).length,1);
  assert.equal(uploadStatus().findByProps({role:'progressbar'}).props['data-indeterminate'],true);
  await act(async()=>h.backend.lastPhotoProgress({phase:'uploading',bytes:5,total:10,percent:50,startedAt:Date.now(),lastActivityAt:Date.now(),retrying:false}));
  assert.equal(uploadStatus().findByProps({role:'progressbar'}).props['aria-valuenow'],50);
  assert.equal(statusRow().findByProps({className:'listing-photo-upload-percent'}).children.join(''),'50%');
  assert.equal(filledContent().findByProps({className:'listing-photo-upload-percent'}).children.join(''),'50%');
  assert.equal(uploadStatus().findByProps({className:'listing-photo-upload-fill'}).parent,filledContent().parent);
  const photoControls=picker().parent.parent;
  assert.equal(photoControls.findByProps({className:'listing-upload-status listing-photo-upload'}),uploadStatus());
  await act(async()=>h.backend.lastPhotoProgress({phase:'verifying',retrying:false}));
  assert.equal(uploadStatus().props['data-phase'],'verifying');
  assert.equal(uploadStatus().findByProps({role:'progressbar'}).props['data-indeterminate'],true);
  const timer=()=>statusRow().findByProps({className:'listing-photo-upload-time'}).children[0];
  const before=timer();await act(async()=>{await delay(150);});assert.notEqual(timer(),before);
  assert.equal(filledContent().findByProps({className:'listing-photo-upload-time'}).children[0],timer());
  await act(async()=>{h.backend.upload.resolve({data:{path:'image'},error:null});await pending;});
  assert.equal(uploadStatus().props['data-phase'],'done');
  assert.equal(uploadStatus().findAllByProps({role:'progressbar'}).length,0);
  assert.equal(uploadStatus().findByProps({role:'status'}).children.join(''),count===1?'Photo uploaded':`${count} photos uploaded`);
  assert.equal(uploadStatus().findAllByProps({className:'listing-photo-upload-check'}).length,0);
  assert.equal(uploadStatus().findAllByProps({className:'status-mark'}).length,0);
  assert.equal(filledContent().findByType('p').children.join(''),count===1?'Photo uploaded':`${count} photos uploaded`);
 }
 await batch([jpegFile('first.jpg'),jpegFile('second.jpg')],2);
 await batch([jpegFile('third.jpg')],1);
 await act(async()=>{await delay(2450);});
 assert.equal(form().findAllByProps({className:'listing-upload-status listing-photo-upload'}).length,0);
 await act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(10);});
 const savedDraft=h.backend.calls.filter(call=>call.table==='properties'&&call.method==='insert').at(-1).payload;
 const previewHref=origin+'/admin?preview='+savedDraft.id;
 const draftLink=h.renderer.root.findAllByProps({className:'listing-title-link'}).find(node=>node.children.includes('Staging photo pilot'));
 assert.equal(draftLink.props.href,previewHref);assert.equal(draftLink.props.target,'_blank');
 const previewAction=h.renderer.root.findAllByType('button').find(node=>node.children.includes('Preview listing'));
 await act(async()=>previewAction.props.onClick({detail:0}));
 assert.deepEqual(opened,[[previewHref,'_blank','noopener,noreferrer']]);
 const draftRow=h.renderer.root.findAllByType('tr').find(node=>node.findAllByType('a').some(link=>link.props.href===previewHref));
 await act(async()=>draftRow.findAllByType('button').find(node=>node.children.includes('Edit')).props.onClick());

 const publication=form().findAllByType('label').find(node=>node.children.includes('Publication status')).findAll(node=>typeof node.props.onValueChange==='function')[0];
 await act(async()=>publication.props.onValueChange('published'));
 const publish=form().findByProps({'data-hold-to-confirm':'publish'});
 await act(async()=>{await publish.parent.props.onHold({form:{reportValidity:()=>true}});await delay(10);});
 const href=origin+'/en/homes/staging-photo-pilot';
 const link=h.renderer.root.findAllByProps({className:'listing-title-link'}).find(node=>node.children.includes('Staging photo pilot'));
 assert.equal(link.props.href,href);assert.equal(link.props.target,'_blank');
 const view=h.renderer.root.findAllByType('button').find(node=>node.children.includes('View listing'));
 await act(async()=>view.props.onClick({detail:0}));
 assert.deepEqual(opened,[[previewHref,'_blank','noopener,noreferrer'],[href,'_blank','noopener,noreferrer']]);
});

test('a signed-in staff member can preview a saved draft without publishing or customer actions',async t=>{
 const id='20000000-0000-4000-8000-000000000001',origin='https://r2migration--garyhomerental.netlify.app';
 const draft={...fixture.properties[0],id,status:'draft',published_at:null,slug:'private-draft',title_en:'Private draft preview',images:['https://pub-test.r2.dev/test.webp']};
 const h=await harness(t,{path:'/admin',url:origin+'/admin?preview='+id,portalOrigins:{public:origin,staff:origin},previewId:id,staffProperties:[draft]});
 const preview=()=>h.renderer.root.findByProps({className:'staff-listing-preview'});
 assert.equal(preview().findByType('h1').children.join(''),'Private draft preview');
 assert.ok(h.backend.selects.some(row=>row.table==='properties'&&row.filters.id===id));
 assert.ok(preview().findAllByType('img').some(node=>node.props.src===draft.images[0]));
 assert.equal(preview().findAllByProps({className:'rental-detail-actions'}).length,0);
 assert.equal(preview().findAllByProps({className:'rental-detail-sidebar'}).length,0);
 await h.emit(null);
 assert.equal(h.renderer.root.findAllByProps({className:'staff-listing-preview'}).length,0);
});

test('opening a draft preview while signed out does not query its private listing',async t=>{
 const id='20000000-0000-4000-8000-000000000002';
 const h=await harness(t,{guest:true,path:'/admin',previewId:id});
 assert.equal(h.renderer.root.findAllByProps({className:'staff-listing-preview'}).length,0);
 assert.ok(!(h.backend.selects??[]).some(row=>row.table==='properties'&&row.filters.id===id));
});

test('listing thumbnails and titles use the same canonical localized URL and leave editing separate',async t=>{
 const h=await harness(t,{role:'admin',path:'/admin',url:'https://staff.garyhome.vn/admin'});
 const published={...fixture.properties[0],slug:'original-public-slug',title_en:'Renamed listing',title_vi:'Tin đã đổi tên',listing_type:'rent',status:'published',availability:'available'};
 const draft={...published,id:'draft-listing',slug:'saved-draft-slug',title_en:'Unpublished draft',title_vi:'Tin nháp',status:'draft'};
 const unavailable={...published,id:'unavailable-listing',slug:'unavailable-listing',title_en:'Unavailable rental',title_vi:'Tin đã đóng',availability:'unavailable'};
 h.backend.rows.properties=[published,draft,unavailable];
 await act(async()=>h.site.refresh());
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const table=()=>h.renderer.root.findByProps({className:'admin-table admin-table--listings'});
 const cell=title=>table().findAllByProps({className:'admin-property-cell'}).find(node=>{
  const heading=node.findByType('strong');
  return heading.children.includes(title)||heading.findAllByType('a').some(link=>link.children.includes(title));
 });
 const check=(language,title,label)=>{
  const propertyCell=cell(title);
  const thumbnail=propertyCell.findByProps({className:'listing-thumbnail-link'});
  const titleLink=propertyCell.findByProps({className:'listing-title-link'});
  const href=`https://www.garyhome.vn/${language}/homes/${published.slug}`;
  assert.equal(thumbnail.props.href,href);
  assert.equal(titleLink.props.href,href);
  assert.equal(thumbnail.props['aria-label'],label);
  assert.equal(thumbnail.findByType('img').props.alt,'');
  for(const link of [thumbnail,titleLink]){assert.equal(link.props.target,'_blank');assert.equal(link.props.rel,'noopener noreferrer');assert.equal(link.props.onClick,undefined);}
  const actions=propertyCell.parent.parent.findByProps({className:'row-actions'});
  assert.equal(actions.findByType('a').props.href,href);
  assert.ok(actions.findAllByType('button').some(button=>button.children.includes(language==='en'?'Edit':'Chỉnh sửa')));
 };
 check('en','Renamed listing','View Renamed listing');
 const previewLink=cell(draft.title_en).findByProps({className:'listing-title-link'});
 assert.equal(previewLink.props.href,`https://staff.garyhome.vn/admin?preview=${draft.id}`);
 assert.equal(previewLink.props.target,'_blank');
 assert.equal(cell(unavailable.title_en).parent.parent.findAllByType('a').length,0);
 await act(async()=>h.site.setLanguage('vi'));
 check('vi','Tin đã đổi tên','Xem Tin đã đổi tên');
 const actions=cell(draft.title_vi).parent.parent.findByProps({className:'row-actions'});
 await act(async()=>actions.findAllByType('button').find(button=>button.children.includes('Chỉnh sửa')).props.onClick());
 assert.ok(h.renderer.root.findByProps({className:'editor-form'}));
});

test('listing editor puts Save Listing first and waits for a confirmed write',async t=>{
 const h=await harness(t,{role:'admin'});
 await act(async()=>h.renderer.root.findAllByType('button').find(node=>node.children.includes('Add new listing')).props.onClick());
 const form=()=>h.renderer.root.findByProps({className:'editor-form'});
 const actions=()=>form().findByProps({className:'editor-actions gw-editor-actions listing-editor-actions'}).findAllByType('button');
 const submit=()=>act(async()=>{form().props.onSubmit({preventDefault(){}});await delay(5);});
 const toast=()=>JSON.stringify(h.renderer.toJSON());
 assert.deepEqual(actions().map(button=>button.props.type),['submit','button']);
 assert.deepEqual(actions().map(button=>button.props['data-button-variant']),['save-draft','cancel']);
 assert.deepEqual(actions()[0].findAllByType('span').map(node=>node.children.join('')),['Save Listing','Save']);
 assert.match(actions()[1].props.className,/\bbutton-outline\b/);
 await act(async()=>h.site.setLanguage('vi'));
 assert.deepEqual(actions()[0].findAllByType('span').map(node=>node.children.join('')),['Lưu tin đăng','Lưu']);
 assert.ok(actions()[1].children.includes('Hủy'));
 await act(async()=>h.site.setLanguage('en'));
 await submit();
 assert.match(form().findByProps({role:'alert'}).children.join(''),/both property titles/);
 assert.equal(h.backend.calls.filter(call=>call.table==='properties').length,0);

 for(const [label,value] of [['Property title · English','Save hierarchy test'],['Property title · Vietnamese','Thử lưu tin đăng'],['Public location / street','Tây Hồ']]){
  const input=form().findAllByType('label').find(node=>node.children.includes(label)).findByType('input');
  await act(async()=>input.props.onChange({target:{value}}));
 }
 const unconfirmed=deferred();
 h.backend.writes.set('properties',unconfirmed);
 await submit();
 assert.ok(actions()[0].children.includes('Saving…'));
 assert.equal(actions()[0].props['aria-busy'],true);
 assert.ok(actions().every(button=>button.props.disabled));
 assert.doesNotMatch(toast(),/Listing draft saved\./);
 await act(async()=>{unconfirmed.resolve({data:null,error:null});await delay(5);});
 assert.match(form().findByProps({role:'alert'}).children.join(''),/save could not be confirmed/);
 assert.ok(actions().every(button=>!button.props.disabled));
 assert.doesNotMatch(toast(),/Listing draft saved\./);

 const confirmed=deferred();
 h.backend.writes.set('properties',confirmed);
 await submit();
 const saved=h.backend.calls.filter(call=>call.table==='properties').at(-1).payload;
 assert.equal(saved.title_en,'Save hierarchy test');
 await act(async()=>{confirmed.resolve({data:{...saved,listing_code:'GH-900001'},error:null});await delay(5);});
 assert.match(toast(),/Listing draft saved\./);
});

test('listing management shows localized creation times and verified creator snapshots rather than editable contacts',async t=>{
 const h=await harness(t,{url:'https://garyhome.vn/admin'}),record=h.site.content.properties[0];
 h.backend.rows.property_creation_records=[{property_id:record.id,created_at:'2026-11-10T18:04:00Z',actor_name:'Recorded original poster'}];
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Overview'}).props.onClick());
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const table=()=>h.renderer.root.findByProps({className:'admin-table admin-table--listings'});
 const content=node=>typeof node==='string'?node:(node?.children||[]).map(content).join(' ');
 assert.match(content(table().findByType('thead')),/Created/);assert.match(content(table().findByType('thead')),/Posted by/);
 assert.match(content(table()),/Recorded original poster/);assert.match(content(table()),/01:04\s+GMT\+7/);assert.match(content(table()),/Not recorded/);
 await act(async()=>h.site.setLanguage('vi'));
 assert.match(content(table().findByType('thead')),/Ngày tạo/);assert.match(content(table().findByType('thead')),/Người đăng/);
 assert.match(content(table()),/Recorded original poster/);assert.match(content(table()),/Chưa được ghi nhận/);
 assert.ok(table().findAllByType('time').some(node=>node.props.dateTime==='2026-11-10T18:04:00.000Z'));
});

test('staff filter listings by neighbourhoods, created date and a typed name in both languages',async t=>{
 const h=await harness(t,{url:'https://garyhome.vn/admin',openFilters:true});
 const all=h.site.content.properties,[early,late,unnamed]=all;
 h.backend.rows.property_creation_records=[
  {property_id:early.id,created_at:'2026-12-09T17:30:00Z',actor_name:'Nguyễn Thùy Linh'},
  {property_id:late.id,created_at:'2026-12-20T03:00:00Z',actor_name:'Linh Đan'},
  {property_id:unnamed.id,created_at:'2026-12-20T03:00:00Z',actor_name:null}];
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Overview'}).props.onClick());
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick();await delay(5);});
 const table=()=>h.renderer.root.findByProps({className:'admin-table admin-table--listings'});
 const rows=()=>table().findByType('tbody').findAllByProps({className:'admin-property-cell'}).map(node=>node.findByType('small').children[0]);
 const ids=listings=>listings.map(row=>row.listing_code);
 const button=label=>table().findByProps({className:'listing-column-filter','aria-label':label});
 // One filter with its controls, found through the button that opens it.
 const filter=label=>button(label).parent.parent.parent;
 const field=(label,name)=>filter(label).findAllByType('label').find(node=>node.children.includes(name)).findByType('input');
 const tick=(label,name)=>act(async()=>field(label,name).props.onChange());
 const pick=(label,name,value)=>act(async()=>field(label,name).props.onChange({target:{value}}));
 const type=(label,value)=>act(async()=>filter(label).findByProps({type:'search'}).props.onChange({target:{value}}));
 const clear=label=>act(async()=>filter(label).findByProps({className:'listing-filter-reset'}).props.onClick());
 const labels=['Filter neighbourhood','Filter price','Filter status','Filter created at','Filter posted by'];
 assert.deepEqual(rows(),ids(all));
 for(const label of labels)assert.equal(button(label).props['data-active'],'false');
 const icons=labels.map(label=>button(label).findByType('svg').props.className);
 assert.equal(new Set(icons).size,5,'every filter has its own icon');assert.match(icons[2],/lucide-funnel/);

 const inAreas=(...slugs)=>ids(all.filter(row=>slugs.includes(row.district_slug)));
 await tick('Filter neighbourhood','Tây Hồ');
 const areas='Neighbourhood filter, active';
 assert.ok(rows().length&&rows().length<all.length);assert.deepEqual(rows(),inAreas('tay-ho'));
 await tick(areas,'Long Biên');assert.deepEqual(rows(),inAreas('tay-ho','long-bien'));
 for(const name of ['Cầu Giấy','Hoàn Kiếm'])await tick(areas,name);
 assert.equal(field(areas,'Đống Đa').props.disabled,false);
 await tick(areas,'Đống Đa');
 assert.equal(filter(areas).findAllByProps({type:'checkbox',checked:true}).length,5);
 assert.equal(field(areas,'Ba Đình').props.disabled,true);assert.equal(field(areas,'Tây Hồ').props.disabled,false);
 await tick(areas,'Ba Đình');assert.deepEqual(rows(),inAreas('tay-ho','long-bien'),'a sixth neighbourhood is not added');
 await tick(areas,'Tây Hồ');assert.deepEqual(rows(),inAreas('long-bien'));assert.equal(field(areas,'Ba Đình').props.disabled,false);
 await clear(areas);assert.deepEqual(rows(),ids(all));assert.equal(button('Filter neighbourhood').props['data-active'],'false');

 await type('Filter posted by','linh');assert.deepEqual(rows(),ids([early,late]));
 const posted='Posted by filter, active';
 await type(posted,'nguyen');assert.deepEqual(rows(),ids([early]));
 await type(posted,'nobody');assert.deepEqual(rows(),[]);
 assert.match(JSON.stringify(h.renderer.toJSON()),/No properties match this search\./);
 await type(posted,'Linh');
 await pick('Filter created at','To date','2026-12-10');assert.deepEqual(rows(),ids([early]),'the recorded time is 00:30 on 10 December in Hanoi');
 await pick('Created at filter, active','From date','2026-12-11');assert.deepEqual(rows(),[]);
 await pick('Created at filter, active','To date','');assert.deepEqual(rows(),ids([late]));

 await act(async()=>h.site.setLanguage('vi'));
 assert.deepEqual(rows(),ids([late]));
 const search=filter('Bộ lọc người đăng đang bật').findByProps({type:'search'});
 assert.equal(search.props.value,'Linh');assert.equal(search.props['aria-label'],'Tìm theo tên');
 assert.equal(field('Bộ lọc ngày tạo đang bật','Từ ngày').props.value,'2026-12-11');
 assert.match(filter('Lọc khu vực').findByType('legend').children.join(''),/tối đa 5/);
 await clear('Bộ lọc người đăng đang bật');assert.deepEqual(rows(),ids([late,unnamed]));
});

test('staff sort listings latest or earliest first together with price and the other filters',async t=>{
 const h=await harness(t,{url:'https://garyhome.vn/admin',openFilters:true});
 const listing=(id,price,created_at,status='published')=>({...fixture.properties[0],id,slug:id,listing_code:id,price,price_max:null,price_vnd:null,price_vnd_max:null,currency:'USD',price_period:'month',status,created_at});
 h.backend.rows.properties=[listing('noon',500,'2026-12-10T05:00:00Z'),listing('new',900,'2026-12-20T08:00:00Z'),listing('morning',700,'2026-12-10T02:00:00Z'),listing('newer',500,'2026-12-20T09:00:00Z','draft')];
 await act(async()=>h.site.refresh());
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick();await delay(5);});
 const table=()=>h.renderer.root.findByProps({className:'admin-table admin-table--listings'});
 const rows=()=>table().findByType('tbody').findAllByProps({className:'admin-property-cell'}).map(node=>node.findByType('small').children[0]);
 const option=name=>table().findAllByType('label').find(node=>node.children.includes(name)).findByType('input');
 const tick=name=>act(async()=>option(name).props.onChange());
 const text=node=>typeof node==='string'?node:(node.children||[]).map(text).join('');
 const header=name=>table().findAllByProps({className:'listing-column-label'}).find(node=>text(node).startsWith(name)).parent;
 const sorted=()=>['Price','Created at'].map(name=>header(name).props['aria-sort']);
 const notes=()=>table().findAllByType('p').map(text).filter(note=>note.startsWith('Sorted by'));
 const reset=name=>act(async()=>header(name).findByProps({className:'listing-filter-reset'}).props.onClick());
 assert.deepEqual(rows(),['noon','new','morning','newer']);assert.deepEqual(sorted(),['none','none']);

 await tick('Latest First');assert.deepEqual(rows(),['newer','new','noon','morning']);assert.deepEqual(sorted(),['none','descending']);
 assert.equal(header('Created at').findByProps({className:'listing-column-filter'}).props['aria-label'],'Created at filter, active');
 await tick('Published');assert.deepEqual(rows(),['new','noon','morning']);
 await act(async()=>option('Max / month').props.onChange({target:{value:'800'}}));assert.deepEqual(rows(),['noon','morning']);
 await tick('Earliest First');assert.deepEqual(rows(),['morning','noon']);assert.deepEqual(sorted(),['none','ascending']);
 await tick('All');await reset('Price');assert.deepEqual(rows(),['morning','noon','new','newer']);assert.deepEqual(notes(),[]);

 await tick('Latest First');await tick('Lowest First');
 assert.deepEqual(rows(),['newer','noon','morning','new'],'price was picked last, so the date orders equal prices');
 assert.deepEqual(sorted(),['ascending','none']);assert.deepEqual(notes(),Array(2).fill('Sorted by price, then by created date.'));
 await act(async()=>option('Latest First').props.onClick());
 assert.deepEqual(rows(),['newer','new','noon','morning'],'another click on the chosen date sort puts it first, and price orders each day');
 assert.deepEqual(sorted(),['none','descending']);assert.deepEqual(notes(),Array(2).fill('Sorted by created date, then by price.'));
 await tick('Highest First');assert.deepEqual(rows(),['new','morning','newer','noon']);assert.deepEqual(sorted(),['descending','none']);
 await reset('Price');assert.deepEqual(rows(),['newer','new','noon','morning']);assert.deepEqual(notes(),[]);

 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(option('Mới nhất trước').props.checked,true);assert.equal(header('Ngày tạo').props['aria-sort'],'descending');
 await reset('Ngày tạo');assert.deepEqual(rows(),['noon','new','morning','newer']);
});

test('a typed name keeps its listings and gives no false empty result while the posting history loads or fails',async t=>{
 const h=await harness(t,{url:'https://garyhome.vn/admin',openFilters:true}),mine=h.site.content.properties[0];
 const poster=(row,actor_name)=>({property_id:row.id,created_at:'2026-12-20T03:00:00Z',actor_name});
 const history=[poster(mine,'Linh')];h.backend.rows.property_creation_records=history;
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Overview'}).props.onClick());
 await act(async()=>{h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick();await delay(5);});
 const table=()=>h.renderer.root.findByProps({className:'admin-table admin-table--listings'});
 const rows=()=>table().findByType('tbody').findAllByProps({className:'admin-property-cell'}).map(node=>node.findByType('small').children[0]);
 const type=value=>act(async()=>table().findByProps({type:'search'}).props.onChange({target:{value}}));
 const shows=message=>JSON.stringify(h.renderer.toJSON()).includes(message);
 const empty='No properties match this search.',waiting='Loading who posted each listing…',failed='Posting history unavailable.';
 // A colleague adds a listing, which makes Studio read the posting history again.
 const add=async code=>{
  const row={...mine,id:code,slug:code,listing_code:code};h.backend.rows.properties=[...h.site.content.properties,row];
  await act(async()=>{await h.site.refresh();await delay(5);});assert.ok(h.site.content.properties.some(item=>item.id===code));return row;
 };
 await type('linh');assert.deepEqual(rows(),[mine.listing_code]);
 await type('trang');assert.deepEqual(rows(),[]);assert.ok(shows(empty)&&!shows(waiting));

 const loading=deferred();h.backend.pending.set('property_creation_records',loading);
 history.push(poster(await add('by-trang'),'Trang'));
 assert.deepEqual(rows(),[]);assert.ok(shows(waiting)&&!shows(empty),'nobody knows yet who posted the new listing');
 await type('linh');assert.deepEqual(rows(),[mine.listing_code]);
 await act(async()=>{loading.resolve({data:structuredClone(history),error:null});await delay(5);});
 await type('trang');assert.deepEqual(rows(),['by-trang']);assert.ok(!shows(waiting)&&!shows(failed));

 h.backend.pending.delete('property_creation_records');h.backend.readErrors.set('property_creation_records',{message:'unavailable'});
 await add('unread');
 assert.deepEqual(rows(),['by-trang'],'a failed read keeps the names already read');assert.ok(shows(failed));
 await type('nobody');assert.deepEqual(rows(),[]);assert.ok(shows(failed)&&!shows(empty)&&!shows(waiting));
 h.backend.readErrors.delete('property_creation_records');h.backend.pending.set('property_creation_records',{get promise(){return Promise.reject(new Error('offline'));}});
 await add('offline');await type('linh');
 assert.deepEqual(rows(),[mine.listing_code]);assert.ok(shows('Posting history unavailable. Reconnect and refresh.'));
});

test('switching language on a legacy listing creates a shareable locale URL and preserves the listing slug',async t=>{
 const property={...fixture.properties[0],slug:'2-bedroom-apartment-for-rent-tu-lien-tay-ho',updated_at:'2026-11-10T14:00:00Z'};
 const path='/homes/'+property.slug;
 const h=await harness(t,{page:'property',path,url:'https://garyhome.vn'+path+'?view=gallery#photos',propertyPage:property});
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(h.backend.navigation.at(-1),'/vi'+path+'?view=gallery#photos');
 await act(async()=>h.site.setLanguage('en'));
 const {pathname,search,hash}=h.browser.location;assert.equal(pathname+search+hash,'/en'+path+'?view=gallery#photos');
 assert.equal(h.backend.navigation.length,1,'A localized listing changes its URL without reloading');
 assert.ok(h.site.content.properties.some(row=>row.slug===property.slug));
});

test('staff Contact link opens the localized public page as a normal document',async t=>{
 const h=await harness(t,{page:'staff',path:'/admin',url:'https://staff.garyhome.vn/admin'});
 assert.match(h.renderer.root.findByProps({className:'admin-breadcrumb'}).findByType('strong').children.join(''),/Listings/);
 assert.equal(h.renderer.root.findByProps({'aria-label':'Listing workspace'}).findAllByType('button')[0].props['aria-pressed'],true);
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Overview'}).props.onClick());
 const contact=()=>h.renderer.root.findAllByType('a').find(node=>node.parent.props.className==='admin-empty');
 assert.equal(contact()?.props.href,'https://www.garyhome.vn/en/contact');
 assert.equal(contact().props.target,'_blank');
 await act(async()=>h.site.setLanguage('vi'));
 assert.equal(contact()?.props.href,'https://www.garyhome.vn/vi/contact');
 await act(async()=>h.site.enterDemo());
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Tổng quan'}).props.onClick());
 assert.equal(contact()?.props.href,'/vi/contact');
});

test('staff notifications catch up when the browser restores the page from its history cache',async t=>{
 const h=await harness(t,{page:'staff',path:'/admin',url:'https://staff.garyhome.vn/admin'});
 const reads=()=>h.backend.rpcCalls.filter(call=>call.name==='get_studio_notifications').length;
 const badge=()=>h.renderer.root.findAllByProps({className:'notification-count'})[0];
 const initialReads=reads();
 h.backend.notifications=[{id:'cached-activity',created_at:'2026-11-18T09:00:00Z',action:'enquiry_created',category:'enquiries',details:{},unread:true}];
 await act(async()=>{h.browser.dispatchEvent(new Event('pageshow'));await delay(5);});
 assert.equal(reads(),initialReads);
 assert.equal(badge(),undefined);
 const restore=Object.defineProperty(new Event('pageshow'),'persisted',{value:true});
 await act(async()=>{h.browser.dispatchEvent(restore);await delay(5);});
 assert.equal(reads(),initialReads+1);
 assert.equal(badge()?.children.join(''),'1');
});


test('staff reminder uses 120 hours from Auth creation through repeated logins',async t=>{
 const h=await harness(t);
 const day=24*60*60*1000, now=Date.now();
 assert.equal(staffPasswordReminderRemaining(new Date(now).toISOString(),now),5*day);
 assert.equal(staffPasswordReminderRemaining(new Date(now-5*day+1).toISOString(),now),1);
 assert.equal(staffPasswordReminderRemaining(new Date(now-5*day).toISOString(),now),0);
 assert.equal(staffPasswordReminderRemaining(undefined,now),0);
 const banner=()=>h.renderer.root.findAllByProps({className:'staff-password-reminder'}).length;
 h.backend.passwordReminder=true;
 for(const [age,role,visible] of [[0,'owner',1],[4,'admin',1],[5,'manager',0],[6,'editor',0]]){
  await h.emit(null);
  h.backend.role=role;
  const session=authSession('owner');
  session.user.created_at=new Date(now-age*day).toISOString();
  session.user.last_sign_in_at=new Date().toISOString();
  await h.emit(session);
  assert.equal(banner(),visible,role+' age '+age);
  await h.emit(session);
  assert.equal(banner(),visible,'repeated login at age '+age);
 }
 await h.emit(null);
 const nearExpiry=authSession('owner');
 nearExpiry.user.created_at=new Date(Date.now()-5*day+500).toISOString();
 await h.emit(nearExpiry);
 assert.equal(banner(),1);
 await act(async()=>{await delay(510);});
 assert.equal(banner(),0);
});

test('R2 management uses separate observation, recovery, history and search controls',async t=>{
 const bucket='garyhome-r2-staging',r2Config={provider:'r2',configured:true,bucket,publicOrigin:'https://fixture.r2.dev',lifecycle:{draftBucket:bucket+'-drafts',deletionBucket:bucket+'-deletion'}};
 const h=await harness(t,{r2Config});
 await act(async()=>h.renderer.root.findByProps({'aria-label':'Listings'}).props.onClick());
 const panel=()=>h.renderer.root.findByProps({className:'admin-panel storage-media r2-media-management'});
 await act(async()=>{panel().props.onToggle({currentTarget:{open:true}});await delay(20);});
 assert.deepEqual(h.backend.r2ManagementCalls.map(call=>call.action),['overview','page']);
 const buttons=()=>panel().findAllByType('button');
 const manual=panel().findByProps({className:'storage-manual-actions'});
 assert.equal(manual.findAllByType('button').length,3);
 assert.ok(manual.findAllByType('button').every(button=>button.props.className.includes('media-action')));
 await act(async()=>{buttons().find(button=>button.children.includes('Recovery queue')).props.onClick();await delay(20);});
 assert.equal(h.backend.r2ManagementCalls.at(-1).view,'recovery');
 await act(async()=>{buttons().find(button=>button.children.includes('Draft media')).props.onClick();await delay(20);});
 assert.equal(h.backend.r2ManagementCalls.at(-1).filter,'drafts');
 await act(async()=>panel().findByProps({'aria-label':'Search R2 media'}).props.onChange({target:{value:'room.png'}}));
 await act(async()=>{panel().findByProps({className:'storage-media-search-form'}).props.onSubmit({preventDefault(){}});await delay(20);});
 assert.equal(h.backend.r2ManagementCalls.at(-1).query,'room.png');
 await act(async()=>{buttons().find(button=>button.props.title==='Inspect bucket objects without deleting files.').props.onClick();await delay(20);});
 assert.ok(h.backend.r2ManagementCalls.some(call=>call.action==='scan'));
 assert.ok(!h.backend.r2ManagementCalls.some(call=>call.action==='reconcile'));
});


test('new intake subscriptions show a persistent toast and opening it marks just that item read',async t=>{
 const h=await harness(t,{page:'staff',trackNotifications:true});
 const subscription=h.backend.subscriptions.find(binding=>binding.topic.startsWith('gary-studio-notifications-'));
 const alert={id:'chat-event',category:'enquiry',action:'enquiry.chat_started',details:{record_id:'chat-record'},created_at:'2026-12-24T08:24:00Z',unread:true};
 const older={...alert,id:'older-event',action:'enquiry.received',details:{record_id:'other-record'}};
 h.backend.notifications=[alert,older];
 await act(async()=>{
  subscription.callbacks[0]({new:alert});
  subscription.callbacks[0]({new:alert});
  await delay(5);
 });
 const portal=h.renderer.root.findByType('notification-portal');
 assert.equal(portal.findAllByProps({className:'action-toast'}).length,1);
 assert.equal(portal.findByProps({className:'action-toast-content'}).children.join(''),'New live chat started');
 assert.equal(portal.findByProps({className:'action-toast-fuse'}).props.style['--toast-duration'],'30000ms');
 await act(async()=>{portal.findByProps({className:'action-toast-undo'}).props.onClick({detail:0});await delay(5);});
 assert.ok(h.backend.rpcCalls.some(call=>call.name==='mark_studio_notification_read'&&call.args.target_notification===alert.id));
 assert.equal(h.renderer.root.findAllByType('notification-portal').length,0);
 assert.equal(h.backend.notifications.find(row=>row.id===older.id).unread,true);
 assert.equal(h.renderer.root.findByProps({className:'notification-count'}).children.join(''),'1');
});
