import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

const migration='20261224180000_home_media_cleanup_performance.sql',filterMigration='20261224190000_home_media_cleanup_filter_order.sql';
const read=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');
const url=key=>'https://fixture.example/storage/v1/object/public/property-media/'+key.split('/').map(encodeURIComponent).join('/');
const rawUrl=key=>'https://fixture.example/storage/v1/object/public/property-media/'+key;
const bucket='garyhome-r2-production',origin='https://fixture.r2.dev';

async function database(t){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(supabasePlatform);
 await db.exec('create table public.jobs_cms_entries(body jsonb not null)');
 await db.exec((await read('setup.sql')).split('-- Migration: '+migration)[0]);
 // Keep the replaced functions beside the new ones as the reference behaviour.
 for(const [name,copy] of [['private.home_media_content_referenced','private.old_content_referenced'],['private.home_media_stage_candidates(uuid)','private.old_stage'],['public.home_r2_schedule_abandoned','public.old_schedule']]){
  const {rows}=await db.query('select pg_get_functiondef(p.oid) d from pg_proc p where p.oid=to_regproc($1) or p.oid=to_regprocedure($1)',[name]);
  await db.exec(rows[0].d.replace(/(FUNCTION )[\w.]+\(/,'$1'+copy+'('));
 }
 await db.exec("create table storage.s3_multipart_uploads(bucket_id text,key text);update private.home_media_control set permanent_enabled=true,detached_cleanup_enabled=true");
 const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.v;
 return {db,value};
}
const candidate=async(db,name)=>{
 await db.query("insert into storage.objects(bucket_id,name,metadata) values('property-media',$1,'{\"size\":20}')",[name]);
 return (await db.query(`insert into private.home_media_items(bucket,name,source,state,object_id,object_version,expires_at,unreferenced_since)
  select bucket_id,name,'detached','candidate',id,version,now()-interval '1 day',now()-interval '3 days' from storage.objects where bucket_id='property-media' and name=$1 returning id`,[name])).rows[0].id;
};

test('the batch check keeps exactly the files the original check kept',async t=>{
 const {db,value}=await database(t);
 const listings=(await db.query('select id from public.properties order by id limit 3')).rows.map(r=>r.id);
 const names=['a/plain.webp','a/with space.webp','a/ünï phòng.webp','a/quote".webp','a/CASE.webp','a/case.webp','a/encoded.webp','a/base-only.webp','a/image-key.webp',
  'a/meta-key.png','a/shared.webp','a/shared-raw.webp','a/held.webp','a/prefix.web','a/prefix.webp','a/original.webp','a/original-spaced.webp','a/draft.webp','a/unused.webp','b/plain.webp','a/query.webp','a/percent%.webp','a/enquiry.webp'];
 for(const name of names)await db.query("insert into storage.objects(bucket_id,name,metadata,user_metadata) values('property-media',$1,'{\"size\":1}',$2)",
  [name,name.includes('original')?{original_filename:name.includes('spaced')?'  Living ROOM.jpg ':'Kitchen.JPG'}:{}]);
 await db.query("insert into storage.objects(bucket_id,name,metadata) values('listing-videos','tour/clip.mp4','{\"size\":1}'),('listing-videos','tour/unused.mp4','{\"size\":1}')");
 // Older rows can hold links that today's listing validation would reject.
 await db.exec('alter table public.properties disable trigger user;alter table public.properties drop constraint properties_video_url_check');
 await db.query('update public.properties set images=$2,image_metadata=$3,image_filenames=$4,description_en=$5 where id=$1',[listings[0],
  [rawUrl('a/plain.webp'),url('a/with space.webp'),url('a/ünï phòng.webp'),rawUrl('a/CASE.webp'),rawUrl('a/%65ncoded.webp'),rawUrl('a/quote".webp')],
  {[rawUrl('a/image-key.webp')]:{public_filename:'KITCHEN.jpg'}},{[rawUrl('a/meta-key.png')]:'living room.JPG'},'See base-only.webp in the archive']);
 await db.query('update public.properties set description_en=$2,address=$3,video_url=$4 where id=$1',[listings[1],'base-only.webp',rawUrl('a/query.webp')+'?width=20#x','https://fixture.example/storage/v1/object/public/listing-videos/tour/clip.mp4']);
 await db.query('insert into public.jobs_cms_entries values($1),($2)',[{hero:{src:url('a/shared.webp')}},{file:'a/shared-raw.webp',other:rawUrl('a/prefix.webp')}]);
 await db.query("insert into private.home_media_review_holds(bucket,name,reason) values('property-media','a/held.webp','recovery_hold')").catch(async()=>{
  await db.query("insert into auth.users(id,email) values('00000000-0000-4000-8000-000000000001','a@example.invalid')");
  await db.query("insert into private.home_media_review_holds(bucket,name,actor,reason) values('property-media','a/held.webp','00000000-0000-4000-8000-000000000001','recovery_hold')");
 });
 await db.exec(await read('migrations/'+migration));await db.exec(await read('migrations/'+filterMigration));
 const {rows}=await db.query(`select o.bucket_id||':'||o.name||':'||f original_flag,private.old_content_referenced(o.bucket_id,o.name,f) old,private.home_media_content_referenced(o.bucket_id,o.name,f) single,
   exists(select 1 from private.home_media_content_hits((select array_agg(bucket_id order by id) from storage.objects),(select array_agg(name order by id) from storage.objects),f) h where h.bucket=o.bucket_id and h.name=o.name) batch
  from storage.objects o cross join (values(false),(true)) flags(f)`);
 for(const row of rows){assert.equal(row.single,row.old,'single '+row.original_flag);assert.equal(row.batch,row.old,'batch '+row.original_flag);}
 const kept=new Set(rows.filter(r=>r.old).map(r=>r.original_flag));
 for(const name of ['a/plain.webp','a/with space.webp','a/ünï phòng.webp','a/encoded.webp','a/base-only.webp','a/image-key.webp','a/shared.webp','a/shared-raw.webp','a/held.webp','a/query.webp'])assert.ok(kept.has('property-media:'+name+':false'),name);
 assert.ok(!kept.has('property-media:a/unused.webp:true'));assert.ok(!kept.has('listing-videos:tour/unused.mp4:false'));assert.ok(kept.has('listing-videos:tour/clip.mp4:false'));
 assert.ok(!kept.has('property-media:a/original.webp:false')&&kept.has('property-media:a/original.webp:true'));
 assert.equal(await value("select has_function_privilege('service_role','private.home_media_confirmed_unused(uuid[])','execute') v"),false);
 // An item that was not part of the check is never reported as unused.
 const id=await candidate(db,'a/new.webp');
 assert.deepEqual(await value('select private.home_media_confirmed_unused($1) v',[[id,'00000000-0000-4000-8000-00000000dead']]),[id]);
});

test('a scheduled run finishes within the database limit on production-sized content and still protects used files',async t=>{
 const {db,value}=await database(t);
 // About 340 listings and six million characters, as measured on 24 December 2026.
 const columns=(await db.query("select column_name c from information_schema.columns where table_schema='public' and table_name='properties' and is_generated='NEVER' and column_name not in ('id','slug','listing_code','images','description_en')")).rows.map(r=>'"'+r.c+'"').join(',');
 await db.exec('alter table public.properties disable trigger user;alter table public.properties drop constraint properties_description_en_check');
 await db.exec(`insert into public.properties(id,slug,listing_code,images,description_en,${columns})
  select gen_random_uuid(),'bulk-'||g,'GH-9'||lpad(g::text,5,'0'),array(select 'https://fixture.example/storage/v1/object/public/property-media/bulk/'||g||'/'||i||'.webp' from generate_series(1,28) i),
   repeat('A quiet home near the lake with good light. ',340),${columns} from (select * from public.properties order by id limit 1) p cross join generate_series(1,340) g`);
 await db.exec('alter table public.properties enable trigger user');
 assert.ok(await value('select sum(length(to_jsonb(p)::text))::int v from public.properties p')>5_500_000);
 const used=await candidate(db,'bulk/200/7.webp'),unused=[];
 for(let i=0;i<39;i++)unused.push(await candidate(db,'orphan/'+i+'.webp'));
 // Listing uploads that stay tracked, a few loose expired uploads, and unsaved edits.
 const listing=await value('select id v from public.properties order by id limit 1'),editor='00000000-0000-4000-8000-000000000009';
 await db.query("insert into auth.users(id,email) values($1,'editor@example.invalid')",[editor]);
 await db.query(`insert into storage.objects(bucket_id,name,metadata,owner_id) select 'property-media',case when g<=3340 then 'properties/listings/'||$1::text||'/f'||g||'/x.webp' else 'loose/'||g||'.webp' end,'{"size":20}',$2::uuid from generate_series(1,3350) g`,[listing,editor]);
 await db.query(`insert into private.home_media_items(bucket,name,source,state,upload_owner,upload_until)
  select bucket_id,name,'upload','uploading',$1::uuid,now()-interval '1 day' from storage.objects where owner_id::text=$1::text`,[editor]);
 await db.query("insert into private.home_media_edit_checkpoints(actor,id,revision,links) select $1::uuid,gen_random_uuid(),1,jsonb_build_array('property-media/'||case when g=1 then 'loose/3341.webp' else 'draft/'||g||'.webp' end) from generate_series(1,700) g",[editor]);
 let start=performance.now();await value("select private.old_content_referenced('property-media','orphan/0.webp',false) v");const before=performance.now()-start;
 await db.exec(await read('migrations/'+migration));await db.exec(await read('migrations/'+filterMigration));
 const lookups=()=>value("select coalesce(sum(calls),0)::int v from pg_stat_user_functions where funcname='home_media_edit_referenced'");
 await db.exec("set track_functions='all';select pg_stat_force_next_flush()");const lookupsBefore=await lookups();
 start=performance.now();
 const claim=await value('select public.home_media_claim() v');const after=performance.now()-start;
 await db.exec('select pg_stat_force_next_flush()');const checked=await lookups()-lookupsBefore;
 t.diagnostic(`unsaved-edit lookups: ${checked}`);
 assert.ok(checked>0&&checked<300,'looked up unsaved edits for '+checked+' files');
 t.diagnostic(`one original check ${Math.round(before)} ms; full claim of 40 files ${Math.round(after)} ms`);
 assert.equal(claim.status,'ok');assert.ok(after<8000,'claim took '+after+' ms');assert.equal(claim.items.length,20);
 assert.ok(!claim.items.some(item=>item.id===used));
 assert.equal(await value('select state v from private.home_media_items where id=$1',[used]),'retained');
 assert.equal(await value("select count(*)::int v from private.home_media_items where state='trashed' and source='detached'"),39);
 assert.equal(await value("select count(*)::int v from private.home_media_items where state='uploading'"),3341,'listing uploads and the file in an unsaved edit stay untouched');
 assert.equal(await value("select count(*)::int v from private.home_media_items where state='trashed' and name like 'loose/%'"),9);
});

test('abandoned R2 files are scheduled once, in the original order, and never while in use',async t=>{
 const {db,value}=await database(t);
 const listing=await value('select id v from public.properties order by id limit 1'),key=name=>`properties/listings/${listing}/${name}`;
 const photo=(name,age='10 days')=>db.query(`insert into private.home_r2_listing_photos(bucket,object_key,listing_id,upload_owner,public_origin,original_filename,mime_type,bytes,sha256,state,ready_at,created_at)
  values($1,$2,$3,gen_random_uuid(),$4,'x.webp','image/webp',10,repeat('a',64),'ready',now()-$5::interval,now()-$5::interval)`,[bucket,key(name),listing,origin,age]);
 await photo('used.webp');await photo('orphan.webp');await photo('older.webp','20 days');await photo('recent.webp','1 day');await photo('part.web'+'p');await photo('suffix.webp');
 for(const name of ['loose.webp','loose-used.webp','orphan.webp'])await db.query(`insert into private.home_r2_inventory(bucket,object_key,bytes,etag,modified_at,cycle,observations,unreferenced_since)
  values($1,$2,10,'e',now()-interval '10 days',gen_random_uuid(),2,now()-interval '9 days')`,[bucket,key(name)]);
 // suffix.webp appears only inside a longer key, which the original search also protects.
 await db.query('insert into public.jobs_cms_entries values($1)',[{a:origin+'/'+key('used.webp'),b:key('suffix.webp.bak'),c:key('loose-used.webp')}]);
 await db.exec(await read('migrations/'+migration));await db.exec(await read('migrations/'+filterMigration));
 const run=async name=>{
  await db.exec('begin');
  const queued=await value(`select public.${name}($1,$2,$3,$4) v`,[bucket,origin,bucket+'-drafts',bucket+'-deletion']);
  const {rows}=await db.query('select object_key,registered,source_bucket,expected_bytes,expected_sha256,expected_etag from private.home_r2_recovery order by object_key');
  await db.exec('rollback');return {queued,rows};
 };
 const old=await run('old_schedule'),next=await run('home_r2_schedule_abandoned');
 assert.deepEqual(next,old);
 assert.deepEqual(next.rows.map(r=>r.object_key),['loose.webp','older.webp','orphan.webp','part.webp'].map(key));
 for(let i=0;i<2;i++)await value('select public.home_r2_schedule_abandoned($1,$2,$3,$4) v',[bucket,origin,bucket+'-drafts',bucket+'-deletion']);
 assert.equal(await value('select count(*)::int v from private.home_r2_recovery'),4);
});
