begin;

-- The existing bucket/key and canonical URL remain stable identifiers. New
-- reservations may start in a private draft bucket and acquire a public copy
-- only while preparing a publication. Existing R2 and Supabase rows survive.
alter table private.home_r2_listing_photos
  add column draft_bucket text,
  add column draft_removed_at timestamptz,
  add column public_verified_at timestamptz,
  add column public_candidate_at timestamptz,
  add column published_attached_at timestamptz,
  add column publish_token uuid,
  add column publish_until timestamptz,
  add column last_activity_at timestamptz,
  add column retirement_kind text not null default 'explicit' check(retirement_kind in ('explicit','abandoned')),
  add constraint home_r2_draft_bucket check(draft_bucket is null or draft_bucket=bucket||'-drafts');
update private.home_r2_listing_photos set public_verified_at=ready_at,last_activity_at=coalesce(ready_at,created_at),
  published_attached_at=case when state='ready' then ready_at end;

-- Provider observations include every object type. Unknown identities stay
-- reviewable unless their exact listing-owned key has proved unreferenced.
create table private.home_r2_inventory_scans (
  bucket text primary key,
  cycle uuid not null default gen_random_uuid(),
  cursor text,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
create table private.home_r2_inventory (
  bucket text not null,
  object_key text not null,
  bytes bigint not null check(bytes>=0),
  etag text not null,
  modified_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  cycle uuid not null,
  observations integer not null default 1,
  unreferenced_since timestamptz,
  missing_at timestamptz,
  primary key(bucket,object_key)
);
create table private.home_r2_recovery (
  id uuid primary key default gen_random_uuid(),
  bucket text not null check(bucket in ('garyhome-r2-staging','garyhome-r2-production')),
  public_origin text not null,
  listing_id uuid not null,
  object_key text not null,
  source_bucket text not null,
  deletion_bucket text not null,
  trash_key text generated always as ('abandoned/'||id::text||'/'||object_key) stored,
  registered boolean not null,
  restore_actor uuid,
  expected_bytes bigint,
  expected_etag text,
  expected_sha256 text,
  mime_type text,
  original_filename text,
  state text not null default 'queued' check(state in ('queued','copied','trashed','restoring','restored','review','purged')),
  created_at timestamptz not null default now(),
  lease uuid,
  lease_until timestamptz,
  trash_etag text,
  trash_bytes bigint,
  expires_at timestamptz,
  permanent_requested boolean not null default false,
  finished_at timestamptz,
  check(source_bucket in (bucket,bucket||'-drafts')),
  check(deletion_bucket=bucket||'-deletion'),
  check(object_key ~ ('^properties/listings/'||listing_id::text||'/[A-Za-z0-9._~/-]+$') and object_key !~ '(^|/)(\.|\.\.|)(/|$)' and char_length(object_key)<=950)
);
create unique index home_r2_active_recovery_key on private.home_r2_recovery(bucket,object_key) where state not in ('restored','purged');
create index home_r2_recovery_due on private.home_r2_recovery(bucket,state,expires_at);
create index home_r2_inventory_observation on private.home_r2_inventory(bucket,unreferenced_since) where missing_at is null;
alter table private.home_r2_inventory_scans enable row level security;
alter table private.home_r2_inventory enable row level security;
alter table private.home_r2_recovery enable row level security;
revoke all on private.home_r2_inventory_scans,private.home_r2_inventory,private.home_r2_recovery from public,anon,authenticated,service_role;

create or replace function public.home_r2_listing_photo(p_actor uuid,p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  photo private.home_r2_listing_photos;
  target_listing uuid;
  target_bucket text;
  target_key text;
  draft_bucket_value text;
begin
  if not coalesce(private.home_staff_role_for(p_actor) in ('owner','admin','manager','editor'),false) then
    raise exception 'r2_photo.forbidden' using errcode='42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or p_action is null or p_action not in ('reserve','lookup','ready') then
    raise exception 'r2_photo.invalid_request' using errcode='22023';
  end if;
  target_listing := (p_payload->>'listingId')::uuid;
  target_bucket := p_payload->>'bucket';
  target_key := p_payload->>'path';
  draft_bucket_value := nullif(p_payload->>'draftBucket','');
  if target_listing is null or target_bucket is null or target_bucket not in ('garyhome-r2-staging','garyhome-r2-production')
    or (draft_bucket_value is not null and draft_bucket_value<>target_bucket||'-drafts')
    or target_key is null or target_key !~ ('^properties/listings/' || target_listing::text || '/[0-9a-f-]{36}/[a-z0-9-]+\.(jpe?g|png|webp|avif)$') then
    raise exception 'r2_photo.invalid_request' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('home.r2:'||target_listing::text,0));
  if exists(select 1 from private.home_listing_deletions d where d.property_id=target_listing)
    or exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=target_bucket and d.object_key=target_key)
    or exists(select 1 from private.home_r2_recovery r where r.bucket=target_bucket and r.object_key=target_key and r.state<>'restored') then
    raise exception 'r2_photo.retired_reference' using errcode='PT409';
  end if;

  if p_action = 'reserve' then
    insert into private.home_r2_listing_photos(bucket,object_key,listing_id,upload_owner,public_origin,original_filename,mime_type,bytes,sha256,draft_bucket,last_activity_at)
    values(target_bucket,target_key,target_listing,p_actor,p_payload->>'publicOrigin',p_payload->>'filename',p_payload->>'mime',
      (p_payload->>'bytes')::integer,p_payload->>'sha256',draft_bucket_value,now())
    on conflict(provider,bucket,object_key) do nothing;
  end if;

  select * into photo from private.home_r2_listing_photos p
    where p.provider='r2' and p.bucket=target_bucket and p.object_key=target_key for update;
  if not found then return null; end if;
  if photo.retired_at is not null then
    raise exception 'r2_photo.retired_reference' using errcode='PT409';
  end if;
  if photo.upload_owner is distinct from p_actor or photo.listing_id is distinct from target_listing then
    raise exception 'r2_photo.forbidden' using errcode='42501';
  end if;
  if p_action='reserve' and (photo.public_origin is distinct from p_payload->>'publicOrigin'
    or photo.original_filename is distinct from p_payload->>'filename' or photo.mime_type is distinct from p_payload->>'mime'
    or photo.bytes is distinct from (p_payload->>'bytes')::integer or photo.sha256 is distinct from p_payload->>'sha256') then
    raise exception 'r2_photo.reservation_conflict' using errcode='PT409';
  end if;
  -- A request that reserved bytes before retirement can still be in flight.
  if p_action='reserve' and photo.state='reserved' then
    update private.home_r2_listing_photos p set write_overlap=coalesce(p.write_until>now(),false),write_until=now()+interval '65 seconds',last_activity_at=now()
      where p.bucket=target_bucket and p.object_key=target_key returning * into photo;
  end if;
  if p_action='ready' then
    if photo.sha256 is distinct from p_payload->>'sha256' then
      raise exception 'r2_photo.reservation_conflict' using errcode='PT409';
    end if;
    update private.home_r2_listing_photos p set state='ready',ready_at=coalesce(p.ready_at,now()),
      write_until=case when p.write_overlap then p.write_until else null end,
      public_verified_at=case when p.draft_bucket is null then coalesce(p.public_verified_at,now()) else p.public_verified_at end,last_activity_at=now()
      where p.provider='r2' and p.bucket=target_bucket and p.object_key=target_key returning * into photo;
  end if;
  if p_action='lookup' then
    update private.home_r2_listing_photos p set last_activity_at=now() where p.bucket=target_bucket and p.object_key=target_key returning * into photo;
  end if;
  return to_jsonb(photo);
end;
$$;


create or replace function private.home_r2_validate_listing_images() returns trigger
language plpgsql security definer set search_path='' as $$
declare previous_doc text:='';
begin
  if TG_OP='UPDATE' then previous_doc:=to_jsonb(old)::text; end if;
  perform pg_advisory_xact_lock(hashtextextended('home.r2:'||new.id::text,0));
  if exists (
    select 1 from unnest(coalesce(new.images,'{}'::text[])) as image(url)
    where exists(select 1 from private.home_r2_listing_photos p
      where lower(image.url) like p.public_origin||'/%'
         or lower(image.url) like replace(p.public_origin,'https://','http://')||'/%')
      and not exists(select 1 from private.home_r2_listing_photos p
        where p.public_url=image.url and p.listing_id=new.id and p.state='ready' and p.retired_at is null
          and (new.status is distinct from 'published' or p.public_verified_at is not null))
  ) then
    raise exception 'r2_photo.unverified_reference' using errcode='PT409';
  end if;
  if exists(select 1 from private.home_r2_listing_object_deletions d
    where strpos(to_jsonb(new)::text,d.public_url)>0 and strpos(previous_doc,d.public_url)=0) then
    raise exception 'r2_photo.retired_reference' using errcode='PT409';
  end if;
  if exists(select 1 from private.home_r2_recovery r where r.state<>'restored'
    and strpos(to_jsonb(new)::text,r.public_origin||'/'||r.object_key)>0
    and strpos(previous_doc,r.public_origin||'/'||r.object_key)=0) then
    raise exception 'r2_photo.retired_reference' using errcode='PT409';
  end if;
  return new;
end;
$$;

create or replace function private.home_r2_retire_listing_photos() returns trigger
language plpgsql security definer set search_path='' as $$
declare previous_doc jsonb:='{}'; removed_urls jsonb; current_doc jsonb;
begin
  if TG_OP='DELETE' then
    perform pg_advisory_xact_lock(hashtextextended('home.r2:'||old.id::text,0));
    perform private.home_r2_retire_other_media(old.id,to_jsonb(old),'{}'::jsonb);
    update private.home_r2_listing_photos p set retired_at=coalesce(p.retired_at,now()),retirement_kind='explicit'
      where p.listing_id=old.id and p.deleted_at is null;
    update private.home_r2_recovery r set permanent_requested=true where r.listing_id=old.id and r.state<>'purged';
    insert into private.home_r2_listing_object_deletions(bucket,public_origin,object_key,listing_id)
      select r.bucket,r.public_origin,r.object_key,r.listing_id from private.home_r2_recovery r
      where r.listing_id=old.id and not r.registered and r.state<>'purged' on conflict do nothing;
    return old;
  end if;
  if TG_OP='UPDATE' then previous_doc:=to_jsonb(old); end if;
  current_doc:=to_jsonb(new);
  select coalesce(jsonb_agg(r->'src'),'[]'::jsonb) into removed_urls
    from private.home_media_edit_checkpoints c
    cross join lateral jsonb_array_elements(coalesce(c.checkpoint->'removed','[]'::jsonb)) r
    where c.actor=auth.uid() and c.checkpoint->>'listingId'=new.id::text
      and c.checkpoint#>'{gallery,images}'=to_jsonb(new.images);
  perform private.home_r2_retire_other_media(new.id,jsonb_build_array(previous_doc,removed_urls),current_doc);
  update private.home_r2_listing_photos p set retired_at=now()
    where p.listing_id=new.id and p.retired_at is null
      and strpos(current_doc::text,p.public_url)=0
      and (strpos(previous_doc::text,p.public_url)>0 or removed_urls @> jsonb_build_array(p.public_url));
  update private.home_r2_recovery r set permanent_requested=true
    where r.listing_id=new.id and r.state<>'purged' and (exists(select 1 from private.home_r2_listing_object_deletions d
      where d.bucket=r.bucket and d.object_key=r.object_key and d.deleted_at is null)
      or exists(select 1 from private.home_r2_listing_photos p where p.bucket=r.bucket and p.object_key=r.object_key
        and p.retired_at is not null and p.retirement_kind='explicit' and p.deleted_at is null));
  if new.status='published' then
    update private.home_r2_listing_photos p set published_attached_at=coalesce(p.published_attached_at,now()),last_activity_at=now()
      where p.listing_id=new.id and p.retired_at is null and p.public_verified_at is not null and p.public_url=any(new.images);
  end if;
  return new;
end;
$$;

-- Private reads are derived from registered logical URLs, never caller-supplied
-- bucket/key locators. Unsaved media is visible to its uploader; saved listing
-- media is accessible to the existing active Home staff membership.
create function public.home_r2_preview_media(p_actor uuid,p_bucket text,p_origin text,p_urls text[]) returns jsonb
language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('url',p.public_url,'key',p.object_key,'bucket',
    case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null
      then p.draft_bucket else p.bucket end)),'[]'::jsonb)
  from private.home_r2_listing_photos p
  where coalesce(private.home_staff_role_for(p_actor) in ('owner','admin','manager','editor'),false)
    and cardinality(p_urls)<=80 and p.bucket=p_bucket and p.public_origin=p_origin and p.public_url=any(p_urls)
    and p.state='ready' and p.retired_at is null
    and (p.upload_owner=p_actor or exists(select 1 from public.properties l where l.id=p.listing_id and p.public_url=any(l.images)));
$$;

-- Physical renames are verified draft replacements; the original remains
-- available until the ordinary listing save retires its final reference.
create function public.home_r2_rename_source(p_actor uuid,p_bucket text,p_origin text,p_listing uuid,p_url text) returns jsonb
language sql security definer set search_path='' as $$
  select to_jsonb(p) from private.home_r2_listing_photos p where private.home_staff_role_for(p_actor)='owner'
    and p.bucket=p_bucket and p.public_origin=p_origin and p.listing_id=p_listing and p.public_url=p_url
    and p.state='ready' and p.retired_at is null and (p.upload_owner=p_actor or exists(
      select 1 from public.properties l where l.id=p_listing and p.public_url=any(l.images)));
$$;
revoke all on function public.home_r2_rename_source(uuid,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.home_r2_rename_source(uuid,text,text,uuid,text) to service_role;

create function public.home_r2_prepare_publish(p_actor uuid,p_bucket text,p_origin text,p_listing uuid,p_urls text[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare token uuid:=gen_random_uuid();
begin
  if not coalesce(private.home_staff_role_for(p_actor) in ('owner','admin','manager','editor'),false) then
    raise exception 'r2_media.forbidden' using errcode='42501';
  end if;
  if cardinality(p_urls)>40 then raise exception 'r2_media.invalid_request' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('home.r2:'||p_listing::text,0));
  if exists(select 1 from unnest(p_urls) u(url) where starts_with(u.url,p_origin||'/') and not exists(
    select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.listing_id=p_listing
      and p.public_url=u.url and p.retired_at is null and p.state='ready' and (p.publish_token is null or p.publish_until<=now())
      and (p.upload_owner=p_actor or exists(select 1 from public.properties l where l.id=p_listing and p.public_url=any(l.images))))) then
    raise exception 'r2_media.publish_unavailable' using errcode='PT409';
  end if;
  update private.home_r2_listing_photos p set publish_token=token,publish_until=now()+interval '80 seconds',
    public_candidate_at=now(),last_activity_at=now()
    where p.bucket=p_bucket and p.public_origin=p_origin and p.listing_id=p_listing and p.public_url=any(p_urls)
      and p.draft_bucket is not null and p.published_attached_at is null;
  return jsonb_build_object('token',token,'items',coalesce((select jsonb_agg(to_jsonb(p)) from private.home_r2_listing_photos p
    where p.bucket=p_bucket and p.public_origin=p_origin and p.listing_id=p_listing and p.public_url=any(p_urls)
      and p.state='ready' and p.retired_at is null),'[]'::jsonb));
end;
$$;
create function public.home_r2_publish_verified(p_bucket text,p_key text,p_token uuid) returns boolean
language sql security definer set search_path='' as $$
  with changed as (update private.home_r2_listing_photos p set public_verified_at=now(),publish_token=null,
    publish_until=null where p.bucket=p_bucket and p.object_key=p_key
      and p.publish_token=p_token and p.retired_at is null returning 1)
  select exists(select 1 from changed);
$$;

create function public.home_r2_publish_release(p_bucket text,p_token uuid) returns void
language sql security definer set search_path='' as $$
  update private.home_r2_listing_photos set publish_token=null where bucket=p_bucket and publish_token=p_token;
$$;
revoke all on function public.home_r2_publish_release(text,uuid) from public,anon,authenticated;
grant execute on function public.home_r2_publish_release(text,uuid) to service_role;

-- Retire redundant private copies after a committed publication and remove
-- uncommitted public copies after the bounded publication window. The same
-- lease prevents a late copy from racing explicit deletion or republishing.
create function public.home_r2_copy_tasks(p_bucket text,p_origin text,p_draft text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare token uuid:=gen_random_uuid(); result jsonb;
begin
  with due as (
    select p.object_key,case when p.published_attached_at is not null then 'draft' else 'public' end as kind
    from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.draft_bucket=p_draft
      and p.retired_at is null and coalesce(p.publish_until,'-infinity'::timestamptz)<=now()
      and pg_try_advisory_xact_lock(hashtextextended('home.r2:'||p.listing_id::text,0))
      and ((p.published_attached_at is not null and p.public_verified_at is not null and p.draft_removed_at is null)
        or (p.published_attached_at is null and p.public_candidate_at<now()-interval '1 hour'))
    order by p.created_at limit 20 for update skip locked
  ), claimed as (update private.home_r2_listing_photos p set publish_token=token,publish_until=now()+interval '80 seconds',
    public_verified_at=case when d.kind='public' then null else p.public_verified_at end
    from due d where p.bucket=p_bucket and p.object_key=d.object_key returning to_jsonb(p)||jsonb_build_object('kind',d.kind) as item)
  select coalesce(jsonb_agg(item),'[]'::jsonb) into result from claimed;
  return result;
end;
$$;
create function public.home_r2_copy_settle(p_bucket text,p_key text,p_token uuid,p_kind text,p_ok boolean) returns boolean
language sql security definer set search_path='' as $$
  with changed as (update private.home_r2_listing_photos p set publish_token=null,publish_until=null,
    draft_removed_at=case when p_kind='draft' and p_ok then now() else p.draft_removed_at end,
    public_candidate_at=case when p_kind='public' and p_ok then null else p.public_candidate_at end
    where p.bucket=p_bucket and p.object_key=p_key and p.publish_token=p_token returning 1)
  select exists(select 1 from changed);
$$;

-- Inventory scans have durable per-bucket continuation cursors. A failed page
-- never marks unseen files missing. All decisions use observed object identity.
create function public.home_r2_inventory_cursor(p_bucket text,p_source text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item private.home_r2_inventory_scans;
begin
  if p_bucket not in ('garyhome-r2-staging','garyhome-r2-production') or p_source not in (p_bucket,p_bucket||'-drafts',p_bucket||'-deletion') then
    raise exception 'r2_media.invalid_bucket' using errcode='22023';
  end if;
  insert into private.home_r2_inventory_scans(bucket) values(p_source) on conflict do nothing;
  select * into item from private.home_r2_inventory_scans where bucket=p_source for update;
  if item.completed_at>now()-interval '30 minutes' then return null; end if;
  if item.completed_at is not null then
    update private.home_r2_inventory_scans set cycle=gen_random_uuid(),cursor=null,started_at=now(),completed_at=null
      where bucket=p_source returning * into item;
  end if;
  return jsonb_build_object('cycle',item.cycle,'cursor',item.cursor);
end;
$$;
create function public.home_r2_inventory_page(p_bucket text,p_source text,p_cycle uuid,p_cursor text,p_next text,p_items jsonb) returns boolean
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
  update private.home_r2_inventory_scans set cursor=p_next,completed_at=case when p_next is null then now() end where bucket=p_source;
  return true;
end;
$$;

-- A recent checkpoint, a saved content reference or an in-flight write keeps
-- an object out of the abandoned-media queue. Only known listing namespaces
-- are automatically adopted from inventory; unfamiliar keys remain in review.
create function private.home_r2_media_in_use(p_key text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.home_media_reference_documents() d where strpos(d::text,p_key)>0)
    or exists(select 1 from private.home_media_edit_checkpoints c where c.checkpoint is not null and strpos(c.checkpoint::text,p_key)>0
      and (c.checkpoint->>'savedAt')::bigint>extract(epoch from now()-interval '7 days')*1000);
$$;
revoke all on function private.home_r2_media_in_use(text) from public,anon,authenticated,service_role;
-- Discarding a recovery checkpoint releases its unsaved uploads to the
-- abandoned-media worker, unless a saved listing or another checkpoint uses them.
create function private.home_r2_discard_checkpoint() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.checkpoint is not null and new.checkpoint is null then
    update private.home_r2_listing_photos p set last_activity_at=least(coalesce(p.last_activity_at,now()),now()-interval '7 days 1 second')
      where p.upload_owner=old.actor and p.listing_id::text=old.checkpoint->>'listingId' and p.retired_at is null
        and strpos(old.checkpoint::text,p.object_key)>0;
  end if;
  return new;
end;
$$;
revoke all on function private.home_r2_discard_checkpoint() from public,anon,authenticated,service_role;
create trigger home_r2_discard_checkpoint after update of checkpoint on private.home_media_edit_checkpoints
  for each row execute function private.home_r2_discard_checkpoint();

create function public.home_r2_schedule_abandoned(p_bucket text,p_origin text,p_draft text,p_deletion text) returns integer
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
    and not exists(select 1 from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=i.object_key)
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
-- Recovery jobs are leased and resumable at each acknowledged storage step.
create function public.home_r2_recovery_claim(p_bucket text,p_origin text,p_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare token uuid:=gen_random_uuid(); result jsonb;
begin
  with due as (
    select r.id from private.home_r2_recovery r where r.bucket=p_bucket and r.public_origin=p_origin
      and not r.permanent_requested and (p_id is null or r.id=p_id) and coalesce(r.lease_until,'-infinity'::timestamptz)<=now()
      and (r.state in ('queued','copied','restoring') or (r.state='trashed' and r.expires_at<=now()) or (r.state='restored' and r.finished_at is null))
    order by r.created_at limit 12 for update skip locked
  ), claimed as (update private.home_r2_recovery r set lease=token,lease_until=now()+interval '80 seconds'
    from due where r.id=due.id returning to_jsonb(r) as item) select coalesce(jsonb_agg(item),'[]'::jsonb) into result from claimed;
  return result;
end;
$$;
create function public.home_r2_recovery_allowed(p_id uuid,p_lease uuid) returns boolean
language sql security definer set search_path='' as $$
  select exists(select 1 from private.home_r2_recovery r where r.id=p_id and r.lease=p_lease
    and not r.permanent_requested and not private.home_r2_media_in_use(r.object_key));
$$;
create function public.home_r2_recovery_advance(p_id uuid,p_lease uuid,p_action text,p_etag text default null,p_bytes bigint default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare item private.home_r2_recovery; listing_doc jsonb; gallery_doc jsonb; revision_value bigint;
begin
  select * into item from private.home_r2_recovery r where r.id=p_id and r.lease=p_lease for update;
  if not found then return false; end if;
  if p_action='release' then
    -- A lost response may conceal an in-flight provider copy. Let its bounded
    -- write window expire before another worker or explicit delete claims it.
    update private.home_r2_recovery set lease=null where id=p_id;
    return true;
  end if;
  if item.permanent_requested then return false; end if;
  if p_action='copied' and item.state='queued' and p_etag is not null and p_bytes>=0 then
    update private.home_r2_recovery set state='copied',trash_etag=p_etag,trash_bytes=p_bytes where id=p_id;
  elsif p_action='trashed' and item.state='copied' then
    update private.home_r2_recovery set state='trashed',expires_at=now()+interval '7 days',lease=null,lease_until=null where id=p_id;
    update private.home_r2_listing_photos set draft_removed_at=case when draft_bucket is not null then now() else draft_removed_at end,
      public_verified_at=null,public_candidate_at=null where bucket=item.bucket and object_key=item.object_key and retirement_kind='abandoned';
  elsif p_action='restored' and item.state='restoring' then
    if exists(select 1 from private.home_listing_deletions d where d.property_id=item.listing_id) then return false; end if;
    update private.home_r2_listing_photos set retired_at=null,retirement_kind='explicit',deleted_at=null,last_activity_at=now(),
      state='ready',ready_at=coalesce(ready_at,now()),draft_removed_at=case when item.source_bucket=draft_bucket then null else draft_removed_at end,
      public_verified_at=case when item.source_bucket=bucket then now() else null end
      where bucket=item.bucket and object_key=item.object_key and retirement_kind='abandoned';
    if item.registered and item.restore_actor is not null then
      select to_jsonb(l) into listing_doc from public.properties l where l.id=item.listing_id;
      gallery_doc:=jsonb_build_object('images',coalesce(listing_doc->'images','[]'::jsonb),
        'image_filenames',coalesce(listing_doc->'image_filenames','{}'::jsonb),'image_metadata',coalesce(listing_doc->'image_metadata','{}'::jsonb),
        'video_url',listing_doc->'video_url');
      revision_value:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
      insert into private.home_media_edit_checkpoints(actor,id,revision,checkpoint,links)
      values(item.restore_actor,item.id,revision_value,jsonb_build_object('key',item.id,'listingId',item.listing_id,
        'baseVersion',listing_doc->>'updated_at','title',coalesce(listing_doc->>'title_en','Recovered listing media'),
        'savedAt',revision_value,'baseGallery',gallery_doc,'gallery',gallery_doc,'pending',jsonb_build_array(jsonb_build_object(
          'provider','r2','bucket',item.bucket,'path',item.object_key,'url',item.public_origin||'/'||item.object_key,
          'filename',item.original_filename,'bytes',item.expected_bytes,'mime',item.mime_type))),'[]'::jsonb)
      on conflict(actor,id) do nothing;
    end if;
    update private.home_r2_recovery set state='restored',expires_at=null where id=p_id;
    update private.home_r2_inventory set unreferenced_since=null,observations=1,first_seen_at=now() where bucket=item.source_bucket and object_key=item.object_key;
  elsif p_action='finish_restore' and item.state='restored' then
    update private.home_r2_recovery set finished_at=now(),lease=null,lease_until=null where id=p_id;
  elsif p_action='purged' and (item.state in ('queued','copied') or (item.state='trashed' and item.expires_at<=now())) then
    update private.home_r2_recovery set state='purged',finished_at=now(),lease=null,lease_until=null where id=p_id;
    update private.home_r2_listing_photos set deleted_at=now() where bucket=item.bucket and object_key=item.object_key and retirement_kind='abandoned';
  elsif p_action='review' then
    update private.home_r2_recovery set state='review',lease=null,lease_until=null where id=p_id;
  else return false; end if;
  return true;
end;
$$;
create function public.home_r2_recovery_restore(p_actor uuid,p_bucket text,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item private.home_r2_recovery;
begin
  if private.home_staff_role_for(p_actor) is distinct from 'owner' then raise exception 'r2_media.forbidden' using errcode='42501'; end if;
  select * into item from private.home_r2_recovery where id=p_id and bucket=p_bucket;
  if not found then raise exception 'r2_media.restore_unavailable' using errcode='PT409'; end if;
  perform pg_advisory_xact_lock(hashtextextended('home.r2:'||item.listing_id::text,0));
  select * into item from private.home_r2_recovery where id=p_id and bucket=p_bucket for update;
  if not found or item.permanent_requested or exists(select 1 from private.home_listing_deletions d where d.property_id=item.listing_id)
    or item.trash_etag is null or coalesce(item.lease_until,'-infinity'::timestamptz)>now()
    or not (item.state='trashed' and item.expires_at>now() or item.state='review' and item.trash_etag is not null or item.state='restoring') then
    raise exception 'r2_media.restore_unavailable' using errcode='PT409';
  end if;
  update private.home_r2_recovery set state='restoring',restore_actor=p_actor,lease=null,lease_until=null where id=p_id returning * into item;
  -- Recovery belongs to the current verified Owner, so the existing checkpoint
  -- recovery RPC can verify and reopen a restored registered upload.
  update private.home_r2_listing_photos set upload_owner=p_actor where bucket=p_bucket and object_key=item.object_key and retirement_kind='abandoned';
  return to_jsonb(item);
end;
$$;
create function public.home_r2_media_overview(p_actor uuid,p_bucket text,p_origin text,p_offset integer default 0) returns jsonb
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
      select * from private.home_r2_recovery where bucket=p_bucket and public_origin=p_origin and state not in ('purged','restored')
      order by created_at desc limit 30 offset greatest(0,p_offset)) r),'[]'::jsonb),
    'recoveryCount',(select count(*) from private.home_r2_recovery where bucket=p_bucket and state not in ('purged','restored')),
    'missingRegistered',(select count(*) from private.home_r2_listing_photos p where p.bucket=p_bucket and p.state='ready' and p.retired_at is null
      and exists(select 1 from private.home_r2_inventory_scans s where s.bucket=case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end
        and s.completed_at is not null and p.ready_at<=s.started_at and not exists(select 1 from private.home_r2_inventory i where i.bucket=s.bucket and i.object_key=p.object_key and i.cycle=s.cycle and i.missing_at is null))),
    'missingItems',coalesce((select jsonb_agg(jsonb_build_object('bucket',i.expected_bucket,'key',i.object_key,'listingId',i.listing_id)) from (
      select p.object_key,p.listing_id,case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end as expected_bucket
      from private.home_r2_listing_photos p where p.bucket=p_bucket and p.state='ready' and p.retired_at is null
        and exists(select 1 from private.home_r2_inventory_scans s where s.bucket=case when p.draft_bucket is not null and p.draft_removed_at is null and p.published_attached_at is null then p.draft_bucket else p.bucket end
          and s.completed_at is not null and p.ready_at<=s.started_at and not exists(select 1 from private.home_r2_inventory i where i.bucket=s.bucket and i.object_key=p.object_key and i.cycle=s.cycle and i.missing_at is null))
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

-- Explicit deletions still use the existing exact-key cleanup and acknowledgement.
-- Extra physical copies are removed and verified before the original confirmation.
create function private.home_r2_deletion_extras(p_bucket text,p_key text) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('bucket',x.bucket,'key',x.key)),'[]'::jsonb) from (
    select p.draft_bucket as bucket,p.object_key as key from private.home_r2_listing_photos p where p.bucket=p_bucket and p.object_key=p_key
      and p.draft_bucket is not null and p.draft_removed_at is null
    union
    select r.deletion_bucket,r.trash_key from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=p_key and r.state<>'purged' and r.finished_at is null
    union
    select r.source_bucket,r.object_key from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=p_key and r.source_bucket<>p_bucket
      and (r.state<>'purged' and r.finished_at is null or r.state='restored' and r.permanent_requested)
    union
    select i.bucket,i.object_key from private.home_r2_inventory i where i.bucket=p_bucket||'-drafts' and i.object_key=p_key and i.missing_at is null
      and exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=p_bucket and d.object_key=p_key)
  ) x;
$$;
revoke all on function private.home_r2_deletion_extras(text,text) from public,anon,authenticated,service_role;
create or replace function public.home_r2_cleanup_targets(p_bucket text,p_origin text,p_listing uuid default null) returns jsonb
language sql security definer set search_path='' as $$
  with pending as materialized (
    select p.object_key,p.retired_at,greatest(p.write_until,p.publish_until) as write_until
    from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.retired_at is not null and p.deleted_at is null
      and p.retirement_kind='explicit' and (p_listing is null or p.listing_id=p_listing)
    union all
    select p.object_key,p.retired_at,null::timestamptz from private.home_r2_listing_object_deletions p
    where p.bucket=p_bucket and p.public_origin=p_origin and p.deleted_at is null and (p_listing is null or p.listing_id=p_listing)
  ), documents as materialized (select d::text as body from private.home_media_reference_documents() d
    where exists(select 1 from pending p where coalesce(p.write_until,p.retired_at)<=now())), eligible as (
    select p.object_key from pending p where coalesce(p.write_until,p.retired_at)<=now()
      and not exists(select 1 from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=p.object_key and r.lease_until>now())
      and not exists(select 1 from documents d where strpos(d.body,p.object_key)>0)
    order by p.retired_at,p.object_key limit 80
  ) select jsonb_build_object('pending',(select count(*) from pending),'keys',coalesce((select jsonb_agg(object_key) from eligible),'[]'::jsonb),
      'extras',coalesce((select jsonb_object_agg(object_key,private.home_r2_deletion_extras(p_bucket,object_key)) from eligible),'{}'::jsonb));
$$;
create function public.home_r2_cleanup_extras_confirm(p_bucket text,p_origin text,p_key text,p_extras jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare expected jsonb;
begin
  if not exists(select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key and p.retired_at is not null and p.retirement_kind='explicit')
    and not exists(select 1 from private.home_r2_listing_object_deletions p where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key) then return false; end if;
  expected:=private.home_r2_deletion_extras(p_bucket,p_key);
  if not (expected @> p_extras and p_extras @> expected) then return false; end if;
  update private.home_r2_listing_photos set draft_removed_at=coalesce(draft_removed_at,now()) where bucket=p_bucket and object_key=p_key and draft_bucket is not null;
  update private.home_r2_recovery set state='purged',finished_at=now(),lease=null,lease_until=null where bucket=p_bucket and object_key=p_key and state<>'purged';
  update private.home_r2_inventory i set missing_at=coalesce(i.missing_at,now()) where exists(select 1 from jsonb_array_elements(expected) e where e->>'bucket'=i.bucket and e->>'key'=i.object_key);
  return true;
end;
$$;
create or replace function public.home_r2_cleanup_confirm(p_bucket text,p_origin text,p_key text) returns boolean
language sql security definer set search_path='' as $$
  with confirmed as (
    update private.home_r2_listing_photos p set deleted_at=coalesce(p.deleted_at,now())
    where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key and p.retired_at is not null and p.retirement_kind='explicit'
      and private.home_r2_deletion_extras(p_bucket,p_key)='[]'::jsonb returning 1
  ), other_confirmed as (
    update private.home_r2_listing_object_deletions p set deleted_at=coalesce(p.deleted_at,now())
    where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key and private.home_r2_deletion_extras(p_bucket,p_key)='[]'::jsonb returning 1
  ) select exists(select 1 from confirmed) or exists(select 1 from other_confirmed);
$$;

revoke all on function public.home_r2_preview_media(uuid,text,text,text[]),public.home_r2_prepare_publish(uuid,text,text,uuid,text[]),
  public.home_r2_publish_verified(text,text,uuid),public.home_r2_copy_tasks(text,text,text),public.home_r2_copy_settle(text,text,uuid,text,boolean),
  public.home_r2_inventory_cursor(text,text),public.home_r2_inventory_page(text,text,uuid,text,text,jsonb),public.home_r2_schedule_abandoned(text,text,text,text),
  public.home_r2_recovery_claim(text,text,uuid),public.home_r2_recovery_allowed(uuid,uuid),public.home_r2_recovery_advance(uuid,uuid,text,text,bigint),
  public.home_r2_recovery_restore(uuid,text,uuid),public.home_r2_media_overview(uuid,text,text,integer),public.home_r2_cleanup_extras_confirm(text,text,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.home_r2_preview_media(uuid,text,text,text[]),public.home_r2_prepare_publish(uuid,text,text,uuid,text[]),
  public.home_r2_publish_verified(text,text,uuid),public.home_r2_copy_tasks(text,text,text),public.home_r2_copy_settle(text,text,uuid,text,boolean),
  public.home_r2_inventory_cursor(text,text),public.home_r2_inventory_page(text,text,uuid,text,text,jsonb),public.home_r2_schedule_abandoned(text,text,text,text),
  public.home_r2_recovery_claim(text,text,uuid),public.home_r2_recovery_allowed(uuid,uuid),public.home_r2_recovery_advance(uuid,uuid,text,text,bigint),
  public.home_r2_recovery_restore(uuid,text,uuid),public.home_r2_media_overview(uuid,text,text,integer),public.home_r2_cleanup_extras_confirm(text,text,text,jsonb)
  to service_role;

notify pgrst,'reload schema';
commit;
