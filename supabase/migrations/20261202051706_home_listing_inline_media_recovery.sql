begin;

create index home_media_detached_listing_restore on private.home_media_items(source_id,expires_at,id)
  where source='detached' and bucket='property-media' and state in ('candidate','trashed','retained');

-- The uploader comes from the current Storage identity, never from a key or
-- listing byline. The caller passes NULL only after verifying Owner access.
create function private.home_listing_recoverable_photos(p_listing uuid,p_uploader uuid)
returns table(id uuid,removed_at timestamptz,expires_at timestamptz,src text,filename text,gallery_position bigint)
language sql stable set search_path='' as $$
  select i.id,i.unreferenced_since,i.expires_at,photo.src,i.restore_media->'image_filenames'->>photo.src,photo.gallery_position
  from public.properties p
  join private.home_media_items i on i.source_id=p.id and i.source='detached' and i.bucket='property-media'
  join lateral private.home_media_identity(i.bucket,i.name) o
    on o.id=i.object_id and o.version is not distinct from i.object_version
  cross join lateral (
    select u.src,u.gallery_position from jsonb_array_elements_text(i.restore_media->'images') with ordinality u(src,gallery_position)
    where private.home_photo_key(u.src,null)=i.name order by u.gallery_position limit 1
  ) photo
  where p.id=p_listing and i.expires_at>statement_timestamp() and i.unreferenced_since is not null
    and (i.state in ('candidate','trashed') or (i.state='retained' and i.hold_reason='reference'))
    and i.deletion_started_at is null
    and (p_uploader is null or (
      o.owner_id::text=p_uploader::text and exists(select 1 from public.property_creation_records c
        where c.property_id=p.id and c.actor_user_id=p_uploader)))
    and not exists(select 1 from unnest(p.images) u where private.home_photo_key(u,null)=i.name);
$$;

create function public.home_listing_photo_recovery(
  p_listing uuid,p_selection jsonb default null,p_version timestamptz default null,p_capacity integer default 40
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); uploader uuid; saved_version timestamptz; item private.home_media_items;
  ordered_ids uuid[]; added text[]:='{}'; result jsonb;
begin
  if actor is null or not coalesce(private.is_editor(),false) or not exists (
    select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null and u.deleted_at is null
      and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=now())
  ) then raise exception 'listing_cleanup.forbidden' using errcode='42501'; end if;
  uploader:=case when private.staff_role()='owner' then null else actor end;
  if p_selection is null then
    return jsonb_build_object('items',coalesce((
      select jsonb_agg(to_jsonb(r) order by r.removed_at desc,r.gallery_position,r.id)
      from private.home_listing_recoverable_photos(p_listing,uploader) r
    ),'[]'));
  end if;
  if p_version is null or p_capacity is null or p_capacity not between 0 and 40
    or jsonb_typeof(p_selection) is distinct from 'array' then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023'; end if;
  if jsonb_array_length(p_selection) not between 1 and 40 then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023'; end if;
  perform private.lock_home_listing_media_snapshot();
  select p.updated_at into saved_version from public.properties p where p.id=p_listing for update;
  if not found or (uploader is not null and not exists(select 1 from public.property_creation_records c
    where c.property_id=p_listing and c.actor_user_id=uploader)) then
    raise exception 'listing_cleanup.restore_unavailable' using errcode='PT409'; end if;
  if saved_version is distinct from p_version then
    raise exception 'listing_cleanup.restore_conflict' using errcode='PT409'; end if;

  -- Validate the whole batch before attaching anything. The removal timestamp
  -- makes a ticket unusable after the same file is removed again.
  select array_agg(r.id order by r.removed_at desc,r.gallery_position,r.id) into ordered_ids
    from private.home_listing_recoverable_photos(p_listing,uploader) r
    where exists(select 1 from jsonb_to_recordset(p_selection) s(id uuid,removed_at timestamptz)
      where s.id=r.id and s.removed_at=r.removed_at);
  if coalesce(cardinality(ordered_ids),0)<>jsonb_array_length(p_selection) then
    raise exception 'listing_cleanup.restore_unavailable' using errcode='PT409'; end if;
  for item in select i.* from unnest(ordered_ids) with ordinality k(id,ordinal)
    join private.home_media_items i on i.id=k.id order by k.ordinal for update of i
  loop
    if item.expires_at<=clock_timestamp() or private.home_media_provider_upload(item.bucket,item.name) then
      raise exception 'listing_cleanup.restore_unavailable' using errcode='PT409'; end if;
    added:=added||array(select u from jsonb_array_elements_text(item.restore_media->'images') u
      where private.home_photo_key(u,null)=item.name);
    if cardinality(added)>p_capacity then
      raise exception 'listing_cleanup.restore_capacity' using errcode='PT409'; end if;
    update private.home_media_items set state='restored',restored_to=p_listing,retry_after=null,hold_reason=null,restore_media=null
      where id=item.id;
    perform private.home_media_restore_attachment(p_listing,item,item.restore_media);
  end loop;
  select jsonb_build_object('gallery',private.home_media_listing_fields(p),'updated_at',p.updated_at,
    'restored',ordered_ids,'added',added) into result from public.properties p where p.id=p_listing;
  return result;
end;
$$;

revoke all on function private.home_listing_recoverable_photos(uuid,uuid),
  public.home_listing_photo_recovery(uuid,jsonb,timestamptz,integer) from public,anon,authenticated,service_role;
grant execute on function public.home_listing_photo_recovery(uuid,jsonb,timestamptz,integer) to authenticated;

-- Include removed working uploads until undo, confirmed save or discard.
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
      where private.home_media_scope_id('property-media',u->>'path') is distinct from listing_id) then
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
        coalesce((select jsonb_agg(u->'path') from jsonb_array_elements(p_checkpoint->'pending') u),'[]'))) l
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
