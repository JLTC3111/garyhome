begin;

-- Existing guards continue to see only active holds. Keep completed periods
-- separately, including holds consumed by a confirmed Storage removal.
create table private.home_media_recovery_history (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  name text not null,
  object_id uuid,
  object_version text,
  held_at timestamptz not null,
  held_by uuid,
  ended_at timestamptz not null default clock_timestamp(),
  ended_by uuid,
  end_reason text not null check(end_reason in ('released','removed')),
  reinstated_at timestamptz,
  reinstated_by uuid,
  unique(bucket,name,held_at)
);
alter table private.home_media_recovery_history enable row level security;
revoke all on private.home_media_recovery_history from public,anon,authenticated,service_role;
create index home_media_released_recovery on private.home_media_recovery_history(bucket,name,object_id)
  where end_reason='released' and reinstated_at is null;

create function private.home_media_record_recovery_end() returns trigger
language plpgsql security definer set search_path='' as $$
declare target storage.objects; item private.home_media_items; actor uuid; reason text;
begin
  select * into target from private.home_media_identity(old.bucket,old.name);
  select * into item from private.home_media_items i where i.bucket=old.bucket and i.name=old.name;
  reason:=case when item.state='removed' and target.id is null then 'removed' else 'released' end;
  if reason='removed' then
    select r.actor into actor from private.home_media_runs r
      where r.early_item=item.id and r.early_expiry=item.expires_at and r.recovery_held_at=old.held_at
      order by r.started_at desc limit 1;
  else actor:=auth.uid(); end if;
  insert into private.home_media_recovery_history(bucket,name,object_id,object_version,held_at,held_by,ended_by,end_reason)
    values(old.bucket,old.name,target.id,target.version,old.held_at,old.actor,actor,reason);
  return old;
end;
$$;
create trigger home_media_record_recovery_end before delete on private.home_media_review_holds
  for each row when(old.reason='recovery_hold') execute function private.home_media_record_recovery_end();

create or replace function public.home_media_release_recovery(p_target jsonb,p_confirm boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare target storage.objects; hold_time timestamptz; release_id uuid; released_at timestamptz; checked record; observation private.home_media_items;
begin
  perform private.require_home_photo_owner();
  target:=private.home_media_check_recovery(p_target,p_confirm);
  hold_time:=(p_target->>'heldAt')::timestamptz;
  if exists(select 1 from private.home_media_items i where i.bucket=target.bucket_id and i.name=target.name
    and (i.state in ('deleting','removed') or i.deletion_started_at is not null))
    or exists(select 1 from private.home_media_control c join private.home_media_runs r on r.id=c.lease
      join private.home_media_items i on i.id=r.early_item
      where c.singleton and c.lease_until>now() and r.recovery_held_at=hold_time
        and i.bucket=target.bucket_id and i.name=target.name) then
    raise exception 'listing_cleanup.media_busy' using errcode='55P03'; end if;
  perform private.home_media_lock_listing_inactivity();
  delete from private.home_media_review_holds h where h.bucket=target.bucket_id and h.name=target.name
    and h.reason='recovery_hold' and h.held_at=hold_time;
  if not found then raise exception 'listing_cleanup.manifest_changed' using errcode='PT409'; end if;
  select h.id,h.ended_at into strict release_id,released_at from private.home_media_recovery_history h
    where h.bucket=target.bucket_id and h.name=target.name and h.held_at=hold_time;

  delete from private.home_media_items i where i.bucket=target.bucket_id and i.name=target.name
    and i.source='unused_listing' and i.state='retained';
  -- Reuse the same live classification for this exact identity. Existing File
  -- Trash rows keep their source and deadlines.
  select * into checked from private.home_media_classify_files(target.bucket_id,target.name,false,array[target.id],null,null);
  if checked.reason='awaiting_observation' then
    insert into private.home_media_items(bucket,name,source,source_id,object_id,object_version,bytes,state,unreferenced_since,expires_at)
    values(target.bucket_id,target.name,'unused_listing',checked.listing_id,target.id,target.version,checked.bytes,
      'retained',now(),now()+interval '96 hours')
    on conflict(bucket,name) do update set source='unused_listing',source_id=excluded.source_id,object_id=excluded.object_id,
      object_version=excluded.object_version,bytes=excluded.bytes,state='retained',hold_reason=null,upload_owner=null,
      upload_until=null,unreferenced_since=excluded.unreferenced_since,expires_at=excluded.expires_at,retry_after=null
    where home_media_items.source='upload' and home_media_items.state in ('uploading','retained')
      and home_media_items.deletion_started_at is null
    returning * into observation;
  end if;
  return jsonb_build_object('status','released','releaseId',release_id,'releasedAt',released_at,
    'reason',case when observation.id is not null then 'waiting' else checked.reason end,
    'saved_reference',checked.saved_reference,'eligible_at',observation.expires_at,
    'legacy_expiry',checked.legacy_expiry,'manual_target',case when observation.id is not null then private.home_media_unused_ticket(observation) end);
end;
$$;

create function public.home_media_reinstate_recovery(p_release uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare previous private.home_media_recovery_history; target storage.objects; hold private.home_media_review_holds;
begin
  perform private.require_home_photo_owner();
  perform private.lock_home_listing_media_snapshot();
  select * into previous from private.home_media_recovery_history h where h.id=p_release
    and h.end_reason='released' and h.reinstated_at is null for update;
  if not found then raise exception 'listing_cleanup.manifest_changed' using errcode='PT409'; end if;
  select o.* into target from private.home_media_identity(previous.bucket,previous.name) o
    where o.id=previous.object_id and o.version is not distinct from previous.object_version;
  if not found then raise exception 'listing_cleanup.manifest_changed' using errcode='PT409'; end if;
  if exists(select 1 from private.home_media_items i where i.bucket=target.bucket_id and i.name=target.name
    and (i.state in ('deleting','removed') or i.deletion_started_at is not null)) then
    raise exception 'listing_cleanup.media_busy' using errcode='55P03'; end if;
  insert into private.home_media_review_holds(bucket,name,actor,reason,held_at)
    values(target.bucket_id,target.name,auth.uid(),'recovery_hold',clock_timestamp())
    on conflict do nothing returning * into hold;
  if not found then raise exception 'listing_cleanup.manifest_changed' using errcode='PT409'; end if;
  update private.home_media_recovery_history set reinstated_at=hold.held_at,reinstated_by=hold.actor where id=previous.id;
  return jsonb_build_object('status','held','target',private.home_media_recovery_ticket(target,hold));
end;
$$;

-- Hold lists and selection manifests touch only held identities and open
-- releases. The ordinary retention catalogue is independent of these reads.
create function private.home_media_recovery_hold_files(p_query text)
returns table(bucket text,name text,id uuid,listing_code text,listing_title_en text,listing_title_vi text,
  hold_status text,recovery_target jsonb,released_target jsonb)
language sql stable set search_path='' as $$
  with tickets as (
    select o.bucket_id,o.name,o.id,'recovery' status,private.home_media_recovery_ticket(o,h) as active,null::jsonb released
    from private.home_media_review_holds h cross join lateral private.home_media_identity(h.bucket,h.name) o
    where h.reason='recovery_hold'
    union all
    select o.bucket_id,o.name,o.id,'released',null,
      jsonb_build_object('releaseId',r.id,'bucket',o.bucket_id,'name',o.name,'objectId',o.id,'version',o.version,
        'heldAt',r.held_at,'releasedAt',r.ended_at,'bytes',case when o.metadata->>'size' ~ '^[0-9]{1,15}$'
          then (o.metadata->>'size')::bigint end)
    from private.home_media_recovery_history r cross join lateral private.home_media_identity(r.bucket,r.name) o
    where r.end_reason='released' and r.reinstated_at is null
      and o.id=r.object_id and o.version is not distinct from r.object_version
      and not exists(select 1 from private.home_media_review_holds h where h.bucket=r.bucket and h.name=r.name)
  )
  select k.bucket_id,k.name,k.id,p.listing_code,p.title_en,p.title_vi,k.status,k.active,k.released from tickets k
    left join public.properties p on p.id=private.home_media_scope_id(k.bucket_id,k.name)
    where strpos(lower(concat_ws(' ',k.name,p.listing_code,p.title_en,p.title_vi)),lower(left(btrim(coalesce(p_query,'')),120)))>0;
$$;

create function public.home_media_recovery_holds(p_state text,p_query text default '',p_offset integer default 0,p_manifest boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.require_home_photo_owner();
  if p_state is null or p_state not in ('recovery','released') or p_manifest is null then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023'; end if;
  if p_manifest then
    return (select jsonb_build_object('items',coalesce(jsonb_agg(coalesce(r.recovery_target,r.released_target) order by r.bucket,r.name),'[]'))
      from private.home_media_recovery_hold_files(p_query) r where r.hold_status=p_state);
  end if;
  with matches as materialized (select * from private.home_media_recovery_hold_files(p_query)),
  page as materialized (
    select * from matches r where r.hold_status=p_state order by r.bucket,r.name
    limit 31 offset least(greatest(coalesce(p_offset,0),0),1000000)
  ), details as (
    select s.* from private.home_media_classify_files(null,null,false,array(select r.id from page r),null,null) s
  )
  select jsonb_build_object('available',true,'hasMore',(select count(*)>30 from page),
    'holdCounts',jsonb_build_object('recovery',(select count(*) from matches where hold_status='recovery'),
      'released',(select count(*) from matches where hold_status='released')),
    'items',coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('status',r.hold_status,
      'listing_title_en',r.listing_title_en,'listing_title_vi',r.listing_title_vi,
      'recovery_target',r.recovery_target,'released_target',r.released_target)
      order by r.bucket,r.name) from page r join details s on s.object_id=r.id),'[]')-30) into result;
  return result;
end;
$$;

revoke all on function private.home_media_record_recovery_end(),private.home_media_recovery_hold_files(text),
  public.home_media_reinstate_recovery(uuid),public.home_media_recovery_holds(text,text,integer,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.home_media_reinstate_recovery(uuid),public.home_media_recovery_holds(text,text,integer,boolean) to authenticated;

create function private.home_media_recovery_hold_counts(p_query text default '') returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('recovery',count(*) filter(where hold_status='recovery'),
    'released',count(*) filter(where hold_status='released'))
  from private.home_media_recovery_hold_files(p_query);
$$;
revoke all on function private.home_media_recovery_hold_counts(text) from public,anon,authenticated,service_role;

create or replace function private.home_media_file_page(p_offset integer,p_query text,p_preview boolean,p_filter text) returns jsonb
language sql stable set search_path='' as $$
  with catalogue as materialized (select * from private.home_media_file_catalogue()),
  matches as materialized (
    select * from catalogue r where (not p_preview or r.status<>'protected')
      and strpos(lower(concat_ws(' ',r.name,r.listing_code,r.listing_title_en,r.listing_title_vi)),
        lower(left(btrim(coalesce(p_query,'')),120)))>0
  ), lookahead as materialized (
    select r.*,r.manual_target is not null as priority,
      r.reason='eligible' and c.permanent_enabled and c.listing_inactivity_enabled as scheduled_eligible
    from matches r cross join private.home_media_control c
    where c.singleton and (p_filter='all' or p_filter=r.status)
    order by priority desc,r.bucket,r.name
    limit 31 offset least(greatest(coalesce(p_offset,0),0),1000000)
  )
  select jsonb_build_object(
    'items',coalesce((select jsonb_agg(to_jsonb(p)-'priority' order by p.priority desc,p.bucket,p.name) from lookahead p),'[]')-30,
    'hasMore',(select count(*)>30 from lookahead),'available',true,
    'counts',jsonb_build_object('all',(select count(*) from matches))||coalesce((
      select jsonb_object_agg(status,files) from (select status,count(*) files from matches group by status) totals
    ),'{}'),
    'retentionCounts',coalesce((
      select jsonb_object_agg(status,files) from (select status,count(*) files from catalogue where status<>'protected' group by status) totals
    ),'{}'),
    'holdCounts',private.home_media_recovery_hold_counts(p_query),
    'manualCount',(select count(*) from matches where manual_target is not null),
    'automatic',(select permanent_enabled and listing_inactivity_enabled from private.home_media_control where singleton));
$$;

create or replace function public.home_media_dashboard(p_action text,p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path='' as $$
declare report jsonb; rows jsonb; live_count bigint; live_bytes bigint; early_count bigint;
  observed_count bigint; recovery_count bigint; recorded_refs jsonb; verified_at timestamptz;
begin
  perform private.require_home_photo_owner();
  if p_action='readiness' then return jsonb_build_object('crossAppProtection',true); end if;
  if p_action='trash_manifest' then
    select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'bucket',i.bucket,'name',i.name,
      'expires_at',i.expires_at,'bytes',i.bytes) order by i.expires_at,i.id),'[]'::jsonb) into rows
      from private.home_media_items i where i.state='trashed' and private.home_media_early_block(i) is null;
    return jsonb_build_object('items',rows);
  end if;
  if p_action='trash_page' then
    report:=public.home_media_management(p_action,null,p_offset);
    select coalesce(jsonb_agg(e.value||jsonb_build_object('purge_block',private.home_media_early_block(i),
      'retry_after',i.retry_after,'bytes',i.bytes) order by e.ordinality),'[]'::jsonb) into rows
      from jsonb_array_elements(report->'items') with ordinality e
      join private.home_media_items i on i.id=(e.value->>'id')::uuid;
    return report||jsonb_build_object('items',rows);
  end if;
  if p_action is distinct from 'overview' then raise exception 'listing_cleanup.invalid_manifest' using errcode='22023'; end if;
  report:=public.home_media_management('overview',null,0);
  select count(*),coalesce(sum(case when o.metadata->>'size' ~ '^[0-9]{1,15}$' then (o.metadata->>'size')::bigint end),0)
    into live_count,live_bytes from storage.objects o where o.bucket_id in ('property-media','listing-videos');
  select count(*) into early_count from private.home_media_items i where i.state='trashed' and private.home_media_early_block(i) is null;
  -- These counts describe recorded observations. The file lists and worker
  -- keep their own live eligibility checks.
  select reference_lookup->'exact',last_successful_at into recorded_refs,verified_at
    from private.home_media_observation where singleton;
  select count(*) into observed_count from private.home_media_items i
    join storage.objects o on o.bucket_id=i.bucket and o.name=i.name
      and o.id=i.object_id and o.version is not distinct from i.object_version
    where i.source='unused_listing' and i.state='retained' and i.expires_at is not null
      and (i.upload_until is null or i.upload_until<=now())
      and not exists(select 1 from private.home_media_review_holds h where h.bucket=i.bucket and h.name=i.name)
      and not private.home_media_edit_referenced(i.bucket,i.name)
      and not exists(select 1 from private.home_media_pending_upload_keys() u where u.bucket=i.bucket and u.name=i.name);
  if recorded_refs is not null then
    select count(*) into recovery_count from private.home_media_review_holds h
      join storage.objects o on o.bucket_id=h.bucket and o.name=h.name
      where h.reason='recovery_hold' and not (recorded_refs ? (h.bucket||'/'||h.name));
  end if;
  return report||jsonb_build_object('crossAppProtection',true,
    'retentionCounts',jsonb_strip_nulls(jsonb_build_object('verified',observed_count,'recovery',recovery_count)),
    'holdCounts',private.home_media_recovery_hold_counts(),'retentionVerifiedAt',verified_at,'objects',live_count,'bytes',live_bytes,
    'inventoryCheckedAt',statement_timestamp(),'earlyEligible',early_count,
    'nextExpiry',(select min(i.expires_at) from private.home_media_items i
      where i.state='trashed' and i.expires_at>now() and i.attempts<4));
end;
$$;

create or replace function public.home_media_review(p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sample jsonb; page jsonb; target storage.objects; reason text;
  media_bucket text:=p_payload->>'bucket'; object_name text:=p_payload->>'key';
  skip integer:=0; needle text:=lower(left(btrim(coalesce(p_payload->>'query','')),120));
begin
  perform private.require_home_photo_owner();
  if p_action='page' then
    if coalesce(p_payload->>'offset','0') !~ '^[0-9]{1,6}$' then
      raise exception 'listing_cleanup.invalid_manifest' using errcode='22023'; end if;
    skip:=coalesce((p_payload->>'offset')::integer,0);
    select inventory_sample into sample from private.home_media_control where singleton;
    select coalesce(jsonb_agg(jsonb_build_object('bucket',c.bucket,'key',c.name,
      'bytes',case when o.metadata->>'size' ~ '^[0-9]{1,12}$' then (o.metadata->>'size')::bigint end,
      'objectId',o.id,'version',o.version,'etag',btrim(coalesce(o.metadata->>'eTag',o.metadata->>'etag'),'"'),
      'listingCode',coalesce(c.listing_code,c.listing_id::text),'listingStatus',c.status,'held',h.name is not null,
      'reason',case when o.id is null then 'identity' when h.name is not null then h.reason
        when private.home_media_scope_id(c.bucket,c.name) is not null then 'scope_retention' when i.id is not null then 'tracked'
        when c.reason not in ('potential','verified') then c.reason
        when c.bucket='listing-videos' then 'video_review' else 'potential' end) order by c.ordinality),'[]'::jsonb)
    into page from (
      select e.value->>'bucket' as bucket,e.value->>'name' as name,e.value->>'reason' as reason,e.ordinality,p.id as listing_id,p.listing_code,p.status
      from jsonb_array_elements(sample->'entries') with ordinality e
      left join public.properties p on p.id=private.home_media_scope_id(e.value->>'bucket',e.value->>'name')
      where e.value->>'reason' not in ('reference','scheduled')
        and (needle='' or position(needle in lower(e.value->>'name'))>0 or position(needle in lower(p.listing_code))>0)
        and not exists(select 1 from private.home_media_items q where q.bucket=e.value->>'bucket' and q.name=e.value->>'name'
          and q.state in ('trashed','deleting','removed'))
      order by e.ordinality limit 31 offset skip
    ) c left join storage.objects o on o.bucket_id=c.bucket and o.name=c.name
      left join private.home_media_items i on i.bucket=c.bucket and i.name=c.name
      left join private.home_media_review_holds h on h.bucket=c.bucket and h.name=c.name;
    return jsonb_build_object('items',page-30,'hasMore',jsonb_array_length(page)>30,'available',sample is not null,
      'holds',(select count(*) from private.home_media_review_holds));
  end if;

  if p_action is null or p_action not in ('verify','hold','release','enroll')
    or media_bucket is null or media_bucket not in ('property-media','listing-videos')
    or char_length(coalesce(object_name,'')) not between 1 and 1024 then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023'; end if;
  if p_action='enroll' then
    if media_bucket<>'property-media' then raise exception 'listing_cleanup.video_review' using errcode='PT409'; end if;
    return public.home_media_enroll_historical(p_payload,p_payload->'confirm'='true'::jsonb);
  end if;

  if p_action in ('hold','release') then perform private.lock_home_listing_media_snapshot(); end if;
  select * into target from private.home_media_identity(media_bucket,object_name);
  if not found or target.id::text is distinct from p_payload->>'objectId'
    or target.version is distinct from p_payload->>'version'
    or target.metadata->>'size' is distinct from p_payload->>'bytes'
    or btrim(coalesce(target.metadata->>'eTag',target.metadata->>'etag'),'"') is distinct from p_payload->>'etag' then
    raise exception 'listing_cleanup.manifest_changed' using errcode='PT409'; end if;

  if p_action in ('hold','release') then
    if p_payload->'confirm' is distinct from 'true'::jsonb then
      raise exception 'listing_cleanup.invalid_manifest' using errcode='22023'; end if;
    if exists(select 1 from private.home_media_items i where i.bucket=media_bucket and i.name=object_name
      and (i.state in ('removed','deleting') or i.deletion_started_at is not null)) then
      raise exception 'listing_cleanup.media_busy' using errcode='55P03'; end if;
    if p_action='hold' then
      insert into private.home_media_review_holds(bucket,name,actor) values(media_bucket,object_name,auth.uid()) on conflict do nothing;
    elsif exists(select 1 from private.home_media_review_holds h where h.bucket=media_bucket and h.name=object_name and h.reason='recovery_hold') then
      return public.home_media_release_recovery((
        select private.home_media_recovery_ticket(target,h) from private.home_media_review_holds h
          where h.bucket=media_bucket and h.name=object_name
      ),true)||jsonb_build_object('held',false);
    else
      delete from private.home_media_review_holds h where h.bucket=media_bucket and h.name=object_name;
    end if;
    return jsonb_build_object('held',p_action='hold');
  end if;

  reason:=case
    when private.home_media_scope_id(media_bucket,object_name) is not null then
      (select case when s.reason in ('owner_hold','recovery_hold','file_trash_test','reference','filename_match','identity')
        then s.reason else 'scope_retention' end from private.home_media_inactivity_inventory(media_bucket,object_name) s)
    when exists(select 1 from private.home_media_review_holds h where h.bucket=media_bucket and h.name=object_name) then 'owner_hold'
    when exists(select 1 from private.home_media_items i where i.bucket=media_bucket and i.name=object_name) then 'tracked'
    when private.home_media_provider_upload(media_bucket,object_name) then 'upload'
    when media_bucket='listing-videos' then 'video_review'
    when exists(select 1 from private.property_photo_renames r where object_name in(r.old_key,r.new_key)) then 'rename'
    when exists(select 1 from private.home_listing_deletion_media m where m.bucket=media_bucket and m.name=object_name) then 'tracked'
    when not exists(select 1 from private.home_listing_storage_links('/property-media/'||object_name) l where l.name=object_name) then 'identity'
    when private.home_media_referenced(media_bucket,object_name,true) then 'reference'
    else 'evidence_required' end;
  return jsonb_build_object('result',reason);
end;
$$;

notify pgrst,'reload schema';
commit;
