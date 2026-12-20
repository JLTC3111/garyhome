begin;

-- Remember the last completed inventory independently of an unfinished scan.
alter table private.home_r2_inventory_scans add column last_completed_at timestamptz,
  add column last_completed_started_at timestamptz, add column failed_at timestamptz, add column failure_code text;
update private.home_r2_inventory_scans set last_completed_at=completed_at,last_completed_started_at=case when completed_at is not null then started_at end;
alter table private.home_r2_listing_object_deletions add column draft_removed_at timestamptz;
alter table private.home_r2_recovery add column residual_observed_at timestamptz;
create index home_r2_recovery_trash_locator on private.home_r2_recovery(deletion_bucket,trash_key);

-- A service-configured environment is the authority for the three exact bucket
-- names. Generic listing-owned removals must check the private bucket even if
-- that copy was never registered or observed by an inventory scan.
create table private.home_r2_storage_environments (
  bucket text primary key check(bucket in ('garyhome-r2-staging','garyhome-r2-production')),
  public_origin text not null check(public_origin ~ '^https://[a-z0-9.-]+$'),
  draft_bucket text not null,
  deletion_bucket text not null,
  check(draft_bucket=bucket||'-drafts' and deletion_bucket=bucket||'-deletion')
);
alter table private.home_r2_storage_environments enable row level security;
revoke all on private.home_r2_storage_environments from public,anon,authenticated,service_role;
create function public.home_r2_storage_scope(p_bucket text,p_origin text,p_draft text,p_deletion text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_bucket not in ('garyhome-r2-staging','garyhome-r2-production') or p_draft<>p_bucket||'-drafts' or p_deletion<>p_bucket||'-deletion'
    or p_origin !~ '^https://[a-z0-9.-]+$' then raise exception 'r2_media.invalid_bucket' using errcode='22023'; end if;
  insert into private.home_r2_storage_environments(bucket,public_origin,draft_bucket,deletion_bucket)
    values(p_bucket,p_origin,p_draft,p_deletion) on conflict(bucket) do update set public_origin=excluded.public_origin;
  return true;
end;
$$;

-- An authenticated inventory can discover an object recreated after its
-- immutable deletion receipt. Reopen the exact prior deletion, never turn it
-- into an abandoned-file recovery job. Restored trash duplicates are instead
-- returned to the existing verified redundant-copy cleanup.
create function private.home_r2_reopen_observed_retired(p_bucket text,p_source text,p_items jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_source in (p_bucket,p_bucket||'-drafts') then
    update private.home_r2_listing_photos p set deleted_at=null,retirement_kind='explicit',
      draft_bucket=case when p_source=p_bucket||'-drafts' then p_source else p.draft_bucket end,
      draft_removed_at=case when p_source=p_bucket||'-drafts' then null else p.draft_removed_at end
      where p.bucket=p_bucket and p.retired_at is not null and (p.deleted_at is not null or p.retirement_kind='explicit' and p_source=p_bucket||'-drafts' and p.draft_removed_at is not null)
        and exists(select 1 from jsonb_array_elements(p_items) v where v->>'key'=p.object_key);
    insert into private.home_r2_listing_object_deletions(bucket,public_origin,object_key,listing_id)
      select r.bucket,r.public_origin,r.object_key,r.listing_id from private.home_r2_recovery r
      where r.bucket=p_bucket and r.state='purged' and not r.registered
        and exists(select 1 from jsonb_array_elements(p_items) v where v->>'key'=r.object_key)
      on conflict(bucket,object_key) do update set deleted_at=null;
    update private.home_r2_listing_object_deletions d set deleted_at=null,
      draft_removed_at=case when p_source=p_bucket||'-drafts' then null else d.draft_removed_at end
      where d.bucket=p_bucket and (d.deleted_at is not null or p_source=p_bucket||'-drafts' and d.draft_removed_at is not null)
        and exists(select 1 from jsonb_array_elements(p_items) v where v->>'key'=d.object_key);
  elsif p_source=p_bucket||'-deletion' then
    update private.home_r2_recovery r set residual_observed_at=now()
      where r.bucket=p_bucket and r.deletion_bucket=p_source and r.state='purged'
        and exists(select 1 from jsonb_array_elements(p_items) v where v->>'key'=r.trash_key);
    update private.home_r2_listing_photos p set deleted_at=null,retirement_kind='explicit'
      where p.bucket=p_bucket and p.deleted_at is not null and exists(select 1 from private.home_r2_recovery r
        where r.bucket=p.bucket and r.object_key=p.object_key and r.state='purged' and r.residual_observed_at is not null);
    insert into private.home_r2_listing_object_deletions(bucket,public_origin,object_key,listing_id)
      select r.bucket,r.public_origin,r.object_key,r.listing_id from private.home_r2_recovery r
      where r.bucket=p_bucket and r.state='purged' and r.residual_observed_at is not null and not r.registered
      on conflict(bucket,object_key) do update set deleted_at=null;
    update private.home_r2_recovery r set finished_at=null
      where r.bucket=p_bucket and r.deletion_bucket=p_source and r.state='restored' and r.finished_at is not null
        and exists(select 1 from jsonb_array_elements(p_items) v where v->>'key'=r.trash_key);
  end if;
end;
$$;
revoke all on function private.home_r2_reopen_observed_retired(text,text,jsonb) from public,anon,authenticated,service_role;

create or replace function public.home_r2_inventory_page(p_bucket text,p_source text,p_cycle uuid,p_cursor text,p_next text,p_items jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare scan private.home_r2_inventory_scans;
begin
  if p_bucket not in ('garyhome-r2-staging','garyhome-r2-production') or p_source not in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion')
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>100 or length(p_next)>8192 then
    raise exception 'r2_media.invalid_page' using errcode='22023';
  end if;
  select * into scan from private.home_r2_inventory_scans where bucket=p_source for update;
  if scan.cycle is distinct from p_cycle or scan.cursor is distinct from p_cursor or scan.completed_at is not null then return false; end if;
  with docs as materialized (select d::text as body from private.home_media_reference_documents() d),
    page as (select v->>'key' as key,(v->>'sizeBytes')::bigint as bytes,v->>'etag' as etag,(v->>'modifiedAt')::timestamptz as modified
      from jsonb_array_elements(p_items) v), observations as (
      select o.*,case when p_source<>p_bucket||'-deletion'
        and not exists(select 1 from docs d where strpos(d.body,o.key)>0)
        and not exists(select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.object_key=o.key)
        and not exists(select 1 from private.home_media_edit_checkpoints c where c.checkpoint is not null and strpos(c.checkpoint::text,o.key)>0
          and (c.checkpoint->>'savedAt')::bigint>extract(epoch from now()-interval '7 days')*1000)
        then now() end as unreferenced
      from page o where length(o.key) between 1 and 1024 and length(o.etag) between 1 and 128
    )
  insert into private.home_r2_inventory(bucket,object_key,bytes,etag,modified_at,cycle,unreferenced_since)
    select p_source,key,bytes,etag,modified,p_cycle,unreferenced from observations
  on conflict(bucket,object_key) do update set bytes=excluded.bytes,etag=excluded.etag,modified_at=excluded.modified_at,
    last_seen_at=now(),cycle=p_cycle,missing_at=null,
    observations=case when home_r2_inventory.etag<>excluded.etag or home_r2_inventory.missing_at is not null then 1
      when home_r2_inventory.cycle<>p_cycle then home_r2_inventory.observations+1 else home_r2_inventory.observations end,
    unreferenced_since=case when excluded.unreferenced_since is null then null
      when home_r2_inventory.etag=excluded.etag and home_r2_inventory.missing_at is null then coalesce(home_r2_inventory.unreferenced_since,now()) else now() end;
  if p_next is null then
    update private.home_r2_inventory set missing_at=coalesce(missing_at,now()) where bucket=p_source and cycle<>p_cycle;
  end if;
  update private.home_r2_inventory_scans set cursor=p_next,completed_at=case when p_next is null then now() end,
    last_completed_at=case when p_next is null then now() else last_completed_at end,
    last_completed_started_at=case when p_next is null then started_at else last_completed_started_at end,failed_at=null,failure_code=null where bucket=p_source;
  perform private.home_r2_reopen_observed_retired(p_bucket,p_source,p_items);
  return true;
end;
$$;

create or replace function public.home_r2_schedule_abandoned(p_bucket text,p_origin text,p_draft text,p_deletion text) returns integer
language plpgsql security definer set search_path='' as $$
declare item record; queued integer:=0; listing uuid;
begin
  if p_bucket not in ('garyhome-r2-staging','garyhome-r2-production') or p_draft<>p_bucket||'-drafts' or p_deletion<>p_bucket||'-deletion' then
    raise exception 'r2_media.invalid_bucket' using errcode='22023';
  end if;
  for item in select p.* from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.retired_at is null
    and coalesce(p.last_activity_at,p.ready_at,p.created_at)<now()-interval '7 days'
    and coalesce(p.write_until,'-infinity'::timestamptz)<=now() and coalesce(p.publish_until,'-infinity'::timestamptz)<=now()
    and not private.home_r2_media_in_use(p.object_key) order by p.created_at limit 30 loop
    if not pg_try_advisory_xact_lock(hashtextextended('home.r2:'||item.listing_id::text,0)) or private.home_r2_media_in_use(item.object_key) then continue; end if;
    if exists(select 1 from private.home_listing_deletions d where d.property_id=item.listing_id) then continue; end if;
    update private.home_r2_listing_photos set retired_at=now(),retirement_kind='abandoned' where bucket=p_bucket and object_key=item.object_key
      and retired_at is null and coalesce(write_until,'-infinity'::timestamptz)<=now() and coalesce(publish_until,'-infinity'::timestamptz)<=now();
    if not found then continue; end if;
    insert into private.home_r2_recovery(bucket,public_origin,listing_id,object_key,source_bucket,deletion_bucket,registered,expected_bytes,expected_sha256,mime_type,original_filename)
      values(p_bucket,p_origin,item.listing_id,item.object_key,case when item.draft_bucket is not null and item.draft_removed_at is null then item.draft_bucket else p_bucket end,
        p_deletion,true,item.bytes,item.sha256,item.mime_type,item.original_filename);
    queued:=queued+1;
  end loop;
  for item in select i.* from private.home_r2_inventory i where i.bucket in (p_bucket,p_draft) and i.missing_at is null
    and i.observations>=2 and i.modified_at<now()-interval '7 days' and i.unreferenced_since<now()-interval '7 days'
    and i.object_key ~ '^properties/listings/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9._~/-]+$'
    and i.object_key !~ '(^|/)(\.|\.\.|)(/|$)' and char_length(i.object_key)<=950
    and not exists(select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.object_key=i.object_key)
    and not exists(select 1 from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=i.object_key and (r.state<>'restored' or r.finished_at is null or r.finished_at>now()-interval '7 days'))
    and not exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=p_bucket and d.object_key=i.object_key)
    and not exists(select 1 from private.home_r2_inventory j where j.bucket in (p_bucket,p_draft) and j.bucket<>i.bucket and j.object_key=i.object_key and j.missing_at is null)
    and not private.home_r2_media_in_use(i.object_key) order by i.unreferenced_since limit 30 loop
    listing:=split_part(item.object_key,'/',3)::uuid;
    if not pg_try_advisory_xact_lock(hashtextextended('home.r2:'||listing::text,0)) or private.home_r2_media_in_use(item.object_key) then continue; end if;
    if exists(select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.object_key=item.object_key)
      or exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=p_bucket and d.object_key=item.object_key) then continue; end if;
    insert into private.home_r2_recovery(bucket,public_origin,listing_id,object_key,source_bucket,deletion_bucket,registered,expected_bytes,expected_etag)
      values(p_bucket,p_origin,listing,item.object_key,item.bucket,p_deletion,false,item.bytes,item.etag) on conflict do nothing;
    if found then queued:=queued+1; end if;
  end loop;
  return queued;
end;
$$;

create or replace function private.home_r2_deletion_extras(p_bucket text,p_key text) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('bucket',x.bucket,'key',x.key)),'[]'::jsonb) from (
    select p.draft_bucket as bucket,p.object_key as key from private.home_r2_listing_photos p where p.bucket=p_bucket and p.object_key=p_key
      and p.draft_bucket is not null and p.draft_removed_at is null
    union
    select r.deletion_bucket,r.trash_key from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=p_key and (r.state<>'purged' and r.finished_at is null or r.residual_observed_at is not null)
    union
    select r.source_bucket,r.object_key from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=p_key and r.source_bucket<>p_bucket
      and (r.state<>'purged' and r.finished_at is null or r.state='restored' and r.permanent_requested)
    union
    select i.bucket,i.object_key from private.home_r2_inventory i where i.bucket=p_bucket||'-drafts' and i.object_key=p_key and i.missing_at is null
      and exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=p_bucket and d.object_key=p_key)
    union
    select e.draft_bucket,d.object_key from private.home_r2_listing_object_deletions d
      join private.home_r2_storage_environments e on e.bucket=d.bucket
      where d.bucket=p_bucket and d.object_key=p_key and d.draft_removed_at is null and d.deleted_at is null
  ) x;
$$;

create or replace function public.home_r2_cleanup_extras_confirm(p_bucket text,p_origin text,p_key text,p_extras jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare expected jsonb;
begin
  if not exists(select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key and p.retired_at is not null and p.retirement_kind='explicit')
    and not exists(select 1 from private.home_r2_listing_object_deletions p where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key) then return false; end if;
  expected:=private.home_r2_deletion_extras(p_bucket,p_key);
  if not (expected @> p_extras and p_extras @> expected) then return false; end if;
  update private.home_r2_listing_photos set draft_removed_at=coalesce(draft_removed_at,now()) where bucket=p_bucket and object_key=p_key and draft_bucket is not null;
  update private.home_r2_listing_object_deletions set draft_removed_at=coalesce(draft_removed_at,now()) where bucket=p_bucket and object_key=p_key and deleted_at is null;
  update private.home_r2_recovery set state='purged',finished_at=now(),lease=null,lease_until=null,residual_observed_at=null
    where bucket=p_bucket and object_key=p_key and (state<>'purged' or residual_observed_at is not null);
  update private.home_r2_inventory i set missing_at=coalesce(i.missing_at,now()) where exists(select 1 from jsonb_array_elements(expected) e where e->>'bucket'=i.bucket and e->>'key'=i.object_key);
  return true;
end;
$$;

create or replace function public.home_r2_recovery_restore(p_actor uuid,p_bucket text,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item private.home_r2_recovery;
begin
  if private.home_staff_role_for(p_actor) is distinct from 'owner' then raise exception 'r2_media.forbidden' using errcode='42501'; end if;
  select * into item from private.home_r2_recovery where id=p_id and bucket=p_bucket;
  if not found then raise exception 'r2_media.restore_unavailable' using errcode='PT409'; end if;
  perform pg_advisory_xact_lock(hashtextextended('home.r2:'||item.listing_id::text,0));
  select * into item from private.home_r2_recovery where id=p_id and bucket=p_bucket for update;
  if not found or item.permanent_requested or exists(select 1 from private.home_listing_deletions d where d.property_id=item.listing_id)
    or coalesce(item.lease_until,'-infinity'::timestamptz)>now()
    or (item.trash_etag is null and item.expected_sha256 is null and item.expected_etag is null)
    or not (item.state='trashed' and item.expires_at>now() or item.state='review' or item.state='restoring') then
    raise exception 'r2_media.restore_unavailable' using errcode='PT409';
  end if;
  update private.home_r2_recovery set state='restoring',restore_actor=p_actor,lease=null,lease_until=null where id=p_id returning * into item;
  -- Recovery belongs to the current verified Owner, so the existing checkpoint
  -- recovery RPC can verify and reopen a restored registered upload.
  update private.home_r2_listing_photos set upload_owner=p_actor where bucket=p_bucket and object_key=item.object_key and retirement_kind='abandoned';
  return to_jsonb(item);
end;
$$;
-- Preserve the last completed scan and safely restart a rejected opaque cursor.
create function public.home_r2_inventory_failure(p_bucket text,p_source text,p_cycle uuid,p_cursor text,p_reason text,p_reset boolean) returns void
language sql security definer set search_path='' as $$
  update private.home_r2_inventory_scans set failed_at=now(),failure_code=left(p_reason,80),
    cycle=case when p_reset then gen_random_uuid() else cycle end,
    cursor=case when p_reset then null else cursor end,
    started_at=case when p_reset then now() else started_at end
  where p_source in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion') and bucket=p_source
    and cycle=p_cycle and cursor is not distinct from p_cursor and completed_at is null;
$$;

-- Explicit purge is an Owner-only acceleration of a fully verified trash job.
-- A reference or live lease still blocks removal, even after the confirmation.
create function public.home_r2_recovery_purge(p_actor uuid,p_bucket text,p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare item private.home_r2_recovery;
begin
  if private.home_staff_role_for(p_actor) is distinct from 'owner' then raise exception 'r2_media.forbidden' using errcode='42501'; end if;
  select * into item from private.home_r2_recovery r where r.id=p_id and r.bucket=p_bucket for update;
  if not found or item.state<>'trashed' or item.trash_etag is null or item.permanent_requested
    or coalesce(item.lease_until,'-infinity'::timestamptz)>now() or private.home_r2_media_in_use(item.object_key) then
    raise exception 'r2_media.purge_unavailable' using errcode='PT409';
  end if;
  update private.home_r2_recovery set expires_at=now() where id=p_id;
  return true;
end;
$$;

-- Return only bucket/object pairs observed by the authenticated inventory or
-- catalogued as verified recovery copies. Owners are never given a signer for
-- an arbitrary supplied locator outside the configured environment.
create function public.home_r2_object_locator(p_actor uuid,p_bucket text,p_source text,p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if private.home_staff_role_for(p_actor) is distinct from 'owner' then raise exception 'r2_media.forbidden' using errcode='42501'; end if;
  if p_source not in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion') or length(p_key)>1024 then return null; end if;
  if exists(select 1 from private.home_r2_inventory i where i.bucket=p_source and i.object_key=p_key and i.missing_at is null)
    or exists(select 1 from private.home_r2_recovery r where r.bucket=p_bucket and r.deletion_bucket=p_source and r.trash_key=p_key
      and r.trash_etag is not null and r.state in ('copied','trashed','review','restoring')) then
    return jsonb_build_object('bucket',p_source,'key',p_key);
  end if;
  return null;
end;
$$;

-- A bounded Owner catalogue, with physical inventory and recovery history
-- views. Search and pagination are database-side and use exact environment
-- buckets. Registered objects missing from a completed scan remain visible.
create function public.home_r2_media_page(p_actor uuid,p_bucket text,p_origin text,p_view text,p_filter text,p_query text,p_offset integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if private.home_staff_role_for(p_actor) is distinct from 'owner' then raise exception 'r2_media.forbidden' using errcode='42501'; end if;
  if p_bucket not in ('garyhome-r2-staging','garyhome-r2-production') or p_view not in ('inventory','recovery','missing','review','history')
    or p_filter not in ('all','published','drafts','deletion') or length(coalesce(p_query,''))>200 or p_offset<0 then
    raise exception 'r2_media.invalid_page' using errcode='22023';
  end if;
  with physical as (
    select i.bucket,i.object_key as key,i.bytes,i.etag,i.modified_at,i.last_seen_at,i.missing_at,i.unreferenced_since,
      coalesce(p.listing_id,r.listing_id,case when i.object_key ~ '^properties/listings/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' then split_part(i.object_key,'/',3)::uuid end) as listing_id,
      p.original_filename,r.id as recovery_id,r.state as recovery_state,r.expires_at,r.permanent_requested,
      case when p.deleted_at is not null or d.deleted_at is not null or r.state='purged' then 'retired'
        when r.state='review' then 'review'
        when r.state='trashed' then 'trash'
        when r.state in ('queued','copied','restoring') then r.state
        when i.missing_at is not null then 'missing'
        when p.retired_at is not null or d.retired_at is not null then 'deleting'
        when p.state='reserved' then 'uploading'
        when p.object_key is not null then case when i.bucket=p_bucket||'-drafts' and p.published_attached_at is null then 'draft' else 'registered' end
        when i.bucket=p_bucket||'-deletion' then 'review'
        when i.unreferenced_since is not null and (i.object_key !~ '^properties/listings/[0-9a-f-]{36}/[A-Za-z0-9._~/-]+$'
          or i.object_key ~ '(^|/)(\.|\.\.|)(/|$)' or char_length(i.object_key)>950
          or exists(select 1 from private.home_r2_inventory j where j.bucket in (p_bucket,p_bucket||'-drafts') and j.bucket<>i.bucket and j.object_key=i.object_key and j.missing_at is null)) then 'review'
        when i.unreferenced_since is not null then 'unreferenced' else 'observed' end as status
    from private.home_r2_inventory i
    left join private.home_r2_listing_photos p on p.bucket=p_bucket and p.object_key=i.object_key and i.bucket in (p_bucket,p_bucket||'-drafts')
    left join private.home_r2_listing_object_deletions d on d.bucket=p_bucket and d.object_key=i.object_key and i.bucket in (p_bucket,p_bucket||'-drafts')
    left join lateral (select r.* from private.home_r2_recovery r where r.bucket=p_bucket and
      ((i.bucket=r.deletion_bucket and i.object_key=r.trash_key) or (i.bucket=r.source_bucket and i.object_key=r.object_key and r.state not in ('restored','purged')))
      order by r.created_at desc limit 1) r on true
    where i.bucket in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion')
  ), missing as (
    select p.object_key as key,p.listing_id,p.original_filename,p.bytes,
      case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end as bucket
    from private.home_r2_listing_photos p where p.bucket=p_bucket and p.state='ready' and p.retired_at is null
      and exists(select 1 from private.home_r2_inventory_scans s where s.bucket=case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end
        and s.last_completed_at is not null and p.ready_at<=s.last_completed_started_at and not exists(select 1 from private.home_r2_inventory i where i.bucket=s.bucket and i.object_key=p.object_key and i.missing_at is null))
  ), rows as (
    select p.bucket,p.key,p.bytes,p.listing_id,p.original_filename,p.status,p.modified_at as timestamp,p.expires_at,
      p.recovery_id,p.recovery_state,p.permanent_requested,false as can_restore,false as can_purge,p.missing_at is null as can_preview
      from physical p where (p_view='inventory' and p.missing_at is null) or p_view='review' and p.status='review'
    union all
    select m.bucket,m.key,m.bytes,m.listing_id,m.original_filename,'missing',null::timestamptz,null::timestamptz,null::uuid,null::text,false,false,false,false
      from missing m where p_view='missing'
    union all
    select case when r.state='trashed' or r.trash_etag is not null then r.deletion_bucket else r.source_bucket end,
      r.object_key,coalesce(r.trash_bytes,r.expected_bytes),r.listing_id,r.original_filename,r.state,coalesce(r.finished_at,r.created_at),r.expires_at,
      r.id,r.state,r.permanent_requested,
      not r.permanent_requested and coalesce(r.lease_until,'-infinity'::timestamptz)<=now() and ((r.state='trashed' and r.expires_at>now()) or (r.state='review' and (r.trash_etag is not null or r.expected_sha256 is not null or r.expected_etag is not null))),
      r.state='trashed' and not r.permanent_requested and coalesce(r.lease_until,'-infinity'::timestamptz)<=now(),false
      from private.home_r2_recovery r where r.bucket=p_bucket and r.public_origin=p_origin
      and ((p_view='recovery' and (r.state not in ('purged','restored') or r.state='restored' and r.finished_at is null))
        or p_view='history' and r.state in ('purged','restored') and r.finished_at is not null or p_view='review' and r.state='review')
    union all
    select p.bucket,p.object_key,p.bytes::bigint,p.listing_id,p.original_filename,'permanently_deleted',p.deleted_at,null::timestamptz,
      null::uuid,null::text,true,false,false,false from private.home_r2_listing_photos p where p_view='history' and p.bucket=p_bucket and p.retirement_kind='explicit' and p.deleted_at is not null
    union all
    select d.bucket,d.object_key,null::bigint,d.listing_id,null::text,'permanently_deleted',d.deleted_at,null::timestamptz,null::uuid,null::text,true,false,false,false
      from private.home_r2_listing_object_deletions d where p_view='history' and d.bucket=p_bucket and d.deleted_at is not null
  ), filtered as materialized (
    select r.*,l.listing_code,l.title_en,l.title_vi from rows r left join public.properties l on l.id=r.listing_id
    where (p_filter='all' or p_filter='published' and r.bucket=p_bucket or p_filter='drafts' and r.bucket=p_bucket||'-drafts' or p_filter='deletion' and r.bucket=p_bucket||'-deletion')
      and (coalesce(p_query,'')='' or strpos(lower(concat_ws(' ',r.key,r.original_filename,r.bucket,l.listing_code,l.title_en,l.title_vi)),lower(p_query))>0)
  ), page as (select * from filtered order by timestamp desc nulls last,bucket,key,recovery_id nulls last limit 30 offset p_offset)
  select jsonb_build_object('total',(select count(*) from filtered),'items',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb)) into result;
  return result;
end;
$$;

create or replace function public.home_r2_media_overview(p_actor uuid,p_bucket text,p_origin text,p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if private.home_staff_role_for(p_actor) is distinct from 'owner' then raise exception 'r2_media.forbidden' using errcode='42501'; end if;
  return jsonb_build_object('buckets',coalesce((select jsonb_agg(to_jsonb(s)) from (
      select i.bucket,count(*) filter(where missing_at is null) as objects,coalesce(sum(bytes) filter(where missing_at is null),0) as bytes,
        count(*) filter(where missing_at is not null) as missing,count(*) filter(where missing_at is null and unreferenced_since is not null) as unreferenced
      from private.home_r2_inventory i where i.bucket in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion') group by i.bucket) s),'[]'::jsonb),
    'scans',coalesce((select jsonb_agg(jsonb_build_object('bucket',bucket,'completedAt',completed_at)) from private.home_r2_inventory_scans
      where bucket in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion')),'[]'::jsonb),
    'recovery',coalesce((select jsonb_agg(to_jsonb(r)-'expected_sha256'-'lease') from (
      select * from private.home_r2_recovery where bucket=p_bucket and public_origin=p_origin and (state not in ('purged','restored') or state='restored' and finished_at is null)
      order by created_at desc limit 30 offset greatest(0,p_offset)) r),'[]'::jsonb),
    'recoveryCount',(select count(*) from private.home_r2_recovery where bucket=p_bucket and (state not in ('purged','restored') or state='restored' and finished_at is null)),
    'missingRegistered',(select count(*) from private.home_r2_listing_photos p where p.bucket=p_bucket and p.state='ready' and p.retired_at is null
      and exists(select 1 from private.home_r2_inventory_scans s where s.bucket=case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end
        and s.last_completed_at is not null and p.ready_at<=s.last_completed_started_at and not exists(select 1 from private.home_r2_inventory i where i.bucket=s.bucket and i.object_key=p.object_key and i.missing_at is null))),
    'missingItems',coalesce((select jsonb_agg(jsonb_build_object('bucket',i.expected_bucket,'key',i.object_key,'listingId',i.listing_id)) from (
      select p.object_key,p.listing_id,case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end as expected_bucket
      from private.home_r2_listing_photos p where p.bucket=p_bucket and p.state='ready' and p.retired_at is null
        and exists(select 1 from private.home_r2_inventory_scans s where s.bucket=case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end
          and s.last_completed_at is not null and p.ready_at<=s.last_completed_started_at and not exists(select 1 from private.home_r2_inventory i where i.bucket=s.bucket and i.object_key=p.object_key and i.missing_at is null))
      order by p.object_key limit 30) i),'[]'::jsonb),
    'review',coalesce((select jsonb_agg(jsonb_build_object('bucket',i.bucket,'key',i.object_key,'bytes',i.bytes)) from (
      select i.* from private.home_r2_inventory i where i.bucket in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion') and i.missing_at is null
        and ((i.bucket=p_bucket||'-deletion' and not exists(select 1 from private.home_r2_recovery r where r.deletion_bucket=i.bucket and r.trash_key=i.object_key and r.state not in ('purged','restored')))
          or (i.unreferenced_since is not null and (i.object_key !~ '^properties/listings/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9._~/-]+$'
            or i.object_key ~ '(^|/)(\.|\.\.|)(/|$)' or char_length(i.object_key)>950
            or exists(select 1 from private.home_r2_inventory j where j.bucket in (p_bucket,p_bucket||'-drafts') and j.bucket<>i.bucket and j.object_key=i.object_key and j.missing_at is null))))
      order by i.first_seen_at limit 30) i),'[]'::jsonb));
end;
$$;

-- Scheduler information is sourced from the existing Home cron configuration;
-- R2 does not claim that the Supabase retention switches govern its own queue.
create function public.home_r2_media_schedule(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare policies jsonb;
begin
  if private.home_staff_role_for(p_actor) is distinct from 'owner' then raise exception 'r2_media.forbidden' using errcode='42501'; end if;
  if to_regprocedure('private.home_media_cleanup_policies()') is null then return null; end if;
  execute 'select private.home_media_cleanup_policies()' into policies;
  return jsonb_build_object('schedule',policies->'schedule','scheduleActive',policies->'scheduleActive','timeZone',policies->'timeZone','nextRunAt',policies->'nextRunAt');
end;
$$;
create function public.home_r2_inventory_status(p_actor uuid,p_bucket text) returns jsonb
language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('bucket',s.bucket,'completedAt',s.last_completed_at,'scanning',s.completed_at is null,
    'failedAt',s.failed_at,'failureCode',s.failure_code)),'[]'::jsonb)
  from private.home_r2_inventory_scans s where private.home_staff_role_for(p_actor)='owner'
    and s.bucket in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion');
$$;
revoke all on function public.home_r2_inventory_status(uuid,text) from public,anon,authenticated;
grant execute on function public.home_r2_inventory_status(uuid,text) to service_role;

revoke all on function public.home_r2_storage_scope(text,text,text,text),public.home_r2_inventory_failure(text,text,uuid,text,text,boolean),
  public.home_r2_recovery_purge(uuid,text,uuid),public.home_r2_object_locator(uuid,text,text,text),public.home_r2_media_page(uuid,text,text,text,text,text,integer),public.home_r2_media_schedule(uuid)
  from public,anon,authenticated;
grant execute on function public.home_r2_storage_scope(text,text,text,text),public.home_r2_inventory_failure(text,text,uuid,text,text,boolean),
  public.home_r2_recovery_purge(uuid,text,uuid),public.home_r2_object_locator(uuid,text,text,text),public.home_r2_media_page(uuid,text,text,text,text,text,integer),public.home_r2_media_schedule(uuid)
  to service_role;
notify pgrst,'reload schema';
commit;
