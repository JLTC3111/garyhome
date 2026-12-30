import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

const file=name=>readFile(new URL('../supabase/'+name,import.meta.url),'utf8');
const refused=code=>error=>error.code===code;

/** The database as it is before an update, with staff, a customer, and what these tests do most. */
async function databaseBefore(t,update){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(supabasePlatform);
 await db.exec((await file('setup.sql')).split('-- Migration: '+update)[0]);
 const users={};
 for(const [index,role] of ['owner','editor','customer'].entries()){
  const id=users[role]='10000000-0000-4000-8000-'+String(index+1).padStart(12,'0'),email=role==='owner'?'owner@protonmail.com':role==='editor'?'editor@garyhome.com':role+'@example.invalid';
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
  if(role!=='customer')await db.query('insert into public.team_members(user_id,role,email,bootstrap_owner,active) values($1,$2,$3,$4,true)',[id,role,email,role==='owner']);
 }
 const as=async(role,id='')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role);};
 const rows=async(sql,values)=>(await db.query(sql,values)).rows;
 let visitor=0;
 const send=async details=>{await as('service_role');return (await rows("select public.submit_public_intake('feedback',$1,null,$2::jsonb) as id",[String(++visitor).padStart(64,'0'),JSON.stringify({consent:true,name:'A Customer',email:'customer@example.invalid',rating:4,message:'A useful and honest experience.',...details})]))[0].id;};
 const moderate=(id,decision,reply='')=>rows('select public.moderate_feedback($1,$2,$3)',[id,decision,reply]);
 // Connect writes with the database owner's role.
 const connect=async values=>{await as('postgres');const row={source:'connect',name:'Taylor',email:'',rating:5,message:'Ok!',representative:'Jamie Example',consent:true,...values};
  return (await rows(`insert into public.feedback_submissions(${Object.keys(row)}) values(${Object.keys(row).map((_,index)=>'$'+(index+1))}) returning id`,Object.values(row)))[0].id;};
 return {users,as,rows,send,moderate,connect,apply:async()=>{await as('postgres');await db.exec(await file('migrations/'+update));}};
}

test('staff publish Connect reviews on their own decision, and Gary Home reviews keep their rules',async t=>{
 const {users,as,rows,send,moderate,connect,apply}=await databaseBefore(t,'20261230140000_home_connect_reviews.sql');
 const allowed=await send({publish_consent:true}),silent=await send({});
 await as('authenticated',users.editor);await moderate(allowed,'approved');

 await apply();
 assert.deepEqual(await rows('select source,representative from public.feedback_submissions group by 1,2'),[{source:'home',representative:''}]);
 assert.deepEqual(await rows('select id,source from public.feedback_public'),[{id:allowed,source:'home'}],'what was public stays public');

 const review=await connect({email:'taylor@example.invalid'}),unnamed=await connect({name:''});
 assert.equal((await rows("select id from public.studio_notifications where action='feedback.received' and details->>'record_id'=any($1)",[[review,unnamed]])).length,2,'staff hear about both');
 for(const wrong of [{name:'x'.repeat(121)},{email:'not an address'},{rating:null},{rating:6},{message:'  '},{representative:'x'.repeat(151)},{source:'other'},
  {source:'home'},{source:'home',email:'home@example.invalid'},{source:'home',email:'home@example.invalid',message:'A long enough message.',name:''}])await assert.rejects(connect(wrong),refused('23514'),JSON.stringify(wrong).slice(0,90));
 const claimed=await send({source:'connect',representative:'Someone'});await as('postgres');
 assert.deepEqual(await rows('select source,representative from public.feedback_submissions where id=$1',[claimed]),[{source:'home',representative:''}],'the public form cannot pose as Connect');

 for(const [role,id] of [['anon',''],['authenticated',users.customer]]){
  await as(role,id);
  await assert.rejects(moderate(review,'approved'),refused('42501'));
  if(role==='anon')await assert.rejects(rows('select id from public.feedback_submissions'),refused('42501'));
  else assert.deepEqual(await rows('select id from public.feedback_submissions'),[]);
 }
 await as('authenticated',users.editor);
 await assert.rejects(moderate(silent,'approved'),refused('23514'),'a Gary Home review still needs permission');
 await moderate(review,'approved',' Thank you! ');await moderate(unnamed,'approved');
 await assert.rejects(rows("update public.feedback_public set source='home' where id=$1",[review]),refused('42501'));
 await assert.rejects(rows("update public.feedback_public set message='Better words' where id=$1",[review]),refused('42501'));

 await as('anon');
 const published=(await rows('select * from public.feedback_public where id=$1',[review]))[0];
 assert.deepEqual({...published,published_at:null},{id:review,source:'connect',name:'Taylor',rating:5,message:'Ok!',property_id:null,staff_reply:'Thank you!',published_at:null},'no email and no representative');
 assert.deepEqual(await rows("select count(*)::int as n from public.feedback_public where source='home'"),[{n:1}]);
 await as('authenticated',users.editor);await moderate(review,'declined');
 assert.deepEqual(await rows('select id from public.feedback_public where id=$1',[review]),[]);
});

test('visitors see who helped a Connect customer, and the staff named there cannot change or delete the review',async t=>{
 const {users,as,rows,send,moderate,connect,apply}=await databaseBefore(t,'20261230190000_home_review_helpers_and_deletion.sql');
 const home=await send({publish_consent:true}),early=await connect({name:''}),waiting=await connect({representative:'R'.repeat(150)});
 await as('authenticated',users.editor);await moderate(home,'approved');await moderate(early,'approved','Thank you!');
 const before=await rows('select * from public.feedback_public order by id');assert.equal(before.length,2);

 await apply();
 assert.deepEqual(await rows('select * from public.feedback_public order by id'),before.map(row=>({...row,representative:row.id===early?'Jamie Example':''})),'public reviews gain the name and nothing else changes');

 await as('authenticated',users.editor);await moderate(waiting,'approved');
 for(const name of ['Someone else',''])await assert.rejects(rows('update public.feedback_public set representative=$2 where id=$1',[early,name]),refused('42501'));
 await rows('delete from public.feedback_public where id=$1',[early]);
 const add=name=>rows("insert into public.feedback_public(id,source,name,rating,message,representative) values($1,'connect','',5,'Ok!',$2)",[early,name]);
 await assert.rejects(add('Someone else'),refused('42501'));await add('Jamie Example');
 await as('authenticated',users.customer);await assert.rejects(moderate(early,'declined'),refused('42501'));

 await as('anon');
 assert.deepEqual(Object.fromEntries((await rows('select id,representative from public.feedback_public')).map(row=>[row.id,row.representative])),{[home]:'',[early]:'Jamie Example',[waiting]:'R'.repeat(150)});
 await assert.rejects(rows('select representative from public.feedback_submissions'),refused('42501'),'unpublished names stay with staff');
 await assert.rejects(rows("update public.feedback_public set representative='x'"),refused('42501'));

 const remove=id=>rows('delete from public.feedback_submissions where id=$1 returning id',[id]);
 for(const id of [users.editor,users.customer]){await as('authenticated',id);assert.deepEqual(await remove(early),[]);}
 await as('authenticated',users.owner);assert.deepEqual(await remove(early),[{id:early}]);
 await as('anon');assert.deepEqual(await rows('select id from public.feedback_public where id=$1',[early]),[],'the published copy goes with it');
});
