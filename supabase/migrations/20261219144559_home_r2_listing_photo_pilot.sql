begin;

-- R2 reservations precede a listing insert, and their identity is retained
-- after a listing is deleted. They are independent of Supabase storage.objects.
create table private.home_r2_listing_photos (
  provider text not null default 'r2' check (provider = 'r2'),
  bucket text not null check (bucket in ('garyhome-r2-staging','garyhome-r2-production')),
  object_key text not null,
  listing_id uuid not null,
  upload_owner uuid not null,
  public_origin text not null check (public_origin ~ '^https://[a-z0-9.-]+$'),
  public_url text generated always as (public_origin || '/' || object_key) stored unique,
  original_filename text not null check (char_length(original_filename) <= 512),
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','image/avif')),
  bytes integer not null check (bytes between 1 and 500000),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'reserved' check (state in ('reserved','ready')),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  primary key (provider,bucket,object_key),
  check ((state = 'ready') = (ready_at is not null)),
  check (private.home_media_scope_id('property-media',object_key) is not distinct from listing_id)
);
alter table private.home_r2_listing_photos enable row level security;
revoke all on private.home_r2_listing_photos from public,anon,authenticated,service_role;

-- A server-authenticated actor must still possess current Home membership.
-- Only the server can record a completed byte-verified R2 upload.
create function public.home_r2_listing_photo(p_actor uuid,p_action text,p_payload jsonb) returns jsonb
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

  if p_action = 'reserve' then
    insert into private.home_r2_listing_photos(bucket,object_key,listing_id,upload_owner,public_origin,original_filename,mime_type,bytes,sha256)
    values(target_bucket,target_key,target_listing,p_actor,p_payload->>'publicOrigin',p_payload->>'filename',p_payload->>'mime',
      (p_payload->>'bytes')::integer,p_payload->>'sha256')
    on conflict(provider,bucket,object_key) do nothing;
  end if;

  select * into photo from private.home_r2_listing_photos p
    where p.provider='r2' and p.bucket=target_bucket and p.object_key=target_key for update;
  if not found then return null; end if;
  if photo.upload_owner is distinct from p_actor or photo.listing_id is distinct from target_listing then
    raise exception 'r2_photo.forbidden' using errcode='42501';
  end if;
  if p_action='reserve' and (photo.public_origin is distinct from p_payload->>'publicOrigin'
    or photo.original_filename is distinct from p_payload->>'filename' or photo.mime_type is distinct from p_payload->>'mime'
    or photo.bytes is distinct from (p_payload->>'bytes')::integer or photo.sha256 is distinct from p_payload->>'sha256') then
    raise exception 'r2_photo.reservation_conflict' using errcode='PT409';
  end if;
  if p_action='ready' then
    if photo.sha256 is distinct from p_payload->>'sha256' then
      raise exception 'r2_photo.reservation_conflict' using errcode='PT409';
    end if;
    update private.home_r2_listing_photos p set state='ready',ready_at=coalesce(p.ready_at,now())
      where p.provider='r2' and p.bucket=target_bucket and p.object_key=target_key returning * into photo;
  end if;
  return to_jsonb(photo);
end;
$$;
revoke all on function public.home_r2_listing_photo(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.home_r2_listing_photo(uuid,text,jsonb) to service_role;

-- An R2 photo can be published only after verification and only on the listing
-- for which its immutable key was reserved. Existing Supabase and bundled URLs
-- continue through their own listing-media checks.
create function private.home_r2_validate_listing_images() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists (
    select 1 from unnest(coalesce(new.images,'{}'::text[])) as image(url)
    where exists(select 1 from private.home_r2_listing_photos p
      where lower(image.url) like p.public_origin||'/%'
         or lower(image.url) like replace(p.public_origin,'https://','http://')||'/%')
      and not exists(select 1 from private.home_r2_listing_photos p
        where p.public_url=image.url and p.listing_id=new.id and p.state='ready')
  ) then
    raise exception 'r2_photo.unverified_reference' using errcode='PT409';
  end if;
  return new;
end;
$$;
revoke all on function private.home_r2_validate_listing_images() from public,anon,authenticated;
create trigger home_r2_validate_listing_images before insert or update of images on public.properties
for each row execute function private.home_r2_validate_listing_images();


-- Maintain existing gallery recovery and exclude R2 keys from Supabase cleanup evidence.
create or replace function public.home_media_gallery_checkpoints(p_actor uuid,p_checkpoint jsonb default null,p_discard boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare session_id uuid; listing_id uuid; revision bigint; current_revision bigint; current_checkpoint jsonb; media jsonb;
begin
  if auth.uid() is null or auth.uid() is distinct from p_actor or not coalesce(private.is_editor(),false) then
    raise exception 'listing_cleanup.forbidden' using errcode='42501';
  end if;
  if p_checkpoint is null and p_discard is false then
    return (select coalesce(jsonb_agg(c.checkpoint order by c.revision desc),'[]')
      from private.home_media_edit_checkpoints c where c.actor=p_actor and c.checkpoint is not null);
  end if;
  if jsonb_typeof(p_checkpoint) is distinct from 'object' or p_discard is null
    or length(p_checkpoint::text)>262144 or coalesce(p_checkpoint->>'savedAt','') !~ '^[0-9]{1,16}$'
    or p_checkpoint->>'key' is null or p_checkpoint->>'listingId' is null
    or jsonb_typeof(p_checkpoint->'title') is distinct from 'string'
    or jsonb_typeof(p_checkpoint#>'{baseGallery,images}') is distinct from 'array'
    or jsonb_typeof(p_checkpoint#>'{gallery,images}') is distinct from 'array'
    or jsonb_typeof(p_checkpoint->'pending') is distinct from 'array'
    or (p_checkpoint ? 'removed' and jsonb_typeof(p_checkpoint->'removed') is distinct from 'array') then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023';
  end if;
  session_id:=(p_checkpoint->>'key')::uuid;
  listing_id:=(p_checkpoint->>'listingId')::uuid;
  revision:=(p_checkpoint->>'savedAt')::bigint;
  if revision>9007199254740991 or jsonb_array_length(p_checkpoint#>'{gallery,images}')>40
    or exists(select 1 from jsonb_array_elements(p_checkpoint#>'{gallery,images}') v where jsonb_typeof(v)<>'string')
    or exists(select 1 from jsonb_array_elements(p_checkpoint->'pending') u
      where private.home_media_scope_id('property-media',u->>'path') is distinct from listing_id
        or coalesce(u->>'provider','supabase') not in ('supabase','r2')
        or (u->>'provider'='r2' and coalesce(u->>'bucket','') not in ('garyhome-r2-staging','garyhome-r2-production'))) then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023';
  end if;
  -- Share the existing reservation lock. A checkpoint and a delete intent cannot win together.
  if not pg_try_advisory_xact_lock(hashtextextended('home.photo.rename',0)) then
    raise exception 'listing_cleanup.media_busy' using errcode='55P03';
  end if;
  select c.revision,c.checkpoint into current_revision,current_checkpoint
    from private.home_media_edit_checkpoints c where c.actor=p_actor and c.id=session_id;
  if found and current_checkpoint is null then return '"discarded"'::jsonb; end if;
  if current_revision>revision then return '"newer"'::jsonb; end if;
  if p_discard then
    p_checkpoint:=null;
    media:='[]';
  else
    select coalesce(jsonb_agg(l.bucket||'/'||l.name),'[]') into media from private.home_media_document_evidence(
      jsonb_build_array(p_checkpoint->'gallery'->'images',p_checkpoint->'gallery'->'video_url',
        coalesce((select jsonb_agg(u->'src') from jsonb_array_elements(p_checkpoint->'removed') u
          where exists(select 1 from storage.objects o where o.bucket_id='property-media'
            and o.name=private.home_photo_key(u->>'src',null) and o.owner_id::text=p_actor::text
            and private.home_media_scope_id(o.bucket_id,o.name)=listing_id)),'[]'),
        coalesce((select jsonb_agg(u->'path') from jsonb_array_elements(p_checkpoint->'pending') u
          where coalesce(u->>'provider','supabase')='supabase'),'[]'))) l
    where private.home_media_scope_id(l.bucket,l.name) is not null;
    if exists(select 1 from private.home_media_items i where i.source='unused_listing'
      and i.state in ('deleting','removed','review') and media @> jsonb_build_array(i.bucket||'/'||i.name)
      and not private.home_media_edit_referenced(i.bucket,i.name)) then
      raise exception 'listing_cleanup.retired_reference' using errcode='PT409';
    end if;
    delete from private.home_media_items i where i.source='unused_listing' and i.state='retained'
      and media @> jsonb_build_array(i.bucket||'/'||i.name);
  end if;
  insert into private.home_media_edit_checkpoints(actor,id,revision,checkpoint,links)
    values(p_actor,session_id,revision,p_checkpoint,media)
  on conflict(actor,id) do update set revision=excluded.revision,checkpoint=excluded.checkpoint,links=excluded.links;
  return to_jsonb(case when p_discard then 'discarded' else 'saved' end);
end;
$$;

notify pgrst,'reload schema';
commit;
