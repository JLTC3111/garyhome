import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

test('customer messages reopen the staff inbox while replies record their author, owner and status',async t=>{
 const db=new PGlite();t.after(()=>db.close());await db.exec(supabasePlatform);
 await db.exec(await readFile(new URL('../supabase/setup.sql',import.meta.url),'utf8'));
 const ids={mai:'90000000-0000-4000-8000-000000000001',an:'90000000-0000-4000-8000-000000000002',customer:'90000000-0000-4000-8000-000000000003'};
 for(const [name,id] of Object.entries(ids))await db.query("insert into auth.users(id,email,email_confirmed_at)values($1,$2,now())",[id,name+'@garyhome.com']);
 for(const name of ['mai','an'])await db.query("insert into public.team_members(user_id,role,email,display_name)values($1,'editor',$2,$3)",[ids[name],name+'@garyhome.com',name==='mai'?'Mai':'An']);
 const as=async(role,name)=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[name]||'']);await db.exec('set role '+role);};
 const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0],key='a'.repeat(64);
 await as('service_role');
 const id=(await one("select public.submit_home_chat($1,null,$2::jsonb,$3) as id",['c'.repeat(64),JSON.stringify({name:'Lan',email:'lan@example.invalid',message:'Hi',consent:true}),key])).id;
 let n=0;const uuid=()=>'80000000-0000-4000-8000-'+String(++n).padStart(12,'0');
 const guest=async text=>{await as('service_role');return (await one('select public.home_guest_conversation($1,$2,$3,false) as c',[key,uuid(),text])).c;};
 const reply=async(name,text)=>{await as('authenticated',name);await db.query('select public.reply_to_guest_enquiry($1,$2,$3)',[id,uuid(),text]);};
 const state=async()=>{await as('authenticated','mai');return one('select e.status,n.* from public.enquiries e join public.enquiry_notes n on n.enquiry_id=e.id where e.id=$1',[id]);};

 await guest('Is it available?');let row=await state();
 assert.equal(row.unread_count,1);assert.equal(row.read_at,null);assert.equal(row.last_message,'Is it available?');assert.equal(row.status,'new');
 const created=(await one('select created_at from public.enquiries where id=$1',[id])).created_at;assert.equal(+row.waiting_since,+created);

 await reply('mai','Yes, it is.');row=await state();
 assert.deepEqual([row.status,row.unread_count,row.waiting_since,row.last_sender,row.assigned_name,row.assigned_to],['contacted',0,null,'team','Mai',ids.mai]);
 await reply('an','I can show it too.');row=await state();assert.equal(row.assigned_to,ids.mai,'a colleague replying does not take ownership');
 assert.deepEqual((await db.query('select author_name from public.enquiry_messages where enquiry_id=$1 order by created_at,id',[id])).rows.map(r=>r.author_name),['','Mai','An']);
 await as('postgres');const kinds=(await db.query('select kind from public.enquiry_client_activity where enquiry_id=$1',[id])).rows.map(r=>r.kind);
 assert.equal(kinds.filter(kind=>kind==='updated').length,0,'the automatic status adds no extra customer notification');assert.equal(kinds.filter(kind=>kind==='reply').length,2);

 assert.deepEqual((await (async()=>{await as('postgres');return db.query("select action from public.studio_notifications where category='enquiry' and action<>'enquiry.reply_received' order by created_at");})()).rows.map(r=>r.action),['enquiry.chat_started','enquiry.team_replied','enquiry.team_replied'],'a reply logs one event');
 await as('authenticated','mai');await db.query("select public.save_customer_enquiry($1,'closed','Private note',null,'')",[id]);
 const seen=await guest('One more question');await guest('Hello?');row=await state();
 assert.deepEqual([row.status,row.unread_count,row.read_at,row.notes],['closed',2,null,'Private note']);assert.ok(row.waiting_since);
 assert.doesNotMatch(JSON.stringify(seen),/Mai|author|assigned|Private note/,'customers never receive staff-only fields');
 const read=(await one('select public.mark_enquiry_read($1) as r',[id])).r;assert.equal(read.unread_count,0);assert.ok(read.read_at);
 assert.ok((await state()).waiting_since,'reading is not answering');

 await reply('mai','Of course.');assert.equal((await state()).status,'contacted','answering reopens a closed enquiry');
 await as('authenticated','mai');await db.query("select public.save_customer_enquiry($1,'closed','Private note',null,'')",[id]);
 await guest('Thanks!');assert.ok((await state()).waiting_since);
 await as('authenticated','mai');await db.query("select public.save_customer_enquiry($1,'closed','Private note',null,'')",[id]);
 assert.equal((await state()).waiting_since,null,'closing again settles a final thank-you');
 await reply('mai','Goodbye!');assert.equal((await state()).status,'closed','a closing courtesy does not reopen it');
 await as('authenticated','an');assert.equal((await one('select public.claim_enquiry($1,true) as r',[id])).r.assigned_name,'An');
 assert.equal((await one('select public.claim_enquiry($1,false) as r',[id])).r.assigned_to,null);
 await as('authenticated','customer');
 await assert.rejects(db.query('select public.claim_enquiry($1,true)',[id]),e=>e.code==='42501');
 assert.equal((await db.query('select * from public.enquiry_notes')).rows.length,0);assert.equal((await db.query('select * from public.enquiry_messages')).rows.length,0);
 // A customer who cancels is no longer waiting, but a later message starts a fresh wait.
 const viewing='70000000-0000-4000-8000-000000000001';await as('postgres');
 await db.query("insert into public.enquiries(id,user_id,name,email,message,consent,kind,created_at)values($1,$2,'Customer','customer@garyhome.com','Please arrange a viewing',true,'viewing',now()-interval '2 days')",[viewing,ids.customer]);
 const ask=async()=>{await as('service_role');await db.query("select public.home_account_conversation($1,$2,gen_random_uuid(),'Any news?',$3,false)",[ids.customer,viewing,'b'.repeat(64)]);await as('postgres');return (await one("select extract(epoch from now()-waiting_since)::int s from public.enquiry_notes where enquiry_id=$1",[viewing])).s;};
 assert.ok(await ask()>100000);await as('authenticated','customer');await db.query('update public.enquiries set cancelled_at=now() where id=$1',[viewing]);
 await as('postgres');assert.equal((await one('select waiting_since from public.enquiry_notes where enquiry_id=$1',[viewing])).waiting_since,null);
 assert.ok(await ask()<60);
 await as('anon');await assert.rejects(db.query('select public.claim_enquiry($1,true)',[id]),e=>e.code==='42501');
});
