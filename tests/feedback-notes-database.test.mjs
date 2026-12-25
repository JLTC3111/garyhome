import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

const file=name=>readFile(new URL('../supabase/'+name,import.meta.url),'utf8');
const update='20261225120000_home_feedback_bugs_and_ideas.sql';
const refused=code=>error=>error.code===code;

test('bug reports and ideas join the feedback list, stay private and leave reviews as they are',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(supabasePlatform);
 // The database as it is before this update.
 await db.exec((await file('setup.sql')).split('-- Migration: '+update)[0]);
 const users={};
 for(const [index,role] of ['owner','editor','customer','other'].entries()){
  const id=users[role]='10000000-0000-4000-8000-'+String(index+1).padStart(12,'0'),email=role==='owner'?'owner@protonmail.com':role==='editor'?'editor@garyhome.com':role+'@example.invalid';
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
  if(role==='owner'||role==='editor')await db.query('insert into public.team_members(user_id,role,email,bootstrap_owner,active) values($1,$2,$3,$4,true)',[id,role,email,role==='owner']);
 }
 const as=async(role,id='')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role);};
 const rows=async(sql,values)=>(await db.query(sql,values)).rows;
 let visitor=0;
 /** What the website does with a form: the server's own key, a fresh visitor each time. */
 const send=async(details,user=null)=>{await as('service_role');return (await rows("select public.submit_public_intake('feedback',$1,$2,$3::jsonb) as id",[String(++visitor).padStart(64,'0'),user,JSON.stringify({consent:true,...details})]))[0].id;};
 const review={name:'A Customer',email:'customer@example.invalid',rating:4,message:'A useful and honest experience.',publish_consent:true};
 const bug={kind:'bug',email:'',message:'The map does not open.',page:'/en/homes',device:'390×844 · Test browser'};
 const idea={kind:'idea',email:'customer@example.invalid',message:'Show the walking time to the lake.',page:'/vi',device:''};

 const early=await send(review);
 await assert.rejects(send(bug),refused('23502'),'before the update a bug is refused, never saved with an invented rating');
 await as('postgres');assert.equal((await rows('select id from public.feedback_submissions')).length,1);
 await db.exec(await file('migrations/'+update));
 assert.deepEqual(await rows('select id,kind,name,email,rating,publish_consent,status,page,device from public.feedback_submissions'),
  [{id:early,kind:'review',name:review.name,email:review.email,rating:4,publish_consent:true,status:'pending',page:'',device:''}]);

 const bugId=await send(bug),ideaId=await send(idea,users.customer);
 await as('postgres');
 assert.deepEqual(await rows('select user_id,kind,name,email,rating,message,publish_consent,status,page,device from public.feedback_submissions where id=any($1) order by kind',[[bugId,ideaId]]),[
  {user_id:null,name:'',rating:null,publish_consent:false,status:'pending',...bug},
  {user_id:users.customer,name:'',rating:null,publish_consent:false,status:'pending',...idea}]);
 assert.equal((await rows("select id from public.studio_notifications where action='feedback.received' and details->>'record_id'=any($1)",[[bugId,ideaId]])).length,2,'staff hear about both');

 for(const wrong of [{...bug,rating:5},{...bug,publish_consent:true},{...bug,kind:'other'},{...bug,message:'short'},{...bug,email:'not an address'},
  {...bug,page:'https://example.invalid/'},{...bug,page:'//example.invalid'},{...bug,page:'/\\example.invalid'},{...bug,page:'/enquiry#private-link'},{...bug,page:'/enquiry?key=1'},{...bug,device:'x'.repeat(401)},
  {...review,name:''},{...review,email:''},{...review,rating:null}])await assert.rejects(send(wrong),refused('23514'),JSON.stringify(wrong).slice(0,120));

 await as('authenticated',users.editor);
 const setStatus=(id,status)=>rows('update public.feedback_submissions set status=$2 where id=$1 returning status',[id,status]);
 for(const id of [bugId,ideaId]){
  for(const decision of ['approved','declined'])await assert.rejects(rows("select public.moderate_feedback($1,$2,'')",[id,decision]),refused('23514'));
  await assert.rejects(setStatus(id,'approved'),refused('23514'));
  assert.deepEqual(await setStatus(id,'handled'),[{status:'handled'}]);
 }
 assert.deepEqual(await setStatus(bugId,'pending'),[{status:'pending'}]);
 await assert.rejects(setStatus(early,'handled'),refused('23514'),'a review is published or declined, not handled');
 await rows("select public.moderate_feedback($1,'approved','Thank you.')",[early]);

 await as('anon');
 assert.deepEqual((await rows('select id,rating from public.feedback_public')),[{id:early,rating:4}],'only the review is public');
 await assert.rejects(rows('select id from public.feedback_submissions'),refused('42501'));
 await as('authenticated',users.other);assert.deepEqual(await rows('select id from public.feedback_submissions'),[]);
 await as('authenticated',users.customer);
 assert.deepEqual(await rows('select id,kind,status from public.feedback_submissions'),[{id:ideaId,kind:'idea',status:'handled'}]);
 assert.deepEqual(await setStatus(ideaId,'pending'),[],'customers cannot change the status');
 assert.deepEqual(await rows('delete from public.feedback_submissions where id=$1 returning id',[ideaId]),[{id:ideaId}],'but they can withdraw it');
});
