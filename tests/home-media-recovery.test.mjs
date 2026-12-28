import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {supabasePlatform} from './supabase-platform.fixture.mjs';

const owner='00000000-0000-4000-8000-000000000001';
const editor='00000000-0000-4000-8000-000000000002';
const other='00000000-0000-4000-8000-000000000003';
const listing='10000000-0000-4000-8000-000000000001';
const second='10000000-0000-4000-8000-000000000002';
const bucket='property-media';
const url=key=>'https://fixture.example/storage/v1/object/public/property-media/'+key;
const problem=code=>error=>error.code===code;

test('saved photo recovery and reversible holds use the authenticated database paths',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(supabasePlatform);
  const setup=await readFile(new URL('../supabase/setup.sql',import.meta.url),'utf8');
  try{await db.exec(setup);}
  catch(error){throw new Error(`${error.message} at setup line ${setup.slice(0,Number(error.position)-1).split('\n').length}`);}
  await db.exec(`
    insert into auth.users(id,email,email_confirmed_at) values
      ('${owner}','owner@protonmail.com',now()),('${editor}','editor-one@garyhome.com',now()),
      ('${other}','editor-two@garyhome.com',now());
    insert into public.team_members(user_id,role,email,display_name,bootstrap_owner)
    values ('${owner}','owner','owner@protonmail.com','Owner',true),
      ('${editor}','editor','editor-one@garyhome.com','First editor',false),
      ('${other}','editor','editor-two@garyhome.com','Second editor',false);
    create table public.jobs_cms_entries(body jsonb not null);
    create table public.gary_cms_entries(body jsonb not null);
    update private.home_media_control set permanent_enabled=true,listing_inactivity_enabled=true;
    set statement_timeout='8s';
  `);
  const as=async(role='postgres',actor='')=>{
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
    await db.exec('set role '+role);
  };
  const value=async(sql,params=[]) => (await db.query(sql,params)).rows[0]?.value;
  const rpc=(name,args=[])=>value(`select public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as value`,args);
  const add=(key,uploader)=>db.query("insert into storage.objects(bucket_id,name,metadata,owner_id) values($1,$2,'{\"size\":20}',$3)",
    [bucket,key,uploader]);
  const version=id=>value('select to_jsonb(updated_at) value from public.properties where id=$1',[id]);
  const images=id=>value('select images value from public.properties where id=$1',[id]);

  await t.test('a mixed batch requires both uploader and listing creator and preserves the original gallery',async()=>{
    const create=async(id,actor)=>{
      await as('authenticated',actor);
      await db.query(`insert into public.properties(id,slug,title_en,title_vi,district_slug,address)
        select $1,$2,'Recovery fixture','Recovery fixture',slug,'Fixture' from public.neighbourhoods order by slug limit 1`,[id,'recovery-'+id.slice(-1)]);
    };
    await create(listing,editor);
    await create(second,other);
    const firstKeys=['left','own-one','other','own-two','right'].map(name=>`properties/listings/${listing}/fixture/${name}.webp`);
    const secondKey=`properties/listings/${second}/fixture/wrong-listing.webp`;
    const files=firstKeys.map(url);
    const filenames=Object.fromEntries(files.map((src,i)=>[src,`Original ${i}.webp`]));
    const metadata=Object.fromEntries(files.map((src,i)=>[src,{alt_en:`Photo ${i}`}]));
    await as();
    for(const [i,key] of firstKeys.entries())await add(key,i===2?other:editor);
    await add(secondKey,editor);
    await as('authenticated',editor);
    await db.query("update public.properties set images=$2,image_filenames=$3,image_metadata=$4,status='published' where id=$1",[listing,files,filenames,metadata]);
    await db.query("update public.properties set images=$2,image_filenames='{}',image_metadata='{}' where id=$1",[listing,[files[0],files[4]]]);
    await as('authenticated',other);
    await db.query('update public.properties set images=$2 where id=$1',[second,[url(secondKey)]]);
    await db.query("update public.properties set images='{}' where id=$1",[second]);
    const read=async(id=listing)=>(await rpc('home_listing_photo_recovery',[id])).items;
    const restore=(id,items,saved,capacity=40)=>rpc('home_listing_photo_recovery',[id,
      items.map(({id,removed_at})=>({id,removed_at})),saved,capacity]);
    assert.deepEqual(await read(),[],'uploader on a listing created by someone else');
    assert.deepEqual(await read(second),[],'creator of a listing did not upload this photo');
    await as('authenticated',owner);
    const all=await read(),deletedItems=await read(second),deletedVersion=await version(second);
    assert.deepEqual(all.map(photo=>photo.src),files.slice(1,4));
    assert.equal(deletedItems.length,1);
    assert.ok(all.every(photo=>Date.parse(photo.expires_at)-Date.parse(photo.removed_at)===48*60*60*1000));
    await as('authenticated',editor);
    const visible=await read(),before=await version(listing);
    assert.deepEqual(visible.map(photo=>photo.src),[files[1],files[3]]);
    assert.deepEqual(await read(second),[]);
    const published=await value('select to_jsonb(p) value from public.properties p where id=$1',[listing]);
    assert.equal(published.status,'published');
    const checkpoint={key:'10000000-0000-4000-8000-000000000003',listingId:listing,title:'Fixture',savedAt:1,
      baseGallery:{images:[files[0],files[4]]},gallery:{images:[]},pending:[],
      draft:{...published,title_en:'Unsaved title',title_vi:'Tiêu đề chưa lưu',amenities:['Pool'],address:'Unsaved address',
        price:1750,description_en:'Working description',status:'draft',images:[]},
      removed:[{src:files[1]},{src:files[2]},{src:url(secondKey)}]};
    assert.equal(await rpc('home_media_gallery_checkpoints',[editor,checkpoint,false]),'saved');
    await as();
    assert.deepEqual(await value('select links value from private.home_media_edit_checkpoints where id=$1',[checkpoint.key]),[bucket+'/'+firstKeys[1]]);
    await as('authenticated',other);
    assert.deepEqual(await rpc('home_media_gallery_checkpoints',[other]),[]);
    await assert.rejects(()=>rpc('home_media_gallery_checkpoints',[editor]),problem('42501'));
    await assert.rejects(()=>rpc('home_media_gallery_checkpoints',[editor,checkpoint,true]),problem('42501'));
    await as('authenticated',editor);
    assert.deepEqual((await rpc('home_media_gallery_checkpoints',[editor]))[0].draft,checkpoint.draft);
    assert.equal(await rpc('home_media_gallery_checkpoints',[editor,checkpoint,true]),'discarded');
    assert.deepEqual(await rpc('home_media_gallery_checkpoints',[editor]),[]);
    assert.deepEqual(await value('select to_jsonb(p) value from public.properties p where id=$1',[listing]),published);
    await as();
    assert.equal(await value('select count(*)::integer value from storage.objects where bucket_id=$1 and name=any($2)',[bucket,firstKeys]),5);
    assert.equal(await value('select private.home_media_referenced($1,$2) value',[bucket,firstKeys[0]]),true);
    await as('authenticated',editor);
    await assert.rejects(()=>restore(listing,all,before),problem('PT409'));
    await assert.rejects(()=>restore(listing,[visible[0],visible[0]],before),problem('PT409'));
    await assert.rejects(()=>restore(listing,visible,before,1),error=>error.message==='listing_cleanup.restore_capacity');
    assert.deepEqual(await images(listing),[files[0],files[4]],'any rejected item rolls back the entire batch');
    const restored=await restore(listing,visible,before);
    assert.deepEqual(restored.gallery.images,[files[0],files[1],files[3],files[4]]);
    await assert.rejects(()=>restore(listing,visible,restored.updated_at),problem('PT409'));
    assert.deepEqual(await read(),[],'a fresh authenticated read cannot see consumed removals');
    await as('authenticated',owner);
    const last=await restore(listing,[all[1]],restored.updated_at);
    assert.deepEqual(last.gallery.images,files);
    for(const src of files.slice(1,4)){
      assert.equal(last.gallery.image_filenames[src],filenames[src]);
      assert.deepEqual(last.gallery.image_metadata[src],metadata[src]);
    }
    await rpc('home_listing_delete_prepare',[second,deletedVersion]);
    for(const actor of [editor,other,owner]){
      await as('authenticated',actor);
      assert.deepEqual(await read(second),[]);
      await assert.rejects(()=>restore(second,deletedItems,deletedVersion),problem('PT409'));
    }
    await as('authenticated',editor);
    await db.query('update public.properties set images=$2,image_filenames=image_filenames-$3,image_metadata=image_metadata-$3 where id=$1',
      [listing,files.filter(src=>src!==files[1]),files[1]]);
    const [removedAgain]=await read(),latest=await version(listing);
    assert.equal(removedAgain.id,visible[0].id);
    await assert.rejects(()=>restore(listing,[visible[0]],latest),problem('PT409'));
    await as('service_role');
    const job=await rpc('home_media_claim',[owner,removedAgain.id,removedAgain.expires_at]);
    assert.equal((await rpc('home_media_target',[job.id,removedAgain.id,true])).name,firstKeys[1]);
    await as('authenticated',editor);
    assert.deepEqual(await read(),[]);
    await assert.rejects(()=>restore(listing,[removedAgain],latest),problem('PT409'));
    await as('service_role');
    await rpc('home_media_finish',[job.id]);
    await as('anon');
    await assert.rejects(()=>read(),problem('42501'));
  });

  await t.test('hold history, restart, pagination and cleanup ordering',async()=>{
    const key='archive/recovery-fixture.webp',replaced='archive/recovery-replaced.webp',legacy='archive/recovery-48h.webp';
    await as();
    for(const name of [key,replaced,legacy])await add(name,owner);
    await db.exec(`
      insert into storage.objects(bucket_id,name,metadata)
        select 'property-media','archive/filler-'||i||'.webp','{"size":20}' from generate_series(1,31) i;
      insert into private.home_media_review_holds(bucket,name,actor,reason)
        select bucket_id,name,'${owner}','recovery_hold' from storage.objects where name like 'archive/%';
      insert into private.home_media_items(bucket,name,source,state,object_id,object_version,expires_at,unreferenced_since)
        select bucket_id,name,'detached','trashed',id,version,now()+interval '40 hours',now()-interval '8 hours'
        from storage.objects where name='${legacy}';
    `);
    const legacySnapshot=()=>value("select to_jsonb(i) value from private.home_media_items i where name=$1",[legacy]);
    const original48=await legacySnapshot();
    const holds=(filter,query='',offset=0,manifest=false)=>rpc('home_media_recovery_holds',[filter,query,offset,manifest]);
    const activeTicket=async name=>(await holds('recovery',name,0,true)).items[0];
    const release=ticket=>rpc('home_media_release_recovery',[ticket,true]);
    const reinstate=id=>rpc('home_media_reinstate_recovery',[id]);
    const claim=token=>rpc('home_media_claim_unused',[owner,token.id,token.expires_at]);
    const finish=job=>rpc('home_media_finish',[job.id]);
    const target=job=>rpc('home_media_target',[job.id,job.items[0].id,true]);
    await as('authenticated',owner);
    const firstPage=await holds('recovery'),lastPage=await holds('recovery','',30);
    assert.equal(firstPage.items.length,30);
    assert.equal(firstPage.hasMore,true);
    assert.equal(lastPage.items.length,4);
    assert.equal((await holds('recovery','',0,true)).items.length,34);
    const first=await activeTicket(key),old48=await activeTicket(legacy);
    await as('authenticated',editor);
    await assert.rejects(()=>holds('recovery'),problem('42501'));
    await assert.rejects(()=>release(first),problem('42501'));
    await assert.rejects(()=>reinstate(first.objectId),problem('42501'));
    await as('authenticated',owner);
    const initial=await release(first),replaceRelease=await release(await activeTicket(replaced));
    assert.equal(initial.reason,'waiting');
    assert.ok(initial.eligible_at);
    assert.equal((await holds('released',key)).items[0].released_target.releaseId,initial.releaseId);
    assert.deepEqual((await rpc('home_media_dashboard',['overview'])).holdCounts,{recovery:32,released:2});
    await release(old48);
    await as();
    assert.deepEqual(await legacySnapshot(),original48);
    await db.query('update storage.objects set version=gen_random_uuid()::text where name=$1',[replaced]);
    await as('authenticated',owner);
    await assert.rejects(()=>reinstate(replaceRelease.releaseId),problem('PT409'));
    assert.deepEqual((await holds('released',replaced)).items,[]);
    const h48=await holds('released',legacy,0,true);
    await reinstate(h48.items[0].releaseId);

    await as('service_role');
    const manual=await claim(initial.manual_target);
    assert.equal(manual.status,'ok');
    await as('authenticated',owner);
    const reheld=await reinstate(initial.releaseId);
    assert.ok(Date.parse(reheld.target.heldAt)>=Date.parse(initial.releasedAt));
    await assert.rejects(()=>reinstate(initial.releaseId),problem('PT409'));
    await as('service_role');
    assert.equal(await target(manual),null,'reinstatement invalidates the queued manual deletion');
    await finish(manual);
    await assert.rejects(()=>claim(initial.manual_target),problem('PT409'));

    await as('authenticated',owner);
    const next=await release(reheld.target);
    assert.notEqual(next.releaseId,initial.releaseId);
    await as();
    assert.equal(await value(`select expires_at-unreferenced_since=interval '96 hours' value from private.home_media_items where name=$1`,[key]),true);
    assert.deepEqual(await legacySnapshot(),original48);
    const history=await value(`select jsonb_agg(to_jsonb(h) order by held_at) value from private.home_media_recovery_history h where name=$1`,[key]);
    assert.equal(history.length,2);
    assert.equal(history[0].held_by,owner);
    assert.equal(history[0].ended_by,owner);
    assert.equal(history[0].reinstated_by,owner);
    assert.equal(history[0].reinstated_at,history[1].held_at);
    assert.equal(history[1].reinstated_at,null);
    await db.query("update private.home_media_items set expires_at=now()-interval '1 minute' where name=$1",[key]);
    await as('service_role');
    const scheduled=await rpc('home_media_claim');
    assert.equal(scheduled.items[0].id,next.manual_target.id);
    await as('authenticated',owner);
    const reheldAgain=await reinstate(next.releaseId);
    await as('service_role');
    assert.equal(await target(scheduled),null,'reinstatement also stops a queued scheduled deletion');
    await finish(scheduled);

    await as('authenticated',owner);
    const final=await release(reheldAgain.target);
    await as('service_role');
    const reserved=await claim(final.manual_target);
    assert.equal((await target(reserved)).name,key);
    await as('authenticated',owner);
    await assert.rejects(()=>reinstate(final.releaseId),problem('55P03'));
    assert.equal((await holds('released',key,0,true)).items[0].releaseId,final.releaseId);
  });

  await t.test('historical review counts and selections use exact persisted checks, and Trash rechecks dependencies',async()=>{
    const image=number=>'archive/review-fixture-'+String(number).padStart(2,'0')+'.webp';
    const ambiguous='archive/review-ambiguous.webp',held='archive/review-hold.webp';
    const recovery='archive/review-recovery.webp',video='archive/review-video.mp4';
    const rows=[...Array.from({length:33},(_,index)=>image(index)),ambiguous,held,recovery,video];
    await as();
    await db.query("insert into storage.objects(bucket_id,name,version,metadata,user_metadata) "+
      "select case when right(k,4)='.mp4' then 'listing-videos' else 'property-media' end,k,'original-version',"+
      "jsonb_build_object('size',225000,'eTag','review-etag','mimetype','image/webp'),"+
      "case when k=$2 then '{\"original_filename\":\"Living room #1.webp\"}'::jsonb else '{}'::jsonb end "+
      "from unnest($1::text[]) k",[rows,image(0)]);
    await db.query("insert into private.home_media_review_holds(bucket,name,reason,actor) values"+
      "('property-media',$1,'owner_hold',$3),('property-media',$2,'recovery_hold',$3)",[held,recovery,owner]);
    await db.query("insert into public.jobs_cms_entries(body) values (jsonb_build_object('example','review-ambiguous.webp'))");
    await db.query("update private.home_media_control set last_scan_at=now(),inventory_sample=jsonb_build_object('entries',"+
      "(select jsonb_agg(jsonb_build_object('bucket',bucket_id,'name',name,'reason','potential')) from storage.objects where name=any($1))) where singleton",[rows]);

    await as('authenticated',owner);
    const review=(action,input={})=>rpc('home_media_orphan_review',[action,input]);
    const first=await review('page');
    assert.deepEqual(first.counts,{all:35,unchecked:34,verified:0,attention:1});
    assert.equal(first.items.length,30);
    assert.equal(first.hasMore,true);
    assert.ok(first.scannedAt);
    assert.equal((await review('page',{offset:30})).items.length,5);
    assert.equal((await review('manifest',{filter:'attention'})).items.length,0);
    const exact=row=>({key:row.key,bucket:row.bucket,objectId:row.objectId,version:row.version,etag:row.etag,bytes:row.bytes});
    const indexed=await review('page',{query:'Living room #1'});
    assert.deepEqual(indexed.counts,{all:1,unchecked:1,verified:0,attention:0});
    const chosen=exact(indexed.items[0]);
    assert.equal(indexed.items[0].filename,'Living room #1.webp');
    const checked=await review('verify',chosen);
    assert.equal(checked.result,'evidence_required');
    assert.ok(checked.checkedAt);
    const alias=exact((await review('page',{query:ambiguous})).items[0]);
    assert.equal((await review('verify',alias)).result,'reference');
    const verified=await review('page',{filter:'verified'});
    assert.deepEqual(verified.counts,{all:35,unchecked:32,verified:1,attention:2});
    assert.equal(verified.items[0].checkedAt,checked.checkedAt);
    assert.deepEqual((await review('manifest',{filter:'attention'})).items,[]);
    assert.ok((await review('page',{filter:'attention'})).items.some(row=>row.key===ambiguous));

    await as('authenticated',other);
    await assert.rejects(()=>review('page'),problem('42501'));
    await assert.rejects(()=>review('verify',chosen),problem('42501'));
    await assert.rejects(()=>review('manifest'),problem('42501'));
    await as('authenticated',owner);
    await assert.rejects(()=>review('enroll',{...chosen,confirm:true}),problem('22023'));
    await as();
    await db.query("insert into public.jobs_cms_entries(body) values (jsonb_build_object('photo',$1::text))",[url(chosen.key)]);
    await as('authenticated',owner);
    await assert.rejects(()=>review('enroll',{...chosen,confirm:true,backupSha256:'a'.repeat(64),evidenceRef:'independent receipt'}),problem('PT409'));

    await as();
    await db.query("delete from public.jobs_cms_entries where body->>'photo'=$1",[url(chosen.key)]);
    await db.query("update storage.objects set version='new-version' where id=$1",[chosen.objectId]);
    await as('authenticated',owner);
    const replaced=await review('page',{query:'Living room #1'});
    assert.equal(replaced.items[0].status,'unchecked');
    await assert.rejects(()=>review('verify',chosen),problem('PT409'));
    const next=exact(replaced.items[0]);
    assert.equal((await review('hold',{...next,confirm:true})).held,true);
    assert.equal((await review('page',{query:chosen.key})).counts.all,0);
    const protectedInventory=await rpc('home_media_filtered_files',[0,chosen.key,false,'protected']);
    assert.equal(protectedInventory.items[0].reason,'owner_hold');
    assert.equal(protectedInventory.items[0].etag,next.etag);
    assert.equal((await review('release',{...next,confirm:true})).held,false);
    await review('verify',next);
    const enrolled=await review('enroll',{...next,confirm:true,backupSha256:'a'.repeat(64),evidenceRef:'independent receipt'});
    assert.ok(enrolled.id);
    assert.ok(Math.abs(Date.parse(enrolled.expiresAt)-Date.now()-48*60*60*1000)<60_000);
    assert.equal((await review('page',{query:chosen.key})).counts.all,0);
  });

  await t.test('Owner-only switches gate scheduled targets independently and preserve manual and recovery paths',async()=>{
    await as();
    await db.exec(`
      create schema cron;
      create table cron.job(jobname text primary key,schedule text,active boolean);
      insert into cron.job values ('gary-home-media-expiry','7 * * * *',true);
      select set_config('cron.timezone','GMT',false);
      update private.home_media_control set permanent_enabled=true,detached_cleanup_enabled=true,
        listing_inactivity_enabled=false,lease=null,lease_until=null where singleton;
    `);
    const keys=['archive/policy-fixture-trash.webp','archive/policy-fixture-unused.webp','archive/policy-fixture-held.webp'];
    const [detached,unused,held]=(await db.query(`
      with files as (
        insert into storage.objects(bucket_id,name,version,metadata)
        select 'property-media',k,'fixture-version','{"size":100}'::jsonb from unnest($1::text[]) k
        returning bucket_id,name,id,version
      )
      insert into private.home_media_items(bucket,name,object_id,object_version,source,state,bytes,expires_at)
        select bucket_id,name,id,version,case when name=$2 then 'unused_listing' else 'detached' end,
          case when name=$2 then 'retained' else 'trashed' end,100,now()-interval '1 hour' from files
        returning id,name,expires_at`,[keys,keys[1]])).rows.sort((a,b)=>keys.indexOf(a.name)-keys.indexOf(b.name));
    await db.query("insert into private.home_media_review_holds(bucket,name,reason,actor) values ('property-media',$1,'recovery_hold',$2)",[held.name,owner]);

    const update=(key,enabled,confirm=false)=>rpc('home_media_set_cleanup_policy',[key,enabled,confirm]);
    const overview=()=>rpc('home_media_dashboard',['overview',0]);
    const target=(job,item)=>rpc('home_media_target',[job.id,item.id,true]);
    const finish=job=>rpc('home_media_finish',[job.id]);
    const includes=(job,item)=>job.items.some(row=>row.id===item.id);
    await as('authenticated',editor);
    await assert.rejects(()=>update('detached',false),problem('42501'));
    await as('authenticated',owner);
    const policy=(await overview()).cleanupPolicies;
    assert.deepEqual(policy.detached,{enabled:true,retentionHours:48});
    assert.deepEqual(policy.referenced,{enabled:false,retentionHours:96});
    assert.equal(new Date(policy.nextRunAt).getUTCMinutes(),7);
    assert.ok(Date.parse(policy.nextRunAt)>Date.parse(policy.checkedAt));
    for(const [schedule,hours] of [['7 */6 * * *',6],['59 */12 * * *',12],['0 */1 * * *',1],['7 */5 * * *'],['7 1 * * *'],['7 * * * *',1]]){
      await as();await db.query("update cron.job set schedule=$1 where jobname='gary-home-media-expiry'",[schedule]);
      await as('authenticated',owner);
      const {nextRunAt,checkedAt,...shown}=(await overview()).cleanupPolicies;
      assert.equal(shown.schedule,schedule);
      if(!hours){assert.equal(nextRunAt,null,schedule);continue;}
      const next=new Date(nextRunAt),wait=next-Date.parse(checkedAt);
      assert.deepEqual([next.getUTCHours()%hours,next.getUTCMinutes()],[0,Number(schedule.split(' ')[0])],schedule);
      assert.ok(wait>0&&wait<=hours*3_600_000,schedule);
    }
    await assert.rejects(()=>update('referenced',true),problem('22023'));

    await as('service_role');
    const originalJob=await rpc('home_media_claim');
    assert.equal(includes(originalJob,detached),true);
    assert.equal(includes(originalJob,unused),false);
    assert.equal(includes(originalJob,held),false);
    await as('authenticated',owner);
    assert.equal((await update('detached',false)).detached.enabled,false);
    await as('service_role');
    assert.equal(await target(originalJob,detached),null,'a pause also applies to an existing scheduled claim');
    assert.equal(await target(originalJob,held),null);
    assert.equal(await finish(originalJob),0,'paused policies do not produce overdue alerts');

    await as('authenticated',owner);
    const referencedOnly=await update('referenced',true,true);
    assert.equal(referencedOnly.detached.enabled,false);
    assert.equal(referencedOnly.referenced.enabled,true);
    await as('service_role');
    const scheduled=await rpc('home_media_claim');
    assert.equal(includes(scheduled,detached),false);
    assert.equal(includes(scheduled,unused),true);
    assert.equal(includes(scheduled,held),false);
    await as('authenticated',owner);
    await update('referenced',false);
    await as('service_role');
    assert.equal(await target(scheduled,unused),null);
    await finish(scheduled);
    const chosen=await rpc('home_media_claim_unused',[owner,unused.id,unused.expires_at]);
    assert.equal(includes(chosen,unused),true,'Owner-selected unused-file removal remains available in preview');
    await finish(chosen);
    await as('authenticated',owner);
    assert.equal((await overview()).enabled,true,'the manual removal gate stays enabled');
    assert.ok((await rpc('home_media_recovery_holds',['recovery',held.name,0,false])).items.some(row=>row.name===held.name));
    assert.ok((await rpc('home_media_observation',[false])).status);
    await as('service_role');
    const manual=await rpc('home_media_claim',[owner]);
    assert.equal(includes(manual,detached),true);
    assert.equal(includes(manual,held),false);
    assert.equal((await target(manual,detached)).present,true);
    await finish(manual);
    await as();
    await db.exec("update cron.job set active=false where jobname='gary-home-media-expiry'");
    await as('authenticated',owner);
    assert.equal((await overview()).cleanupPolicies.nextRunAt,null);
    await assert.rejects(()=>update('detached',true,true),problem('PT409'));
  });
});
