begin;

-- Follows 20261224180000. The cleanup also looked up unsaved edits for every
-- tracked file before discarding the files that were not due. The conditions
-- are unchanged; the inexpensive ones now run first.
create or replace function private.home_media_stage_candidates(p_only uuid) returns integer
language plpgsql set search_path='' as $$
declare candidate private.home_media_items; target storage.objects; staged integer:=0; batch uuid[]; unused uuid[];
begin
  delete from private.home_media_deleted_listings where listing_id in (
    select listing_id from private.home_media_deleted_listings where expires_at<=now() order by expires_at limit 40);
  update private.home_media_items set restore_media=null where id in (
    select id from private.home_media_items where restore_media is not null and expires_at<=now() order by expires_at limit 40);
  batch:=array(select i.id from private.home_media_items i where state='candidate' and coalesce(upload_until,'-infinity')<=now()
    and (p_only is null or id=p_only)
    and not exists(select 1 from private.home_media_review_holds h where h.bucket=i.bucket and h.name=i.name)
    and not private.home_media_edit_referenced(i.bucket,i.name)
    order by expires_at,id limit 40);
  if cardinality(batch)>0 then unused:=private.home_media_confirmed_unused(batch); end if;
  for candidate in select * from private.home_media_items i where i.id=any(batch) and state='candidate'
    and coalesce(upload_until,'-infinity')<=now() order by expires_at,id
  loop
    if not exists(select 1 from private.home_media_identity(candidate.bucket,candidate.name) o
      where o.id=candidate.object_id and o.version is not distinct from candidate.object_version) then
      update private.home_media_items set state='review',hold_reason='identity' where id=candidate.id;
    elsif private.home_media_provider_upload(candidate.bucket,candidate.name) then
      if p_only is not null then raise exception 'listing_cleanup.media_busy' using errcode='55P03'; end if;
    elsif candidate.id=any(unused) then
      update private.home_media_items set state='trashed' where id=candidate.id;
      staged:=staged+1;
    else
      update private.home_media_items set state='retained',hold_reason='reference' where id=candidate.id;
    end if;
  end loop;

  -- OFFSET 0 applies the inner filters first. Listing uploads stay in this state
  -- by design, and looking up unsaved edits for thousands of them is slow.
  batch:=array(select i.id from (
      select c.* from private.home_media_items c where c.state='uploading' and c.upload_until<=now()
        and (p_only is null or c.id=p_only) and (c.retry_after is null or c.retry_after<=now())
        and (private.home_media_scope_id(c.bucket,c.name) is null
          or not exists(select 1 from storage.objects o where o.bucket_id=c.bucket and o.name=c.name))
        and not exists(select 1 from private.home_media_review_holds h where h.bucket=c.bucket and h.name=c.name)
      offset 0
    ) i
    where not private.home_media_provider_upload(i.bucket,i.name)
      and not private.home_media_edit_referenced(i.bucket,i.name)
    order by i.upload_until,i.id limit 40);
  unused:='{}';
  if cardinality(batch)>0 then unused:=private.home_media_confirmed_unused(batch); end if;
  for candidate in select * from private.home_media_items i where i.id=any(batch) and state='uploading'
    and upload_until<=now() order by upload_until,id
  loop
    select * into target from private.home_media_identity(candidate.bucket,candidate.name);
    if not found and not exists(select 1 from storage.objects o where o.bucket_id=candidate.bucket and o.name=candidate.name) then
      -- The expired reservation never produced a completed object. Provider-side
      -- resumable sessions expire independently of this app metadata.
      delete from private.home_media_items where id=candidate.id and state='uploading' and upload_until<=now();
      continue;
    end if;
    if found and to_jsonb(target)->>'owner_id'=candidate.upload_owner::text
      and not exists(select 1 from private.property_photo_renames r where candidate.bucket='property-media'
        and candidate.name in(r.old_key,r.new_key))
      and candidate.id=any(unused)
    then
      update private.home_media_items set state='trashed',object_id=target.id,object_version=target.version,
        bytes=case when target.metadata->>'size' ~ '^[0-9]{1,15}$' then (target.metadata->>'size')::bigint end,
        unreferenced_since=now(),expires_at=now()+interval '48 hours',retry_after=null
      where id=candidate.id and state='uploading' and upload_until<=now();
      if found then staged:=staged+1; end if;
    else
      update private.home_media_items set state='retained',hold_reason='upload_dependency',retry_after=null
        where id=candidate.id and state='uploading' and upload_until<=now();
    end if;
  end loop;
  return staged;
end;
$$;

create or replace function public.home_media_claim(p_actor uuid DEFAULT NULL::uuid, p_item uuid DEFAULT NULL::uuid, p_expiry timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare ctrl private.home_media_control; job uuid:=gen_random_uuid();
begin
  if p_actor is not null then
    perform set_config('request.jwt.claim.sub',p_actor::text,true);
    perform private.require_home_photo_owner();
  end if;
  if p_item is not null and p_actor is null then
    raise exception 'listing_cleanup.forbidden' using errcode='42501'; end if;
  select * into ctrl from private.home_media_control where singleton for update;
  if p_item is not null and not ctrl.permanent_enabled then return jsonb_build_object('status','disabled'); end if;
  if ctrl.lease_until>now() then return jsonb_build_object('status','busy'); end if;
  perform private.lock_home_listing_media_snapshot();
  if p_item is null then
    if not ctrl.permanent_enabled then return jsonb_build_object('status','disabled'); end if;
    perform private.home_media_lock_listing_inactivity();
    perform private.home_media_stage_candidates();
  elsif not exists(select 1 from private.home_media_items i where i.id=p_item and i.expires_at=p_expiry
    and i.state in ('candidate','trashed') and (i.upload_until is null or i.upload_until<=now())
    and not exists(select 1 from private.home_media_review_holds h where h.bucket=i.bucket and h.name=i.name)
    and not private.home_media_edit_referenced(i.bucket,i.name)) then
    raise exception 'listing_cleanup.purge_unavailable' using errcode='PT409';
  end if;
  update private.home_media_runs set finished_at=now(),failed=greatest(failed,attempted-removed)
    where id=ctrl.lease and finished_at is null;
  update private.home_media_control set lease=job,lease_until=now()+interval '3 minutes' where singleton;
  insert into private.home_media_runs(id,actor,early_item,early_expiry) values(job,p_actor,p_item,p_expiry);
  return jsonb_build_object('status','ok','id',job,'items',coalesce((
    select jsonb_agg(jsonb_build_object('id',i.id,'replacementKey',i.replacement_key,
      'replacementSha256',i.replacement_sha256) order by i.expires_at,i.id) from (
      select m.id,m.expires_at,m.replacement_key,m.replacement_sha256 from (
        select c.* from private.home_media_items c where (p_item is not null and c.id=p_item)
          or (p_item is null and (c.retry_after is null or c.retry_after<=now()) and (
            (((c.state='trashed' and c.source<>'unused_listing' and (p_actor is not null or ctrl.detached_cleanup_enabled))
              or (c.source='unused_listing' and c.state='retained' and ctrl.listing_inactivity_enabled))
              and c.expires_at<=now() and c.attempts<4) or
            (c.state in ('deleting','review') and c.deletion_started_at is not null and (
              (c.state='deleting' and c.attempts<4 and (
                (c.source<>'unused_listing' and (p_actor is not null or ctrl.detached_cleanup_enabled))
                or (c.source='unused_listing' and ctrl.listing_inactivity_enabled and c.expires_at<=now())))
              or not exists(select 1 from storage.objects o where o.bucket_id=c.bucket and o.name=c.name)
            ))
          ))
        offset 0
      ) m
      where p_item is not null or (
        not exists(select 1 from private.home_media_review_holds h where h.bucket=m.bucket and h.name=m.name
          and not (h.reason='recovery_hold' and m.state in ('deleting','review') and m.deletion_started_at is not null
            and private.home_media_confirmed_recovery(m.id,m.expires_at,h.held_at)
            and not exists(select 1 from storage.objects o where o.bucket_id=m.bucket and o.name=m.name)))
        and not private.home_media_edit_referenced(m.bucket,m.name)
      ) order by m.expires_at,m.id limit 20
    ) i
  ),'[]'::jsonb));
end;
$$;

notify pgrst,'reload schema';
commit;
