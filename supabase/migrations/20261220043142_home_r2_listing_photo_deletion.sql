begin;

-- Keep immutable tombstones so a stale draft or upload retry cannot recreate a retired key.
alter table private.home_r2_listing_photos
  add column retired_at timestamptz,
  add column deleted_at timestamptz,
  add column write_until timestamptz,
  add column write_overlap boolean not null default false,
  add constraint home_r2_deleted_requires_retirement check (deleted_at is null or retired_at is not null);
create index home_r2_pending_deletion on private.home_r2_listing_photos(bucket,retired_at)
  where retired_at is not null and deleted_at is null;
create index home_r2_listing_photos_listing on private.home_r2_listing_photos(listing_id);

-- Exact detached references for other R2 media types, even when they did not
-- pass through the photo reservation endpoint. Keys are owned by one listing.
create table private.home_r2_listing_object_deletions (
  bucket text not null check (bucket in ('garyhome-r2-staging','garyhome-r2-production')),
  public_origin text not null check (public_origin ~ '^https://[a-z0-9.-]+$'),
  object_key text not null,
  listing_id uuid not null,
  public_url text generated always as (public_origin||'/'||object_key) stored unique,
  retired_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key(bucket,object_key),
  check (char_length(object_key)<=1024 and object_key ~ ('^properties/listings/'||listing_id::text||'/[A-Za-z0-9._~/-]+$')
    and object_key !~ '(^|/)(\.|\.\.|)(/|$)')
);
alter table private.home_r2_listing_object_deletions enable row level security;
revoke all on private.home_r2_listing_object_deletions from public,anon,authenticated,service_role;

create or replace function public.home_r2_listing_photo(p_actor uuid,p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  photo private.home_r2_listing_photos;
  target_listing uuid;
  target_bucket text;
  target_key text;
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
  if target_listing is null or target_bucket is null or target_bucket not in ('garyhome-r2-staging','garyhome-r2-production')
    or target_key is null or target_key !~ ('^properties/listings/' || target_listing::text || '/[0-9a-f-]{36}/[a-z0-9-]+\.(jpe?g|png|webp|avif)$') then
    raise exception 'r2_photo.invalid_request' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('home.r2:'||target_listing::text,0));
  if exists(select 1 from private.home_listing_deletions d where d.property_id=target_listing)
    or exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=target_bucket and d.object_key=target_key) then
    raise exception 'r2_photo.retired_reference' using errcode='PT409';
  end if;

  if p_action = 'reserve' then
    insert into private.home_r2_listing_photos(bucket,object_key,listing_id,upload_owner,public_origin,original_filename,mime_type,bytes,sha256)
    values(target_bucket,target_key,target_listing,p_actor,p_payload->>'publicOrigin',p_payload->>'filename',p_payload->>'mime',
      (p_payload->>'bytes')::integer,p_payload->>'sha256')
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
    update private.home_r2_listing_photos p set write_overlap=coalesce(p.write_until>now(),false),write_until=now()+interval '65 seconds'
      where p.bucket=target_bucket and p.object_key=target_key returning * into photo;
  end if;
  if p_action='ready' then
    if photo.sha256 is distinct from p_payload->>'sha256' then
      raise exception 'r2_photo.reservation_conflict' using errcode='PT409';
    end if;
    update private.home_r2_listing_photos p set state='ready',ready_at=coalesce(p.ready_at,now()),
      write_until=case when p.write_overlap then p.write_until else null end
      where p.provider='r2' and p.bucket=target_bucket and p.object_key=target_key returning * into photo;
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
        where p.public_url=image.url and p.listing_id=new.id and p.state='ready' and p.retired_at is null)
  ) then
    raise exception 'r2_photo.unverified_reference' using errcode='PT409';
  end if;
  if exists(select 1 from private.home_r2_listing_object_deletions d
    where strpos(to_jsonb(new)::text,d.public_url)>0 and strpos(previous_doc,d.public_url)=0) then
    raise exception 'r2_photo.retired_reference' using errcode='PT409';
  end if;
  return new;
end;
$$;
drop trigger home_r2_validate_listing_images on public.properties;
create trigger home_r2_validate_listing_images before insert or update on public.properties
  for each row execute function private.home_r2_validate_listing_images();

-- Capture non-photo references using registry-backed bucket origins and the
-- listing-owned namespace. The extension is deliberately unrestricted.
create function private.home_r2_retire_other_media(p_listing uuid,p_before jsonb,p_after jsonb) returns void
language sql security definer set search_path='' as $$
  insert into private.home_r2_listing_object_deletions(bucket,public_origin,object_key,listing_id)
  select distinct o.bucket,o.public_origin,substring(v.url from char_length(o.public_origin)+2),p_listing
  from (select distinct bucket,public_origin from private.home_r2_listing_photos) o
  cross join lateral (select regexp_replace(value #>> '{}','[?#].*$','') as url
    from jsonb_path_query(p_before,'strict $.** ? (@.type() == "string")') value) v
  where starts_with(v.url,o.public_origin||'/properties/listings/'||p_listing::text||'/')
    and char_length(substring(v.url from char_length(o.public_origin)+2))<=1024
    and substring(v.url from char_length(o.public_origin)+2) ~ '^properties/listings/[A-Za-z0-9._~/-]+$'
    and substring(v.url from char_length(o.public_origin)+2) !~ '(^|/)(\.|\.\.|)(/|$)'
    and strpos(p_after::text,v.url)=0
    and not exists(select 1 from private.home_r2_listing_photos p where p.public_url=v.url)
  on conflict do nothing;
$$;
revoke all on function private.home_r2_retire_other_media(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

-- Retire only media detached by a committed save or an entire listing deletion.
create function private.home_r2_retire_listing_photos() returns trigger
language plpgsql security definer set search_path='' as $$
declare previous_doc jsonb:='{}'; removed_urls jsonb; current_doc jsonb;
begin
  if TG_OP='DELETE' then
    perform pg_advisory_xact_lock(hashtextextended('home.r2:'||old.id::text,0));
    perform private.home_r2_retire_other_media(old.id,to_jsonb(old),'{}'::jsonb);
    update private.home_r2_listing_photos p set retired_at=now()
      where p.listing_id=old.id and p.retired_at is null;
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
  return new;
end;
$$;
revoke all on function private.home_r2_retire_listing_photos() from public,anon,authenticated,service_role;
create trigger home_r2_retire_listing_photos after insert or update or delete on public.properties
  for each row execute function private.home_r2_retire_listing_photos();

-- Provider removal is idempotent and uses the exact recorded bucket, origin and key.
-- Check all saved Home and shared content before releasing any object to the worker.
create function public.home_r2_cleanup_targets(p_bucket text,p_origin text,p_listing uuid default null) returns jsonb
language sql security definer set search_path='' as $$
  with pending as materialized (
    select p.object_key,p.public_url,p.retired_at,p.write_until
    from private.home_r2_listing_photos p
    where p.bucket=p_bucket and p.public_origin=p_origin and p.retired_at is not null and p.deleted_at is null
      and (p_listing is null or p.listing_id=p_listing)
    union all
    select p.object_key,p.public_url,p.retired_at,null::timestamptz
    from private.home_r2_listing_object_deletions p
    where p.bucket=p_bucket and p.public_origin=p_origin and p.deleted_at is null
      and (p_listing is null or p.listing_id=p_listing)
  ), documents as materialized (
    select d::text as body from private.home_media_reference_documents() d
    where exists(select 1 from pending p where coalesce(p.write_until,p.retired_at)<=now())
  ), eligible as (
    select p.object_key from pending p
    where coalesce(p.write_until,p.retired_at)<=now()
      and not exists(select 1 from documents d where strpos(d.body,p.object_key)>0)
    order by p.retired_at,p.object_key limit 80
  )
  select jsonb_build_object('pending',(select count(*) from pending),
    'keys',coalesce((select jsonb_agg(object_key) from eligible),'[]'::jsonb));
$$;
create function public.home_r2_cleanup_confirm(p_bucket text,p_origin text,p_key text) returns boolean
language sql security definer set search_path='' as $$
  with confirmed as (
    update private.home_r2_listing_photos p set deleted_at=coalesce(p.deleted_at,now())
    where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key and p.retired_at is not null
    returning 1
  ), other_confirmed as (
    update private.home_r2_listing_object_deletions p set deleted_at=coalesce(p.deleted_at,now())
    where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=p_key
    returning 1
  ) select exists(select 1 from confirmed) or exists(select 1 from other_confirmed);
$$;
revoke all on function public.home_r2_cleanup_targets(text,text,uuid),public.home_r2_cleanup_confirm(text,text,text) from public,anon,authenticated;
grant execute on function public.home_r2_cleanup_targets(text,text,uuid),public.home_r2_cleanup_confirm(text,text,text) to service_role;

notify pgrst,'reload schema';
commit;
