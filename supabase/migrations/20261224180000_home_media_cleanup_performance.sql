begin;

-- The scheduled cleanup compared up to 40 files one at a time with all site
-- content and exceeded the eight-second API limit, so every run was rolled
-- back. The rules for keeping a file are unchanged: content is now read once,
-- and links are extracted only from documents that could hold one to the file.
create function private.home_media_content_hits(p_buckets text[],p_names text[],p_include_original_name boolean)
returns table(bucket text,name text) language sql stable set search_path='' as $$
  with targets as materialized (
    select u.bucket,u.name,regexp_replace(u.name,'^.*/','') base,o.original,
      -- The form the name takes inside a JSON document.
      substr(to_jsonb(u.name)::text,2,length(to_jsonb(u.name)::text)-2) needle
    from unnest(p_buckets,p_names) u(bucket,name)
    left join lateral (select lower(btrim(s.user_metadata->>'original_filename')) original from storage.objects s
      where p_include_original_name and s.bucket_id=u.bucket and s.name=u.name limit 1) o on true
  ), docs as materialized (
    select d.doc,d.doc::text body from private.home_media_reference_documents() d(doc)
  ), strings as materialized (
    select distinct v.item #>> '{}' body from docs d
      cross join lateral jsonb_path_query(d.doc,'strict $.** ? (@.type() == "string")') v(item)
  ), links as materialized (
    -- Extracting links is slow. A link either contains the full name or spells
    -- it with encoded characters, so no other document can hold one.
    select distinct l.bucket,l.name from (
      select d.doc from docs d where d.body ~ '%[0-9A-Fa-f]{2}' or exists(select 1 from targets t where strpos(d.body,t.needle)>0) offset 0
    ) r cross join lateral private.home_media_links(r.doc) l
    union
    select 'property-media',private.home_photo_key(r.uri,null) from (
      select u.uri from private.home_photo_references u where u.uri ~ '%[0-9A-Fa-f]{2}'
        or exists(select 1 from targets t where strpos(u.uri,t.name)>0) offset 0
    ) r
  )
  select t.bucket,t.name from targets t
  where exists(select 1 from private.home_media_review_holds h where h.bucket=t.bucket and h.name=t.name)
    or (t.bucket,t.name) in (select l.bucket,l.name from links l where l.name is not null)
    or t.name in (select s.body from strings s) or t.base in (select s.body from strings s)
    or (p_include_original_name and (lower(t.base) in (select lower(btrim(s.body)) from strings s)
      or t.original in (select lower(btrim(s.body)) from strings s)));
$$;

create or replace function private.home_media_content_referenced(p_bucket text,p_name text,p_include_original_name boolean)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from private.home_media_content_hits(array[p_bucket],array[p_name],p_include_original_name));
$$;

-- Returns only files confirmed unused, so a file that was not checked is kept.
create function private.home_media_confirmed_unused(p_ids uuid[]) returns uuid[]
language sql stable set search_path='' as $$
  with items as materialized (
    select i.id,i.bucket,i.name from private.home_media_items i where i.id=any(p_ids)
  ), hits as materialized (
    select h.bucket,h.name from private.home_media_content_hits(
      array(select i.bucket from items i order by i.id),array(select i.name from items i order by i.id),false) h
  )
  select coalesce(array_agg(i.id),'{}') from items i
  where not private.home_media_edit_referenced(i.bucket,i.name)
    and not exists(select 1 from hits h where h.bucket=i.bucket and h.name=i.name);
$$;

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

  batch:=array(select i.id from private.home_media_items i where state='uploading' and upload_until<=now()
    and (p_only is null or i.id=p_only)
    and (private.home_media_scope_id(i.bucket,i.name) is null
      or not exists(select 1 from storage.objects o where o.bucket_id=i.bucket and o.name=i.name))
    and not private.home_media_provider_upload(i.bucket,i.name)
    and not private.home_media_edit_referenced(i.bucket,i.name)
    and not exists(select 1 from private.home_media_review_holds h where h.bucket=i.bucket and h.name=i.name)
    and (retry_after is null or retry_after<=now()) order by upload_until,id limit 40);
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

-- All content that home_r2_media_in_use searches, one document per line.
create function private.home_r2_reference_text() returns text
language sql stable set search_path='' as $$
  select coalesce(string_agg(d.body,E'\n'),'') from (
    select r.doc::text body from private.home_media_reference_documents() r(doc)
    union all select c.checkpoint::text from private.home_media_edit_checkpoints c where c.checkpoint is not null
      and (c.checkpoint->>'savedAt')::bigint>extract(epoch from now()-interval '7 days')*1000
  ) d;
$$;

create or replace function public.home_r2_schedule_abandoned(p_bucket text,p_origin text,p_draft text,p_deletion text) returns integer
language plpgsql security definer set search_path='' as $$
declare item record; queued integer:=0; content text; used text[]; keys text[]:='{}';
begin
  if p_bucket not in ('garyhome-r2-staging','garyhome-r2-production') or p_draft<>p_bucket||'-drafts' or p_deletion<>p_bucket||'-deletion' then
    raise exception 'r2_media.invalid_bucket' using errcode='22023';
  end if;
  content:=private.home_r2_reference_text();
  -- Most files are linked by their full key. Skip those before searching the text.
  used:=array(select distinct m.hit[1] from string_to_table(content,E'\n') line,
    lateral regexp_matches(line,'properties/listings/[A-Za-z0-9._~/-]+','g') m(hit));

  for item in select p.object_key,p.listing_id from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.retired_at is null
    and coalesce(p.last_activity_at,p.ready_at,p.created_at)<now()-interval '7 days'
    and coalesce(p.write_until,'-infinity'::timestamptz)<=now() and coalesce(p.publish_until,'-infinity'::timestamptz)<=now()
    and not exists(select 1 from unnest(used) u(key) where u.key=p.object_key) order by p.created_at loop
    exit when cardinality(keys)>=30;
    if strpos(content,item.object_key)>0 or not pg_try_advisory_xact_lock(hashtextextended('home.r2:'||item.listing_id::text,0)) then continue; end if;
    keys:=keys||item.object_key;
  end loop;
  -- Read the content again now that these listings are locked.
  if cardinality(keys)>0 then content:=private.home_r2_reference_text(); end if;
  for item in select p.* from private.home_r2_listing_photos p where p.bucket=p_bucket and p.public_origin=p_origin and p.object_key=any(keys)
    and p.retired_at is null and coalesce(p.last_activity_at,p.ready_at,p.created_at)<now()-interval '7 days' order by p.created_at loop
    if strpos(content,item.object_key)>0
      or exists(select 1 from private.home_listing_deletions d where d.property_id=item.listing_id) then continue; end if;
    update private.home_r2_listing_photos set retired_at=now(),retirement_kind='abandoned' where bucket=p_bucket and object_key=item.object_key
      and retired_at is null and coalesce(write_until,'-infinity'::timestamptz)<=now() and coalesce(publish_until,'-infinity'::timestamptz)<=now();
    if not found then continue; end if;
    insert into private.home_r2_recovery(bucket,public_origin,listing_id,object_key,source_bucket,deletion_bucket,registered,expected_bytes,expected_sha256,mime_type,original_filename)
      values(p_bucket,p_origin,item.listing_id,item.object_key,case when item.draft_bucket is not null and item.draft_removed_at is null then item.draft_bucket else p_bucket end,
        p_deletion,true,item.bytes,item.sha256,item.mime_type,item.original_filename);
    queued:=queued+1;
  end loop;

  keys:='{}';
  for item in select i.object_key from private.home_r2_inventory i where i.bucket in (p_bucket,p_draft) and i.missing_at is null
    and i.observations>=2 and i.modified_at<now()-interval '7 days' and i.unreferenced_since<now()-interval '7 days'
    and i.object_key ~ '^properties/listings/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9._~/-]+$'
    and i.object_key !~ '(^|/)(\.|\.\.|)(/|$)' and char_length(i.object_key)<=950
    and not exists(select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.object_key=i.object_key)
    and not exists(select 1 from private.home_r2_recovery r where r.bucket=p_bucket and r.object_key=i.object_key and (r.state<>'restored' or r.finished_at is null or r.finished_at>now()-interval '7 days'))
    and not exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=p_bucket and d.object_key=i.object_key)
    and not exists(select 1 from private.home_r2_inventory j where j.bucket in (p_bucket,p_draft) and j.bucket<>i.bucket and j.object_key=i.object_key and j.missing_at is null)
    and not exists(select 1 from unnest(used) u(key) where u.key=i.object_key) order by i.unreferenced_since loop
    exit when cardinality(keys)>=30;
    if strpos(content,item.object_key)>0
      or not pg_try_advisory_xact_lock(hashtextextended('home.r2:'||(split_part(item.object_key,'/',3)::uuid)::text,0)) then continue; end if;
    keys:=keys||item.object_key;
  end loop;
  if cardinality(keys)>0 then content:=private.home_r2_reference_text(); end if;
  for item in select i.*,split_part(i.object_key,'/',3)::uuid listing from private.home_r2_inventory i where i.bucket in (p_bucket,p_draft)
    and i.object_key=any(keys) and i.missing_at is null and i.observations>=2 and i.modified_at<now()-interval '7 days'
    and i.unreferenced_since<now()-interval '7 days' order by i.unreferenced_since loop
    if strpos(content,item.object_key)>0
      or exists(select 1 from private.home_r2_listing_photos p where p.bucket=p_bucket and p.object_key=item.object_key)
      or exists(select 1 from private.home_r2_listing_object_deletions d where d.bucket=p_bucket and d.object_key=item.object_key) then continue; end if;
    insert into private.home_r2_recovery(bucket,public_origin,listing_id,object_key,source_bucket,deletion_bucket,registered,expected_bytes,expected_etag)
      values(p_bucket,p_origin,item.listing,item.object_key,item.bucket,p_deletion,false,item.bytes,item.etag) on conflict do nothing;
    if found then queued:=queued+1; end if;
  end loop;
  return queued;
end;
$$;

revoke all on function private.home_media_content_hits(text[],text[],boolean),private.home_media_confirmed_unused(uuid[]),
  private.home_r2_reference_text() from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
