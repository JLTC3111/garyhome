import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

test('nobody can upload a video, while saved listing videos keep their checks, privacy and cleanup',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(supabasePlatform);
 await db.exec('grant select,insert,update,delete on storage.objects to anon,authenticated');
 await db.exec(await readFile(new URL('../supabase/setup.sql',import.meta.url),'utf8'));
 const owner='00000000-0000-4000-8000-000000000001',customer='00000000-0000-4000-8000-000000000002',file='00000000-0000-4000-8000-000000000003';
 await db.exec(`insert into auth.users(id,email,email_confirmed_at)values('${owner}','owner@protonmail.com',now()),('${customer}','customer@example.invalid',now());insert into public.team_members(user_id,role,email,display_name,bootstrap_owner)values('${owner}','owner','owner@protonmail.com','QA owner',true);`);
 const bucket=(await db.query("select * from storage.buckets where id='listing-videos'")).rows[0];assert.equal(bucket.public,true);assert.equal(Number(bucket.file_size_limit),49_999_999);assert.deepEqual(bucket.allowed_mime_types,['video/mp4']);
 const guides=(await db.query("select allowed_mime_types from storage.buckets where id='portal-guides'")).rows[0].allowed_mime_types;
 assert.ok(guides.includes('application/pdf')&&guides.includes('image/png'));assert.ok(guides.every(type=>!type.startsWith('video/')));
 const {rows:[help]}=await db.query("select summary_en,summary_vi,body_en,body_vi from portal_guides where id='b24dd86a-aa2f-5ded-8b45-2afc0719e4fc'");
 assert.doesNotMatch(Object.values(help).join(' '),/video|MP4/i,'the owner guide no longer offers video uploads');
 const home=(await db.query("select id from properties where status='published' order by sort_order limit 1")).rows[0],path=`${owner}/${home.id}/${file}.mp4`,url='https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/listing-videos/'+path;
 const as=async(role='postgres',id='')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role);};
 const add=()=>db.query("insert into storage.objects(bucket_id,name,metadata)values('listing-videos',$1,$2)",[path,{size:49_999_999,mimetype:'video/mp4'}]);
 await as('authenticated',owner);await assert.rejects(add(),error=>error.code==='42501');
 // A video that was stored before uploads were removed.
 await as();await add();await as('authenticated',owner);
 for(const value of ['https://example.com/tour.mp4',url+'?other=video',url.replace('.mp4','.webm')])await assert.rejects(db.query('update properties set video_url=$1 where id=$2',[value,home.id]),error=>error.code==='23514');
 await as();await db.query("update storage.objects set metadata=$2 where name=$1",[path,{size:50_000_000,mimetype:'video/mp4'}]);
 await as('authenticated',owner);await assert.rejects(db.query('update properties set video_url=$1 where id=$2',[url,home.id]),error=>error.code==='23514');
 await as();await db.query("update storage.objects set metadata=$2 where name=$1",[path,{size:1,mimetype:'video/webm'}]);
 await as('authenticated',owner);await assert.rejects(db.query('update properties set video_url=$1 where id=$2',[url,home.id]),error=>error.code==='23514');
 await as();await db.query("update storage.objects set metadata=$2 where name=$1",[path,{size:1024,mimetype:'video/mp4'}]);
 await as('authenticated',owner);
 assert.equal((await db.query('update properties set video_url=$1 where id=$2 returning video_url',[url,home.id])).rows[0].video_url,url);
 const directDelete=()=>db.query("delete from storage.objects where bucket_id='listing-videos' and name=$1 returning id",[path]);
 assert.equal((await directDelete()).rows.length,0);
 await as('anon');assert.equal((await db.query('select video_url from home_public_properties where id=$1',[home.id])).rows[0].video_url,url);
 // Unrelated broad storage policies cannot let anyone write a video, staff included.
 await as();await db.exec('create policy unrelated_permissive_storage on storage.objects for all to anon,authenticated using(true)with check(true)');
 for(const [role,id] of [['anon',''],['authenticated',customer],['authenticated',owner]]){await as(role,id);await assert.rejects(db.query("insert into storage.objects(bucket_id,name,metadata)values('listing-videos',$1,$2)",[`${id||customer}/${home.id}/00000000-0000-4000-8000-000000000004.mp4`,{size:5,mimetype:'video/mp4'}]),error=>error.code==='42501');assert.equal((await db.query("delete from storage.objects where bucket_id='listing-videos' returning id")).rows.length,0);assert.equal((await db.query("update storage.objects set name='forged.mp4' where bucket_id='listing-videos' returning id")).rows.length,0);}
 await as('authenticated',owner);
 await db.query('update properties set video_url=null where id=$1',[home.id]);
 assert.equal((await directDelete()).rows.length,0,'direct Storage deletion stays blocked after detach');
 await as();
 const {rows:[receipt]}=await db.query(`select id,source,state,
   (extract(epoch from expires_at-unreferenced_since)/3600)::int as hours
   from private.home_media_items where bucket='listing-videos' and name=$1`,[path]);
 assert.deepEqual({source:receipt.source,state:receipt.state,hours:receipt.hours},{source:'detached',state:'candidate',hours:48});
 await db.exec('update private.home_media_control set permanent_enabled=true,detached_cleanup_enabled=true where singleton');

 const claim=async()=> (await db.query('select public.home_media_claim() value')).rows[0].value;
 const finish=job=>db.query('select public.home_media_finish($1)',[job.id]);
 await as('service_role');
 const beforeExpiry=await claim();
 assert.deepEqual(beforeExpiry.items,[]);
 await finish(beforeExpiry);
 await as();
 await db.query("update private.home_media_items set expires_at=now()-interval '1 second' where id=$1",[receipt.id]);
 await as('service_role');
 const afterExpiry=await claim();
 assert.deepEqual(afterExpiry.items.map(item=>item.id),[receipt.id]);
 const {rows:[target]}=await db.query('select public.home_media_target($1,$2,true) value',[afterExpiry.id,receipt.id]);
 assert.deepEqual(target.value,{bucket:'listing-videos',name:path,present:true,replacementKey:null,replacementSha256:null});
 await finish(afterExpiry);
 await as();
 assert.equal((await db.query('select 1 from storage.objects where bucket_id=$1 and name=$2',['listing-videos',path])).rows.length,1);
});

test('clearing links to deleted videos changes nothing else, and keeps guides that still have something to show',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(supabasePlatform);
 await db.exec(await readFile(new URL('../supabase/setup.sql',import.meta.url),'utf8'));
 const migration=await readFile(new URL('../supabase/migrations/20261224210000_home_clear_deleted_videos.sql',import.meta.url),'utf8');
 const owner='00000000-0000-4000-8000-000000000001',file='00000000-0000-4000-8000-000000000003';
 await db.exec(`insert into auth.users(id,email,email_confirmed_at)values('${owner}','owner@protonmail.com',now());insert into public.team_members(user_id,role,email,display_name,bootstrap_owner)values('${owner}','owner','owner@protonmail.com','QA owner',true);`);
 const rows=async(sql,values)=>(await db.query(sql,values)).rows;
 const [home]=await rows("select id from properties where status='published' order by sort_order limit 1"),path=`${owner}/${home.id}/${file}.mp4`;
 await db.query("insert into storage.objects(bucket_id,name,metadata)values('listing-videos',$1,$2)",[path,{size:1024,mimetype:'video/mp4'}]);
 await db.query('update properties set video_url=$1 where id=$2',['https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/listing-videos/'+path,home.id]);
 const signIn=id=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
 const guide=async(id,body,types)=>{
  await db.query("insert into portal_guides(id,title_en,title_vi,summary_en,summary_vi,body_en,body_vi,audience,published,created_by)values($1,'Guide','Hướng dẫn','Summary','Tóm tắt',$2,$2,'both',false,$3)",[id,body,owner]);
  for(const [n,type] of types.entries()){const fileId=id.slice(0,-3)+'9'+n+id.at(-1),name=fileId+(type==='video/mp4'?'.mp4':'.pdf');
   await db.query("insert into portal_guide_files(id,guide_id,storage_path,original_name,mime_type,size_bytes,guide_version)values($1,$2,$3,$4,$5,128,(select updated_at from portal_guides where id=$2))",[fileId,id,`${owner}/${id}/${name}`,name,type]);
  }
  await db.query('update portal_guides set published=true where id=$1',[id]);
 };
 const [written,mixed,recording]=['1','2','3'].map(n=>`94000000-0000-4000-8000-00000000000${n}`);
 await signIn(owner);await guide(written,'Steps',['video/mp4']);await guide(mixed,'',['video/mp4','application/pdf']);await guide(recording,'',['video/mp4']);
 // The files are deleted in Supabase first, as they were on the live project. Its SQL Editor has no signed-in user.
 await signIn('');
 await db.query("delete from storage.objects where bucket_id='listing-videos'");
 const listings=()=>rows("select to_jsonb(p)-'video_url'-'updated_at' value from properties p order by id"),before=await listings(),queued=await rows('select count(*)::int n from private.home_media_items');
 await db.exec(migration);
 assert.deepEqual(await rows('select 1 from properties where video_url is not null'),[]);
 assert.deepEqual(await listings(),before,'only the link was cleared');
 assert.deepEqual(await rows('select count(*)::int n from private.home_media_items'),queued,'no cleanup is queued for a file that is already gone');
 assert.deepEqual(await rows("select distinct mime_type from portal_guide_files"),[{mime_type:'application/pdf'}]);
 assert.deepEqual(await rows('select id,published from portal_guides where id=any($1) order by id',[[written,mixed,recording]]),[{id:written,published:true},{id:mixed,published:true},{id:recording,published:false}]);
 await db.exec(migration);assert.deepEqual(await listings(),before,'running it twice is harmless');
});
