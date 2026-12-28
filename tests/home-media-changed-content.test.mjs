import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

const migration='20261228091935_home_media_read_changed_content.sql';
const leftover='ba16fdf5-5427-4073-9be0-b2f478fce609';
const read=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');
const url=key=>'https://fixture.example/storage/v1/object/public/property-media/'+key.split('/').map(encodeURIComponent).join('/');
const listingFile=(listing,name)=>`properties/listings/${listing}/${name}`;
// Key order and the order inside "mapped" carry no meaning.
const ordered=value=>Array.isArray(value)?[...value].sort():value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;

async function database(t,{before=async()=>{},budget='3 seconds'}={}){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(supabasePlatform);
 await db.exec('create table public.jobs_cms_entries(id uuid primary key default gen_random_uuid(),body jsonb not null);create table public.gary_cms_entries(id uuid primary key default gen_random_uuid(),body jsonb not null)');
 await db.exec((await read('setup.sql')).split('-- Migration: '+migration)[0]);
 const value=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.v;
 // The original full read stays available as the reference for every comparison.
 await db.exec((await value("select pg_get_functiondef('private.home_media_live_reference_lookup()'::regprocedure) v")).replace('private.home_media_live_reference_lookup','private.full_read'));
 await db.exec('create table storage.s3_multipart_uploads(bucket_id text,key text);update private.home_media_control set permanent_enabled=true,detached_cleanup_enabled=true,listing_inactivity_enabled=true');
 // Older rows can hold links that today's listing validation would reject.
 await db.exec('alter table public.properties disable trigger user');
 for(const {name} of (await db.query("select conname as name from pg_constraint where conrelid='public.properties'::regclass and contype='c'")).rows)await db.exec(`alter table public.properties drop constraint "${name}"`);
 await before({db,value});
 const update=await read('migrations/'+migration);assert.equal(update.split("default '3 seconds'").length,2);
 await db.exec(update.replace("default '3 seconds'",`default '${budget}'`));
 const step=()=>value('select public.home_media_observe_hourly() v');
 const sameAsFullRead=async label=>assert.deepEqual(ordered(await value('select private.home_media_live_reference_lookup() v')),ordered(await value('select private.full_read() v')),label);
 const savedIsCurrent=async label=>assert.deepEqual(ordered(await value('select reference_lookup v from private.home_media_observation')),ordered(await value('select private.full_read() v')),label);
 await db.exec("set track_functions='all'");
 const reads=async run=>{
  const count=async()=>{await db.exec('select pg_stat_force_next_flush()');return value("select coalesce(sum(calls),0)::int v from pg_stat_user_functions where schemaname='private' and funcname='home_media_reference_evidence'");};
  const start=await count();const result=await run();return {result,read:await count()-start};
 };
 const addFile=async(name,bucket='property-media')=>{await db.query("insert into storage.objects(bucket_id,name,metadata) values($1,$2,'{\"size\":20}')",[bucket,name]);return name;};
 return {db,value,step,sameAsFullRead,savedIsCurrent,reads,addFile,remembered:()=>value('select count(*)::int v from private.home_media_reference_memory'),
  documents:()=>value("select count(distinct d::text)::int v from private.home_media_reference_documents() d")};
}
const varied=async({db})=>{
 const ids=(await db.query('select id from public.properties order by id limit 3')).rows.map(r=>r.id);
 await db.query('update public.properties set images=$2,image_filenames=$3,image_metadata=$4,description_en=$5 where id=$1',[ids[0],
  [url('a/plain.webp'),url('a/with space.webp'),url('a/ünï phòng.webp'),url('a/%.webp')],
  {[url('a/plain.webp')]:'Living ROOM.jpg',[url('a/gone.webp')]:'orphan name.jpg',odd:7},
  {[url('a/with space.webp')]:{public_filename:'Kitchen.JPG',alt:'  Padded  '},[url('a/meta.webp')]:'text only'},'See base-only.webp in the archive']);
 await db.query('insert into public.jobs_cms_entries(body) values($1),($2)',[{hero:{src:url('shared/one.webp')},raw:'dir/key%20two.webp',none:null,list:[1,true,'x/y.webp']},{}]);
 await db.query('insert into public.gary_cms_entries(body) values($1)',[{video:'https://fixture.example/storage/v1/object/public/listing-videos/tour/clip.mp4',text:'É'.repeat(1025)}]);
 return ids;
};

test('the remembered list always equals a full read, and an edit re-reads only that document',async t=>{
 let ids;const h=await database(t,{before:async x=>{ids=await varied(x);}}),{db,value}=h;
 assert.equal(await h.remembered(),await h.documents(),'the update reads everything once');
 await h.sameAsFullRead('after the update');
 let run=await h.reads(h.step);assert.equal(run.result.error,null);assert.equal(run.read,0);await h.savedIsCurrent('first check');

 await db.query('update public.properties set images=images||$2::text[] where id=$1',[ids[1],[url('new/added photo.webp')]]);
 await h.sameAsFullRead('an edit is seen before the next check');
 assert.equal(await value("select private.home_media_live_reference_lookup()->'exact' ? 'property-media/new/added photo.webp' v"),true);
 run=await h.reads(h.step);assert.equal(run.result.error,null);assert.equal(run.read,1,'only the edited listing is read');await h.savedIsCurrent('after the edit');

 await db.exec("delete from public.jobs_cms_entries where body='{}';delete from public.gary_cms_entries");
 await db.query('insert into public.gary_cms_entries(body) values($1),($1)',[{cover:url('visa/cover.webp')}]);
 await h.sameAsFullRead('deleted and new pages');
 run=await h.reads(h.step);assert.equal(run.read,2);await h.savedIsCurrent('after deletions');
 assert.equal(await h.remembered(),await h.documents(),'documents that no longer exist are forgotten');
 assert.equal(await value("select reference_lookup->'exact' ? 'listing-videos/tour/clip.mp4' v from private.home_media_observation"),false);
 run=await h.reads(h.step);assert.equal(run.read,0,'nothing is read again while nothing changed');

 for(const role of ['anon','authenticated','service_role'])assert.equal(await value(`select has_table_privilege('${role}','private.home_media_reference_memory','select')
  or has_function_privilege('${role}','private.home_media_read_references(interval)','execute') or has_function_privilege('${role}','private.home_media_reference_list(bytea[],jsonb)','execute')
  or has_function_privilege('${role}','private.home_media_reference_fingerprints()','execute') or has_function_privilege('${role}','private.home_media_reference_rules()','execute') v`),false,role);
});

test('a photo named only by content that was not read yet survives the last check before removal',async t=>{
 const h=await database(t),{db,value}=h,listing=await value('select id v from public.properties order by id limit 1');
 const [used,unused]=[await h.addFile(listingFile(listing,'used.webp')),await h.addFile(listingFile(listing,'unused.webp'))];
 assert.equal((await h.step()).recorded,2,'neither photo is used yet');
 await db.exec("update private.home_media_items set expires_at=now()-interval '1 hour' where source='unused_listing'");
 // Saving normally clears the timer. Without that trigger only the last check is left.
 await db.exec('alter table public.jobs_cms_entries disable trigger user');
 await db.query('insert into public.jobs_cms_entries(body) values($1)',[{hero:url(used)}]);
 const run=await value('select public.home_media_claim() v');assert.equal(run.items.length,2);
 const targets=[];for(const item of run.items)targets.push(await value('select public.home_media_target($1,$2,true) v',[run.id,item.id]));
 assert.deepEqual(targets.filter(Boolean).map(target=>target.name),[unused]);
 assert.equal(await value('select count(*)::int v from private.home_media_items where name=$1',[used]),0,'the photo in use is released');
});

test('nothing remembered under older reading rules is used again',async t=>{
 const h=await database(t,{before:varied}),{db,value}=h;await h.step();
 assert.equal(await value("select reference_lookup->'exact' ? 'property-media/x/y.webp' v from private.home_media_observation"),true);
 const count=await h.documents();
 await db.exec((await value("select pg_get_functiondef('private.home_media_raw_key(text)'::regprocedure) v")).replace('length(p_value) between','false and length(p_value) between'));
 await h.sameAsFullRead('before the next check');
 assert.equal(await value("select private.home_media_live_reference_lookup()->'exact' ? 'property-media/x/y.webp' v"),false);
 const run=await h.reads(h.step);assert.equal(run.result.error,null);assert.equal(run.read,count,'every document is read again');
 await h.savedIsCurrent('after the rule change');assert.equal(await h.remembered(),count);
});

test('a change to every page is read in pieces, and no file is checked before all of it is read',async t=>{
 const h=await database(t,{budget:'0 seconds',before:async({db})=>{
  await db.query("insert into public.jobs_cms_entries(body) select jsonb_build_object('n',g,'cover',$1||g||'.webp') from generate_series(1,70) g",['https://fixture.example/storage/v1/object/public/property-media/pages/']);
 }}),{db,value}=h;
 for(let i=1;i<=70;i++)await h.addFile(`pages/${i}.webp`);
 const loose=await h.addFile('pages/loose.webp');
 await db.exec("update public.jobs_cms_entries set body=body||'{\"edited\":true}'");
 const before=await value('select count(*)::int v from private.home_media_reference_memory');
 for(const pieces of [1,2]){
  const {result,read}=await h.reads(h.step);
  assert.deepEqual([result.status,result.checked,result.total,result.recorded,result.error],['running',0,71,0,null]);
  assert.equal(read,25);assert.equal(await h.remembered(),before-70+25*pieces);
  assert.equal(await value("select count(*)::int v from private.home_media_items where source='unused_listing'"),0,'no timer starts early');
 }
 const {result,read}=await h.reads(h.step);
 assert.equal(read,20);assert.deepEqual([result.status,result.checked,result.recorded],['complete',71,1]);
 assert.equal(await value("select name v from private.home_media_items where source='unused_listing'"),loose);
 await h.savedIsCurrent('all pieces together');
});

test('what was read stays saved when the file check fails',async t=>{
 const h=await database(t,{before:varied}),{db,value}=h;await h.step();
 await h.addFile('loose/new.webp');
 await db.query('insert into public.jobs_cms_entries(body) values($1)',[{cover:url('visa/late.webp')}]);
 await db.exec(`create function pg_temp.fail_check() returns trigger language plpgsql as $$ begin raise exception 'Fixture failure'; end $$;
  create trigger fail_check before insert on private.home_media_items for each row execute function pg_temp.fail_check()`);
 let run=await h.reads(h.step);assert.deepEqual([run.result.status,run.result.error,run.read],['failed','observation_failed',1]);
 await h.savedIsCurrent('the new list is kept');
 await db.exec('drop trigger fail_check on private.home_media_items');
 run=await h.reads(h.step);assert.deepEqual([run.result.status,run.result.error,run.read],['complete',null,0]);
 assert.equal(await value("select state v from private.home_media_items where name='loose/new.webp'"),'retained');
});

test('a missing document stops the check instead of making its photos look unused',async t=>{
 const h=await database(t,{before:varied}),{db}=h;
 for(const documents of ["array['\\x00'::bytea]",'null'])await assert.rejects(()=>db.query(`select private.home_media_reference_list(${documents})`),{code:'55000'});
 await assert.rejects(()=>db.query("select private.home_media_reference_list('{}',null)"),{code:'55000'});
});

test('one call checks 600 files and a pass covers every file once',async t=>{
 const h=await database(t,{before:varied}),{db,value}=h;
 await db.exec("insert into storage.objects(bucket_id,name,metadata) select 'property-media','bulk/'||lpad(g::text,5,'0')||'.webp','{\"size\":1}' from generate_series(1,1300) g");
 const seen=[];for(let i=0;i<3;i++){const {status,checked,error}=await h.step();seen.push([status,checked,error]);}
 assert.deepEqual(seen,[['running',600,null],['running',1200,null],['complete',1300,null]]);
 assert.equal(await value("select count(*)::int v from private.home_media_items where source='unused_listing' and state='retained'"),1300);
});

test('only the leftover video record is closed',async t=>{
 const add=async({db},id,name,file)=>{
  if(file)await db.query("insert into storage.objects(bucket_id,name,metadata) values('listing-videos',$1,'{\"size\":1}')",[name]);
  await db.query(`insert into private.home_media_items(id,bucket,name,source,state,hold_reason,object_id,object_version,expires_at) values($1,'listing-videos',$2,'detached','review','identity',gen_random_uuid(),'1',now()-interval '8 days')`,[id,name]);
 };
 const [other,replaced]=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
 const h=await database(t,{before:async x=>{await add(x,leftover,'tour/gone.mp4',false);await add(x,other,'tour/also-gone.mp4',false);await add(x,replaced,'tour/replaced.mp4',true);}}),{db,value}=h;
 const states=async()=>Object.fromEntries((await db.query('select id,state from private.home_media_items order by id')).rows.map(r=>[r.id,r.state]));
 assert.deepEqual(await states(),{[other]:'review',[replaced]:'review',[leftover]:'removed'});
 assert.equal(await value('select removed_at is not null and hold_reason is null and object_id is null v from private.home_media_items where id=$1',[leftover]),true);
 // The same record is left alone if its file exists after all.
 await db.query("update private.home_media_items set state='review',hold_reason='identity',removed_at=null where id=$1",[leftover]);
 await db.exec("insert into storage.objects(bucket_id,name,metadata) values('listing-videos','tour/gone.mp4','{\"size\":1}')");
 const update=await read('migrations/'+migration);await db.exec(update.slice(update.indexOf('update private.home_media_items i set'),update.lastIndexOf('commit;')));
 assert.equal((await states())[leftover],'review');
});
