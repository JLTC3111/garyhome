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
    await db.query('update public.properties set images=$2,image_filenames=$3,image_metadata=$4 where id=$1',[listing,files,filenames,metadata]);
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
    const checkpoint={key:'10000000-0000-4000-8000-000000000003',listingId:listing,title:'Fixture',savedAt:1,
      baseGallery:{images:[files[0],files[4]]},gallery:{images:[]},pending:[],
      draft:{id:listing,title_en:'Unsaved title',title_vi:'',amenities:[],address:'Unsaved address'},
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
});
