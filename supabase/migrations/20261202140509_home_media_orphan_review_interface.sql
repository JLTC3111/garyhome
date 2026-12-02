begin;

-- Check results describe usage at the time of the check. File Trash still
-- requires the original enrollment guard, custody evidence and backup checksum.
create table private.home_media_orphan_checks (
  bucket text not null check(bucket in ('property-media','listing-videos')),
  name text not null,
  object_id uuid not null,
  object_version text not null,
  etag text not null,
  bytes bigint not null,
  reason text not null,
  checked_at timestamptz not null,
  primary key(bucket,name)
);
alter table private.home_media_orphan_checks enable row level security;
revoke all on private.home_media_orphan_checks from public,anon,authenticated,service_role;

create function public.home_media_orphan_review(p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  sample jsonb; scanned_at timestamptz; result jsonb; checked_at timestamptz;
  needle text:=lower(left(btrim(coalesce(p_payload->>'query','')),120));
  filter_status text:=coalesce(p_payload->>'filter','all');
  skip integer;
  page_size integer:=case when p_action='manifest' then 1000 else 30 end;
begin
  perform private.require_home_photo_owner();

  if p_action in ('verify','hold','release','enroll') then
    result:=public.home_media_review(p_action,p_payload);
    if p_action='verify' and result->>'result' is not null
      and nullif(p_payload->>'version','') is not null and nullif(p_payload->>'etag','') is not null
      and p_payload->>'bytes' ~ '^[0-9]{1,12}$' then
      checked_at:=clock_timestamp();
      insert into private.home_media_orphan_checks(bucket,name,object_id,object_version,etag,bytes,reason,checked_at)
      values(p_payload->>'bucket',p_payload->>'key',(p_payload->>'objectId')::uuid,p_payload->>'version',
        p_payload->>'etag',(p_payload->>'bytes')::bigint,result->>'result',checked_at)
      on conflict(bucket,name) do update set object_id=excluded.object_id,object_version=excluded.object_version,
        etag=excluded.etag,bytes=excluded.bytes,reason=excluded.reason,checked_at=excluded.checked_at;
      return result||jsonb_build_object('checkedAt',checked_at);
    elsif p_action<>'verify' then
      delete from private.home_media_orphan_checks c where c.bucket=p_payload->>'bucket' and c.name=p_payload->>'key'
        and c.object_id::text=p_payload->>'objectId' and c.object_version=p_payload->>'version'
        and c.etag=p_payload->>'etag' and c.bytes::text=p_payload->>'bytes';
    end if;
    return result;
  end if;

  if p_action is null or p_action not in ('page','manifest') or filter_status not in ('all','unchecked','verified','attention')
    or coalesce(p_payload->>'offset','0') !~ '^[0-9]{1,6}$' then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023';
  end if;
  skip:=coalesce((p_payload->>'offset')::integer,0);
  select c.inventory_sample,c.last_scan_at into sample,scanned_at from private.home_media_control c where c.singleton;
  if jsonb_typeof(sample->'entries') is distinct from 'array' then
    return jsonb_build_object('available',false,'items','[]'::jsonb,'hasMore',false,'scannedAt',scanned_at);
  end if;

  -- Read the existing scan using exact-key joins. This does not take a new scan
  -- or repeat the dependency check on every file when the page or filter changes.
  with scan_entries as (
    select e.*,private.home_media_scope_id(e.bucket,e.name) as listing_id
    from jsonb_to_recordset(sample->'entries') e(bucket text,name text,reason text)
    where e.bucket in ('property-media','listing-videos')
  ), files as (
    select s.bucket,s.name,o.id as object_id,o.version,m.etag,m.bytes,m.filename,o.metadata->>'mimetype' as mime,
      p.listing_code,p.status listing_status,
      case
        when o.id is null or nullif(o.version,'') is null or nullif(m.etag,'') is null or m.bytes is null then 'identity'
        when i.id is not null then 'tracked'
        when s.reason in ('review','reference','filename_match','identity','video_review') then s.reason
        when s.listing_id is not null then 'scope_retention'
        when s.bucket='listing-videos' then 'video_review'
        else coalesce(c.reason,'potential')
      end as reason,c.reason as checked_reason,c.checked_at
    from scan_entries s
    left join private.home_media_review_holds h on h.bucket=s.bucket and h.name=s.name
    left join private.home_media_items i on i.bucket=s.bucket and i.name=s.name
    left join lateral private.home_media_identity(s.bucket,s.name) o on true
    cross join lateral (select
      btrim(coalesce(o.metadata->>'eTag',o.metadata->>'etag'),'"') as etag,
      case when o.metadata->>'size' ~ '^[0-9]{1,12}$' then (o.metadata->>'size')::bigint end as bytes,
      case when length(btrim(o.user_metadata->>'original_filename')) between 1 and 512
        and (o.user_metadata->>'original_filename') !~ '[/[:cntrl:]]'
        and strpos(o.user_metadata->>'original_filename',chr(92))=0
        then btrim(o.user_metadata->>'original_filename') else regexp_replace(s.name,'^.*/','') end as filename
    ) m
    left join public.properties p on p.id=coalesce(s.listing_id,case when i.source in ('listing','detached','unused_listing') then i.source_id end)
    left join private.home_media_orphan_checks c on c.bucket=s.bucket and c.name=s.name and c.object_id=o.id
      and c.object_version=o.version and c.etag=m.etag and c.bytes=m.bytes
    where (i.state is null or i.state not in ('trashed','deleting','removed'))
      and h.name is null
      and s.reason not in ('reference','scheduled','file_trash_test','upload','rename')
      and (s.listing_id is null or s.reason in ('review','identity','filename_match'))
      and (i.id is null or s.reason in ('review','identity','filename_match'))
      and coalesce(c.reason,'') not in ('owner_hold','recovery_hold','file_trash_test','upload','rename','tracked','scope_retention')
      and (needle='' or strpos(lower(concat_ws(' ',s.name,m.filename,p.listing_code)),needle)>0)
  ), matches as materialized (
    select f.*,case f.reason when 'potential' then 'unchecked' when 'evidence_required' then 'verified' else 'attention' end as status,
      (f.bucket='property-media' and nullif(f.version,'') is not null and nullif(f.etag,'') is not null and f.bytes is not null
        and f.reason in ('potential','evidence_required','reference','filename_match')) as checkable
    from files f
  ), page as materialized (
    select * from matches m where (filter_status='all' or m.status=filter_status)
      and (p_action<>'manifest' or m.checkable and m.status in ('unchecked','verified'))
    order by m.bucket,m.name limit (page_size+1) offset skip
  )
  select jsonb_build_object('available',true,'scannedAt',scanned_at,'hasMore',count(*)>page_size,
    'eligible',(select count(*) from matches m where m.checkable and m.status in ('unchecked','verified')
      and (filter_status='all' or m.status=filter_status)),
    'counts',(select jsonb_build_object('all',count(*),
      'unchecked',count(*) filter(where m.status='unchecked'),
      'verified',count(*) filter(where m.status='verified'),
      'attention',count(*) filter(where m.status='attention')) from matches m),
    'items',coalesce(jsonb_agg(jsonb_build_object(
        'bucket',r.bucket,'key',r.name,'filename',r.filename,'mime',r.mime,'bytes',r.bytes,
        'objectId',r.object_id,'version',r.version,'etag',r.etag,
        'listingCode',r.listing_code,'listingStatus',r.listing_status,'held',false,
        'reason',r.reason,'status',r.status,'checkable',r.checkable,
        'checkedAt',case when r.reason=r.checked_reason then r.checked_at end
      ) order by r.bucket,r.name),'[]'::jsonb)-page_size)
  into result from page r;
  return result;
end;
$$;

revoke all on function public.home_media_orphan_review(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.home_media_orphan_review(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
