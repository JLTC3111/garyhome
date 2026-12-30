import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

const file=name=>readFile(new URL('../supabase/'+name,import.meta.url),'utf8');
const update='20261230160000_home_help_requests.sql';
const refused=code=>error=>error.code===code;

test('only staff see help requests, and they change nothing but the status and their note',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(supabasePlatform);
 // The database as it is before this update.
 await db.exec((await file('setup.sql')).split('-- Migration: '+update)[0]);
 const users={};
 for(const [index,role] of ['owner','editor','customer'].entries()){
  const id=users[role]='10000000-0000-4000-8000-'+String(index+1).padStart(12,'0'),email=role==='owner'?'owner@protonmail.com':role==='editor'?'editor@garyhome.com':role+'@example.invalid';
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
  if(role!=='customer')await db.query('insert into public.team_members(user_id,role,email,display_name,bootstrap_owner,active) values($1,$2,$3,$4,$5,true)',[id,role,email,'The '+role,role==='owner']);
 }
 const as=async(role,id='')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role);};
 const rows=async(sql,values)=>(await db.query(sql,values)).rows;
 const notices=()=>rows("select category,action,actor_name,details from public.studio_notifications where category='help' order by created_at,action");
 await as('postgres');await db.exec(await file('migrations/'+update));

 // Connect writes with the database owner's role.
 const [first,second]=['20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002'];
 const connect=values=>{const row={reference:'GARY-000000000001',kind:'help',name:'Taylor',email:'',phone:'+84 912 345 678',message:'I need a home near the lake.',...values};
  return rows(`insert into public.help_requests(${Object.keys(row)}) values(${Object.keys(row).map((_,index)=>'$'+(index+1))}) returning id`,Object.values(row));};
 await connect({id:first});
 await connect({id:second,kind:'reply',email:'reply@example.invalid',phone:'',message:'',services:'["home"]',representative:'Jamie Example',rating:5});
 for(const wrong of [{kind:'other'},{rating:0},{services:'{}'},{status:'lost'}])await assert.rejects(connect({id:'20000000-0000-4000-8000-000000000003',...wrong}),refused('23514'),JSON.stringify(wrong));
 assert.deepEqual(await notices(),[first,second].map(record_id=>({category:'help',action:'help.received',actor_name:'',details:{record_id,status:'new'}})),'staff hear about both, without the customer’s details');

 const change=(id,values)=>rows(`update public.help_requests set ${Object.keys(values).map((key,index)=>key+'=$'+(index+2))} where id=$1 returning *`,[id,...Object.values(values)]);
 await as('anon');
 await assert.rejects(rows('select id from public.help_requests'),refused('42501'));
 await assert.rejects(change(first,{status:'done'}),refused('42501'));
 await as('authenticated',users.customer);
 assert.deepEqual(await rows('select id from public.help_requests'),[]);
 assert.deepEqual(await change(first,{status:'done'}),[]);
 await assert.rejects(rows('select public.get_studio_notifications()'),refused('42501'));

 await as('authenticated',users.editor);
 const before=(await rows('select * from public.help_requests where id=$1',[first]))[0];
 const [saved]=await change(first,{status:'in_progress',staff_note:'Called, no answer.'});
 assert.deepEqual([saved.status,saved.staff_note,saved.updated_by_name,saved.message],['in_progress','Called, no answer.','The editor',before.message]);
 assert.ok(saved.updated_at>before.updated_at);
 await change(first,{staff_note:'Called again.'});
 for(const [column,value] of [['message','Other words'],['phone','1'],['updated_by_name','Someone else'],['created_at','2026-01-01']])await assert.rejects(change(first,{[column]:value}),refused('42501'),column);
 await assert.rejects(connect({id:'20000000-0000-4000-8000-000000000003'}),refused('42501'));
 await assert.rejects(rows('delete from public.help_requests'),refused('42501'));
 await assert.rejects(change(first,{status:'lost'}),refused('23514'));
 await assert.rejects(change(first,{staff_note:'x'.repeat(4001)}),refused('23514'));

 const {items}=(await rows('select public.get_studio_notifications() as list'))[0].list;
 assert.deepEqual(items.filter(item=>item.category==='help').map(item=>[item.action,item.actor_name]).sort(),[['help.received',''],['help.received',''],['help.status_changed','The editor']],'a changed note alone is not news');

 // The shared activity function still names the older sources as before.
 await as('service_role');
 await rows("select public.submit_public_intake('feedback',$1,null,$2::jsonb)",['1'.repeat(64),JSON.stringify({consent:true,name:'A Customer',email:'customer@example.invalid',rating:4,message:'A useful and honest experience.'})]);
 await as('postgres');
 assert.equal((await rows("select 1 from public.studio_notifications where category='feedback' and action='feedback.received'")).length,1);
});
