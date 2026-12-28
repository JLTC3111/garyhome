begin;
set local lock_timeout='5s';

-- The hourly check compares stored files with one list of everything Home,
-- Teaching Jobs and Visa content mentions. After any edit, that list was rebuilt
-- from all content in a single call. With 368 listings this no longer fit in the
-- eight-second limit, so nothing was saved and every run started over. What each
-- document mentions is now remembered, and only new or changed ones are read.
create table private.home_media_reference_memory(
  digest bytea primary key,
  entries jsonb not null
);
alter table private.home_media_reference_memory enable row level security;
revoke all on table private.home_media_reference_memory from public,anon,authenticated,service_role;

-- This value changes with the functions that read references, so nothing that was
-- remembered under older rules is used again.
create function private.home_media_reference_rules() returns bytea
language sql stable set search_path='' as $$
  select sha256(convert_to(string_agg(pg_get_functiondef(p.oid),chr(10) order by p.oid::regprocedure::text),'UTF8'))
  from pg_catalog.pg_proc p
  where p.pronamespace='private'::regnamespace and p.prokind='f'
    and (starts_with(p.proname,'home_media_') or p.proname in ('home_photo_key','home_listing_storage_links'));
$$;

-- One row for every document. "unread" holds its content only while nothing is
-- remembered about it yet.
create function private.home_media_reference_fingerprints() returns table(digest bytea,unread jsonb)
language sql stable set search_path='' as $$
  with rules as materialized (select private.home_media_reference_rules() as value)
  select c.digest,case when not exists(
    select 1 from private.home_media_reference_memory m where m.digest=c.digest
  ) then c.body end
  from (
    select sha256(rules.value||convert_to(d::text,'UTF8')) as digest,d as body
    from private.home_media_reference_documents() d cross join rules
    offset 0
  ) c;
$$;

create or replace function private.home_media_reference_digest() returns bytea
language sql stable set search_path='' as $$
  select sha256(coalesce(string_agg(f.digest,''::bytea order by f.digest),''::bytea))
  from private.home_media_reference_fingerprints() f;
$$;

-- Builds the list from remembered documents, plus the entries of any unread ones.
create function private.home_media_reference_list(p_documents bytea[],p_unread jsonb default '[]'::jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare result jsonb;
begin
  -- A missing document has to stop the check. Its files would look unused.
  if p_documents is null or p_unread is null or exists(
    select 1 from unnest(p_documents) d(digest)
    where not exists(select 1 from private.home_media_reference_memory m where m.digest=d.digest)
  ) then
    raise exception 'The remembered content is incomplete.' using errcode='55000';
  end if;
  with evidence as materialized (
    select distinct e->>0 as bucket,e->>1 as name,e->>2 as gallery_key
    from (
      select m.entries from private.home_media_reference_memory m where m.digest=any(p_documents)
      union all select p_unread
    ) s cross join lateral jsonb_array_elements(s.entries) e
  ), mapped as (
    select name,jsonb_agg(gallery_key) as keys from evidence where gallery_key is not null group by name
  )
  select jsonb_build_object(
    'exact',coalesce((select jsonb_object_agg(bucket||'/'||name,true) from evidence where bucket is not null),'{}'),
    'aliases',coalesce((select jsonb_object_agg(name,true) from evidence where bucket is null and gallery_key is null),'{}'),
    'mapped',coalesce((select jsonb_object_agg(name,keys) from mapped),'{}')) into result;
  return result;
end;
$$;

-- The list as of this moment. The last check before a removal uses it when content
-- changed since the hourly check, so it reads unread documents without saving them.
create or replace function private.home_media_live_reference_lookup() returns jsonb
language sql stable set search_path='' as $$
  with documents as materialized (select f.digest,f.unread from private.home_media_reference_fingerprints() f)
  select private.home_media_reference_list(
    (select coalesce(array_agg(d.digest) filter(where d.unread is null),'{}') from documents d),
    (select coalesce(jsonb_agg(jsonb_build_array(r.bucket,r.name,r.gallery_key)),'[]')
      from documents d cross join lateral private.home_media_reference_evidence(d.unread) r where d.unread is not null));
$$;

-- Reads new and changed documents and forgets those that no longer exist. A change
-- to every listing at once can take longer than one call may last, so this stops
-- after a few seconds and reports how many documents are left. The first 25 are
-- always read, which lets every call get further.
create function private.home_media_read_references(p_budget interval default '3 seconds',
  out digest bytea,out documents bytea[],out unread integer)
language plpgsql set search_path='' as $$
declare stop_at timestamptz:=clock_timestamp()+p_budget; ids bytea[]; bodies jsonb[]; read_count integer:=0;
begin
  select coalesce(array_agg(f.digest order by f.digest),'{}'),
    coalesce(array_agg(f.digest order by f.digest) filter(where f.unread is not null),'{}'),
    coalesce(array_agg(f.unread order by f.digest) filter(where f.unread is not null),'{}')
    into documents,ids,bodies from private.home_media_reference_fingerprints() f;
  while read_count<cardinality(ids) and (read_count=0 or clock_timestamp()<stop_at) loop
    insert into private.home_media_reference_memory(digest,entries)
      select c.id,(select coalesce(jsonb_agg(jsonb_build_array(r.bucket,r.name,r.gallery_key)),'[]')
        from private.home_media_reference_evidence(c.body) r)
      from unnest(ids[read_count+1:read_count+25],bodies[read_count+1:read_count+25]) c(id,body)
      on conflict do nothing;
    read_count:=read_count+25;
  end loop;
  unread:=greatest(cardinality(ids)-read_count,0);
  delete from private.home_media_reference_memory m
    where not exists(select 1 from unnest(documents) d(digest) where d.digest=m.digest);
  select sha256(coalesce(string_agg(d.digest,''::bytea order by d.digest),''::bytea)) into digest
    from unnest(documents) d(digest);
end;
$$;

-- The fingerprint is compared in its own subquery. Without it, the database also
-- read all content a second time just to plan this query. Nothing else changes.
create or replace function private.home_media_classify_files(
  p_bucket text,p_name text,p_scoped_only boolean,p_ids uuid[],p_lookup jsonb,p_recovery_held_at timestamptz
) returns table(bucket text,name text,listing_id uuid,listing_code text,object_id uuid,object_version text,bytes bigint,
  reason text,eligible_at timestamptz,legacy_expiry timestamptz,saved_reference boolean)
language sql stable set search_path='' as $$
  with candidates as (
    select o.* from storage.objects o where p_ids is not null and o.id=any(p_ids)
    union all
    select o.* from storage.objects o where p_ids is null
      and (p_bucket is null or o.bucket_id=p_bucket) and (p_name is null or o.name=p_name)
  ), objects as materialized (
    select o.*,private.home_media_scope_id(o.bucket_id,o.name) as listing_id
    from candidates o where o.bucket_id in ('property-media','listing-videos')
      and (p_bucket is null or o.bucket_id=p_bucket) and (p_name is null or o.name=p_name)
      and (not p_scoped_only or private.home_media_scope_id(o.bucket_id,o.name) is not null)
  ), evidence as materialized (
    select coalesce(p_lookup,(
      select c.reference_lookup from private.home_media_observation c where c.singleton
        and c.reference_lookup is not null and c.reference_digest=(select private.home_media_reference_digest())
    ),private.home_media_live_reference_lookup()) as keys
    where exists(select 1 from objects)
  ), refs as materialized (
    select keys->'exact' as exact,keys->'aliases' as aliases,keys->'mapped' as mapped from evidence
  ), pending_uploads as materialized (
    select * from private.home_media_pending_upload_keys() where exists(select 1 from objects)
  ), legacy_keys as materialized (
    select m.bucket,m.name from private.home_listing_deletion_media m
    union select 'property-media',r.old_key from private.property_photo_renames r
    union select 'property-media',r.new_key from private.property_photo_renames r
  ), observed as materialized (
    select o.bucket_id,o.name,o.listing_id,p.listing_code,o.id,o.version,
      case when o.metadata->>'size' ~ '^[0-9]{1,15}$' then (o.metadata->>'size')::bigint end bytes,
      case
        when h.name is not null and (h.reason<>'recovery_hold' or h.held_at is distinct from p_recovery_held_at) then h.reason
        when i.upload_until>now() or u.name is not null then 'active_upload'
        when private.home_media_edit_referenced(o.bucket_id,o.name) then 'editing_session'
        when refs.exact ? (o.bucket_id||'/'||o.name) then 'reference'
        when refs.aliases ? lower(o.name) or refs.aliases ? lower(regexp_replace(o.name,'^.*/',''))
          or refs.aliases ? lower(btrim(o.user_metadata->>'original_filename'))
          or exists (
            select 1 from (values (lower(o.name)),(lower(regexp_replace(o.name,'^.*/',''))),
              (lower(btrim(o.user_metadata->>'original_filename')))) a(name)
            cross join lateral jsonb_array_elements_text(refs.mapped->a.name) k(name)
            where not exists(select 1 from private.home_media_identity('property-media',k.name))
          ) then 'filename_match'
        when i.id is not null and not (i.source='unused_listing' and i.state in ('retained','deleting')
          or i.source='upload' and i.state in ('uploading','retained') and o.listing_id is not null) then 'legacy_lifecycle'
        when legacy.name is not null then 'legacy_lifecycle'
        when o.name ~ '(^/|/$|//|(^|/)\.{1,2}(/|$)|[[:cntrl:]])' or strpos(o.name,chr(92))>0
          or length(o.name) not between 1 and 1024
          or b.id is null or coalesce(to_jsonb(b)->>'versioning_status','DISABLED')<>'DISABLED'
          or coalesce((to_jsonb(o)->>'is_versioned')::boolean,false)
          or coalesce((to_jsonb(o)->>'is_delete_marker')::boolean,false)
          or to_jsonb(o)->>'archived_at' is not null
          or (i.source='upload' and i.upload_owner::text is distinct from o.owner_id::text) then 'identity'
        when i.source='unused_listing' and i.object_id=o.id and i.object_version is not distinct from o.version then
          case when i.state='deleting' then 'removing'
            when i.expires_at<=now() then 'eligible' else 'waiting' end
        when i.source='unused_listing' and i.state='deleting' then 'identity'
        else 'awaiting_observation' end reason,
      i.expires_at,i.source,i.state,refs.exact ? (o.bucket_id||'/'||o.name) as saved_reference
    from objects o cross join refs left join public.properties p on p.id=o.listing_id
    left join storage.buckets b on b.id=o.bucket_id
    left join private.home_media_items i on i.bucket=o.bucket_id and i.name=o.name
    left join private.home_media_review_holds h on h.bucket=o.bucket_id and h.name=o.name
    left join pending_uploads u on u.bucket=o.bucket_id and u.name=o.name
    left join legacy_keys legacy on legacy.bucket=o.bucket_id and legacy.name=o.name
  )
  select o.bucket_id,o.name,o.listing_id,o.listing_code,o.id,o.version,o.bytes,o.reason,
    case when o.reason in ('waiting','eligible','removing') then o.expires_at end,
    case when o.source<>'unused_listing' and o.state in ('candidate','trashed','deleting') then o.expires_at end,o.saved_reference
  from observed o;
$$;

-- Checking 600 files takes about as long as 32, because most of the time goes to
-- the content. The rules for keeping, timing and releasing a file are unchanged.
create or replace function private.home_media_observe_batch(p_limit integer default 600) returns jsonb
language plpgsql set search_path='' as $$
declare
  progress private.home_media_observation;
  batch_limit integer:=least(greatest(coalesce(p_limit,600),1),600);
  batch_keys jsonb; batch_checked integer; batch_recorded integer; batch_reset integer;
  has_more boolean; last_bucket text; last_name text;
  live_digest bytea; live_documents bytea[]; unread_documents integer;
  current_lookup jsonb; error_code text;
begin
  begin
    select * into strict progress from private.home_media_observation where singleton for update nowait;
    if exists(select 1 from private.home_media_control where singleton and lease_until>now()) then
      return private.home_media_observation_progress('busy');
    end if;
    perform private.lock_home_listing_media_snapshot();
    perform private.home_media_lock_listing_inactivity();
  exception when lock_not_available then
    return private.home_media_observation_progress('busy');
  end;

  if progress.state in ('idle','complete') then
    progress.cursor_bucket:=null;
    progress.cursor_name:=null;
    progress.checked:=0;
    progress.total:=0;
    progress.recorded:=0;
    progress.reset_count:=0;
    progress.started_at:=clock_timestamp();
  end if;

  -- What is read here, and the list made from it, stay saved if the files below run
  -- out of time, so the next call has less to do.
  begin
    -- Estimate the total once per pass. Resume by key, including retained rows
    -- for missing Storage objects so their old timers can still be cleared.
    if progress.checked=0 and progress.total=0 then
      select count(*) into progress.total from (
        select o.bucket_id,o.name from storage.objects o where o.bucket_id in ('property-media','listing-videos')
        union
        select i.bucket,i.name from private.home_media_items i where i.source='unused_listing' and i.state='retained'
      ) keys;
    end if;
    select r.digest,r.documents,r.unread into live_digest,live_documents,unread_documents
      from private.home_media_read_references() r;
    current_lookup:=progress.reference_lookup;
    if unread_documents=0 and (current_lookup is null or live_digest is distinct from progress.reference_digest) then
      current_lookup:=private.home_media_reference_list(live_documents);
      update private.home_media_observation set reference_digest=live_digest,reference_lookup=current_lookup where singleton;
    end if;
  exception
    when query_canceled then error_code:='observation_timeout';
    when others then
      raise log 'Gary Home unused media observation failed with SQLSTATE %',sqlstate;
      error_code:='observation_failed';
  end;

  if error_code is null and unread_documents>0 then
    -- No file is checked until all content has been read.
    update private.home_media_observation set state='running',error=null,
      cursor_bucket=progress.cursor_bucket,cursor_name=progress.cursor_name,checked=progress.checked,total=progress.total,
      recorded=progress.recorded,reset_count=progress.reset_count,started_at=progress.started_at where singleton;
    return private.home_media_observation_progress();
  end if;

  if error_code is null then
    begin
      with storage_page as (
        select distinct o.bucket_id as bucket,o.name from storage.objects o
        where o.bucket_id in ('property-media','listing-videos')
          and (o.bucket_id,o.name)>(coalesce(progress.cursor_bucket,''),coalesce(progress.cursor_name,''))
        order by o.bucket_id,o.name limit batch_limit+1
      ), ledger_page as (
        select i.bucket,i.name from private.home_media_items i
        where i.source='unused_listing' and i.state='retained'
          and (i.bucket,i.name)>(coalesce(progress.cursor_bucket,''),coalesce(progress.cursor_name,''))
        order by i.bucket,i.name limit batch_limit+1
      ), page as materialized (
        select k.bucket,k.name from (select * from storage_page union select * from ledger_page) k
        order by k.bucket,k.name limit batch_limit+1
      ), batch as materialized (
        select p.bucket,p.name from page p order by p.bucket,p.name limit batch_limit
      )
      select coalesce((select jsonb_agg(to_jsonb(b)) from batch b),'[]'),(select count(*) from batch),
        (select count(*)>batch_limit from page),last.bucket,last.name
      into batch_keys,batch_checked,has_more,last_bucket,last_name
      from (values (true)) seed(one)
      left join lateral (select b.bucket,b.name from batch b order by b.bucket desc,b.name desc limit 1) last on true;

      batch_recorded:=0;
      batch_reset:=0;
      if batch_checked>0 then
        with batch as materialized (
          select * from jsonb_to_recordset(batch_keys) b(bucket text,name text)
        ), unused as materialized (
          select s.* from private.home_media_file_states_indexed(null,null,false,array(
            select o.id from batch b join storage.objects o on o.bucket_id=b.bucket and o.name=b.name
          ),current_lookup) s where s.reason in ('awaiting_observation','waiting','eligible')
        ), reset as (
          delete from private.home_media_items i using batch b
          where i.bucket=b.bucket and i.name=b.name and i.source='unused_listing' and i.state='retained'
            and not exists(select 1 from unused s where s.bucket=i.bucket and s.name=i.name)
          returning 1
        ), recorded as (
          insert into private.home_media_items(bucket,name,source,source_id,object_id,object_version,bytes,state,unreferenced_since,expires_at)
          select s.bucket,s.name,'unused_listing',s.listing_id,s.object_id,s.object_version,s.bytes,'retained',now(),now()+interval '96 hours'
          from unused s where s.reason='awaiting_observation'
          on conflict(bucket,name) do update set source='unused_listing',source_id=excluded.source_id,object_id=excluded.object_id,
            object_version=excluded.object_version,bytes=excluded.bytes,state='retained',hold_reason=null,upload_owner=null,
            upload_until=null,unreferenced_since=excluded.unreferenced_since,expires_at=excluded.expires_at,retry_after=null
          where home_media_items.source='unused_listing' and home_media_items.state='retained'
            or home_media_items.source='upload' and home_media_items.state in ('uploading','retained')
          returning 1
        )
        select (select count(*) from recorded),(select count(*) from reset) into batch_recorded,batch_reset;
      end if;

      update private.home_media_observation set state=case when has_more then 'running' else 'complete' end,
        cursor_bucket=coalesce(last_bucket,progress.cursor_bucket),cursor_name=coalesce(last_name,progress.cursor_name),
        checked=progress.checked+batch_checked,
        total=case when has_more then greatest(progress.total,progress.checked+batch_checked+1) else progress.checked+batch_checked end,
        recorded=progress.recorded+batch_recorded,reset_count=progress.reset_count+batch_reset,started_at=progress.started_at,
        last_successful_at=case when has_more then progress.last_successful_at else clock_timestamp() end,error=null
        where singleton;
    exception
      when query_canceled then error_code:='observation_timeout';
      when lock_not_available then return private.home_media_observation_progress('busy');
      when others then
        raise log 'Gary Home unused media observation failed with SQLSTATE %',sqlstate;
        error_code:='observation_failed';
    end;
  end if;

  if error_code is not null then
    update private.home_media_observation set state='failed',error=error_code,
      cursor_bucket=progress.cursor_bucket,cursor_name=progress.cursor_name,checked=progress.checked,total=progress.total,
      recorded=progress.recorded,reset_count=progress.reset_count,started_at=progress.started_at where singleton;
  end if;
  return private.home_media_observation_progress();
end;
$$;

create or replace function private.home_media_advance_observation(p_cycle bigint,p_checked integer,p_start boolean) returns jsonb
language plpgsql set search_path='' as $$
declare prior private.home_media_observation; result jsonb; batch_started timestamptz;
begin
  begin
    select * into strict prior from private.home_media_observation where singleton for update nowait;
  exception when lock_not_available then
    return private.home_media_observation_progress('busy');
  end;

  if prior.paused or p_cycle is not null and (p_cycle<>prior.cycle or p_checked<>prior.checked
    or p_start is distinct from (prior.state in ('idle','complete'))) then
    return private.home_media_observation_progress();
  end if;

  batch_started:=clock_timestamp();
  result:=private.home_media_observe_batch();
  if result->>'status'='busy' then return result; end if;
  update private.home_media_observation set
    cycle=prior.cycle+case when prior.state in ('idle','complete') then 1 else 0 end,
    elapsed_ms=case when prior.state in ('idle','complete') then 0 else coalesce(prior.elapsed_ms,0) end
      + round(extract(epoch from clock_timestamp()-batch_started)*1000)::bigint
    where singleton;
  return private.home_media_observation_progress();
end;
$$;

revoke all on function private.home_media_reference_rules(),private.home_media_reference_fingerprints(),
  private.home_media_reference_list(bytea[],jsonb),private.home_media_read_references(interval)
  from public,anon,authenticated,service_role;

-- Read everything once now, outside the eight-second limit.
do $$
begin
  perform private.home_media_read_references('5 minutes');
end;
$$;
analyze private.home_media_reference_memory;

-- The file behind this record was deleted from Storage outside the cleanup, which
-- only closes removals it started itself. It was counted as overdue every hour.
update private.home_media_items i set state='removed',removed_at=clock_timestamp(),hold_reason=null,
  object_id=null,object_version=null,upload_owner=null,upload_until=null,retry_after=null,restore_media=null
where i.id='ba16fdf5-5427-4073-9be0-b2f478fce609' and i.bucket='listing-videos' and i.state='review'
  and i.hold_reason='identity' and i.deletion_started_at is null
  and not exists(select 1 from storage.objects o where o.bucket_id=i.bucket and o.name=i.name);

commit;
