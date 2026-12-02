begin;

-- Preserve the existing 48-hour setting during upgrade. The master gate still
-- controls permanent removal, including explicit Owner operations.
alter table private.home_media_control add column detached_cleanup_enabled boolean not null default false;
update private.home_media_control set detached_cleanup_enabled=permanent_enabled where singleton;

create function private.home_media_cleanup_policies() returns jsonb
language plpgsql set search_path='' as $$
declare
  ctrl private.home_media_control;
  cron_schedule text;
  cron_active boolean;
  cron_zone text:=current_setting('cron.timezone',true);
  checked_at timestamptz:=clock_timestamp();
  next_run timestamptz;
  run_minute integer;
begin
  select * into strict ctrl from private.home_media_control where singleton;
  if to_regclass('cron.job') is not null then
    execute 'select schedule,active from cron.job where jobname=$1' into cron_schedule,cron_active
      using 'gary-home-media-expiry';
  end if;
  -- The operational job runs at a fixed minute each hour. Surface other
  -- expressions as configured and leave their next execution undetermined.
  if cron_active and cron_schedule ~ '^([0-5]?[0-9]) [*] [*] [*] [*]$'
    and cron_zone in ('GMT','UTC','Etc/UTC','Etc/GMT') then
    run_minute:=split_part(cron_schedule,' ',1)::integer;
    next_run:=date_trunc('hour',checked_at,'UTC')+make_interval(mins=>run_minute);
    if next_run<=checked_at then next_run:=next_run+interval '1 hour'; end if;
  end if;
  return jsonb_build_object(
    'checkedAt',checked_at,'masterEnabled',ctrl.permanent_enabled,
    'schedule',cron_schedule,'scheduleActive',coalesce(cron_active,false),
    'timeZone',cron_zone,'nextRunAt',next_run,
    'detached',jsonb_build_object('enabled',ctrl.detached_cleanup_enabled,'retentionHours',48),
    'referenced',jsonb_build_object('enabled',ctrl.listing_inactivity_enabled,'retentionHours',96));
end;
$$;

create function public.home_media_set_cleanup_policy(p_policy text,p_enabled boolean,p_confirm boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare policies jsonb;
begin
  perform private.require_home_photo_owner();
  if p_policy is null or p_policy not in ('detached','referenced') or p_enabled is null
    or (p_enabled and p_confirm is distinct from true) then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023';
  end if;

  perform 1 from private.home_media_control where singleton for update;
  if p_enabled then
    policies:=private.home_media_cleanup_policies();
    if policies->'masterEnabled' is distinct from 'true'::jsonb
      or policies->'scheduleActive' is distinct from 'true'::jsonb then
      raise exception 'listing_cleanup.policy_unavailable' using errcode='PT409';
    end if;
  end if;
  if p_policy='detached' then
    update private.home_media_control set detached_cleanup_enabled=p_enabled where singleton;
  else
    update private.home_media_control set listing_inactivity_enabled=p_enabled where singleton;
  end if;
  return private.home_media_cleanup_policies();
end;
$$;

-- Append the small scheduler read to the existing inventory snapshot. Keep the
-- established readiness, inventory, and File Trash behavior on the same RPC.
alter function public.home_media_dashboard(text,integer) set schema private;
create function public.home_media_dashboard(p_action text,p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path='' as $$
declare report jsonb;
begin
  perform private.require_home_photo_owner();
  report:=private.home_media_dashboard(p_action,p_offset);
  if p_action='overview' then
    return report||jsonb_build_object('cleanupPolicies',private.home_media_cleanup_policies());
  end if;
  return report;
end;
$$;

revoke all on function private.home_media_cleanup_policies(),private.home_media_dashboard(text,integer),
  public.home_media_dashboard(text,integer),public.home_media_set_cleanup_policy(text,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.home_media_dashboard(text,integer),public.home_media_set_cleanup_policy(text,boolean,boolean)
  to authenticated;

create or replace function public.home_media_claim(p_actor uuid default null,p_item uuid default null,p_expiry timestamptz default null) returns jsonb
language plpgsql security definer set search_path='' as $$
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
      select id,expires_at,replacement_key,replacement_sha256 from private.home_media_items m
      where (p_item is not null and id=p_item) or (p_item is null and (retry_after is null or retry_after<=now())
        and not exists(select 1 from private.home_media_review_holds h where h.bucket=m.bucket and h.name=m.name
          and not (h.reason='recovery_hold' and m.state in ('deleting','review') and m.deletion_started_at is not null
            and private.home_media_confirmed_recovery(m.id,m.expires_at,h.held_at)
            and not exists(select 1 from storage.objects o where o.bucket_id=m.bucket and o.name=m.name)))
        and not private.home_media_edit_referenced(m.bucket,m.name) and (
        (((state='trashed' and source<>'unused_listing' and (p_actor is not null or ctrl.detached_cleanup_enabled))
          or (source='unused_listing' and state='retained' and ctrl.listing_inactivity_enabled))
          and expires_at<=now() and attempts<4) or
        (state in ('deleting','review') and deletion_started_at is not null and (
          (state='deleting' and attempts<4 and (
            (source<>'unused_listing' and (p_actor is not null or ctrl.detached_cleanup_enabled))
            or (source='unused_listing' and ctrl.listing_inactivity_enabled and expires_at<=now())))
          or not exists(select 1 from storage.objects o where o.bucket_id=m.bucket and o.name=m.name)
        ))
      )) order by expires_at,id limit 20
    ) i
  ),'[]'::jsonb));
end;
$$;

create or replace function public.home_media_target(p_run uuid,p_id uuid,p_replacement_verified boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item private.home_media_items; job private.home_media_runs; present boolean; protection text; hold_time timestamptz;
begin
  select r.* into job from private.home_media_control c join private.home_media_runs r on r.id=c.lease
  where c.lease=p_run and c.lease_until>now() and c.permanent_enabled for share of c;
  if not found then
    raise exception 'listing_cleanup.forbidden' using errcode='42501'; end if;
  if job.actor is not null then
    perform set_config('request.jwt.claim.sub',job.actor::text,true);
    perform private.require_home_photo_owner();
  end if;
  perform private.lock_home_listing_media_snapshot();
  select * into item from private.home_media_items where id=p_id for update;
  if not found or item.retry_after>now() or item.upload_until>now()
    or (job.early_item is not null and (p_id<>job.early_item or item.expires_at is distinct from job.early_expiry
      or job.early_unused is distinct from (item.source='unused_listing')))
    then return null; end if;
  present:=exists(select 1 from storage.objects o where o.bucket_id=item.bucket and o.name=item.name);
  hold_time:=job.recovery_held_at;
  -- Reconcile only a previously authorized removal when the object is already
  -- absent. Scheduled runs never get permission to remove a held Storage key.
  if hold_time is null and not present and item.deletion_started_at is not null then
    select h.held_at into hold_time from private.home_media_review_holds h
    where h.bucket=item.bucket and h.name=item.name and h.reason='recovery_hold'
      and private.home_media_confirmed_recovery(item.id,item.expires_at,h.held_at);
  end if;
  if (hold_time is not null and not exists(select 1 from private.home_media_review_holds h
      where h.bucket=item.bucket and h.name=item.name and h.reason='recovery_hold' and h.held_at=hold_time))
    or exists(select 1 from private.home_media_review_holds h where h.bucket=item.bucket and h.name=item.name
      and (h.reason<>'recovery_hold' or h.held_at is distinct from hold_time))
    or private.home_media_edit_referenced(item.bucket,item.name)
    or private.home_media_provider_upload(item.bucket,item.name) then return null; end if;
  if item.state in ('deleting','review') and item.deletion_started_at is not null and not present then
    update private.home_media_items set state='deleting',deletion_run=p_run where id=p_id;
    update private.home_media_runs set attempted=attempted+1 where id=p_run;
    return jsonb_build_object('bucket',item.bucket,'name',item.name,'present',false);
  end if;
  -- A policy can be switched off between claim and a Storage deletion.
  -- An already absent object can still settle through the branch above.
  if job.actor is null and item.source<>'unused_listing'
    and not (select detached_cleanup_enabled from private.home_media_control where singleton)
    then return null; end if;
  if item.source='unused_listing' then
    if item.attempts>=4 or (job.early_unused and item.state<>'retained'
      and (job.recovery_held_at is null or item.state<>'deleting'))
      or (not job.early_unused and (item.state not in ('retained','deleting') or item.expires_at>now()
        or not (select listing_inactivity_enabled from private.home_media_control where singleton)))
      then return null; end if;
    perform private.home_media_lock_listing_inactivity();
    select r.reason into protection from private.home_media_classify_files(item.bucket,item.name,false,null,null,job.recovery_held_at) r;
    if protection is null or not (protection='eligible' or (job.early_unused and protection='waiting')
      or (protection='removing' and (not job.early_unused or job.recovery_held_at is not null))) then
      delete from private.home_media_items where id=p_id and state='retained';
      return null;
    end if;
  elsif (job.early_item is null and (item.state not in ('trashed','deleting')
      or (item.deletion_started_at is null and item.expires_at>now())))
    or (job.early_item is not null and item.state not in ('candidate','trashed')) or item.attempts>=4
    then return null; end if;
  if (item.source<>'unused_listing' and private.home_media_referenced(item.bucket,item.name,item.source='historical'))
    or not present
    or (present and not exists(select 1 from private.home_media_identity(item.bucket,item.name) o
      where o.id=item.object_id and o.version is not distinct from item.object_version
      and (item.source<>'historical' or btrim(coalesce(o.metadata->>'eTag',o.metadata->>'etag'),'"')=item.historical_review->>'etag')))
    or (item.source='rename' and (not exists(select 1 from private.home_media_identity('property-media',item.replacement_key) o
      where o.id=item.replacement_id and o.version is not distinct from item.replacement_version)
      or not exists(select 1 from public.properties p,unnest(p.images) u where private.home_photo_key(u,null)=item.replacement_key)))
  then
    update private.home_media_items set state='review',hold_reason='dependency_or_identity' where id=p_id;
    update private.home_media_runs set failed=failed+1 where id=p_run;
    return null;
  end if;
  if item.source='rename' and p_replacement_verified is not true then
    update private.home_media_items set attempts=attempts+1,retry_after=now()+interval '1 hour',
      state=case when attempts>=3 then 'review' else state end,hold_reason='replacement' where id=p_id;
    update private.home_media_runs set attempted=attempted+1,failed=failed+1 where id=p_run;
    return null;
  end if;
  update private.home_media_items set state='deleting',attempts=attempts+1,retry_after=now()+interval '1 hour',
    deletion_started_at=coalesce(deletion_started_at,clock_timestamp()),deletion_run=p_run where id=p_id;
  update private.home_media_runs set attempted=attempted+1 where id=p_run;
  return jsonb_build_object('bucket',item.bucket,'name',item.name,'present',present,
    'replacementKey',item.replacement_key,'replacementSha256',item.replacement_sha256);
end;
$$;

-- Scheduled diagnostics count only overdue files under policies the worker
-- can act on. Owner-triggered runs retain their existing overdue reporting.
create or replace function public.home_media_finish(p_run uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare scheduled boolean; ctrl private.home_media_control;
begin
  update private.home_media_control set lease=null,lease_until=null where lease=p_run;
  if found then update private.home_media_runs set finished_at=clock_timestamp() where id=p_run; end if;
  select r.actor is null into scheduled from private.home_media_runs r where id=p_run;
  select * into ctrl from private.home_media_control where singleton;
  return (select count(*)::integer from private.home_media_items i
    where (i.state in ('candidate','trashed','deleting','review')
      or (i.source='unused_listing' and i.state='retained' and ctrl.listing_inactivity_enabled))
      and (scheduled is not true or case when i.source='unused_listing' then ctrl.listing_inactivity_enabled
        else ctrl.detached_cleanup_enabled end)
      and i.expires_at<=now()
      and not exists(select 1 from private.home_media_review_holds h where h.bucket=i.bucket and h.name=i.name)
      and not private.home_media_edit_referenced(i.bucket,i.name));
end;
$$;

-- Keep managed unused files and listing-associated pending files in the 96-hour
-- view. Total Files remains the complete catalogue, including ordinary holds.
create or replace function private.home_media_file_page(p_offset integer,p_query text,p_preview boolean,p_filter text) returns jsonb
language sql stable set search_path='' as $$
  with catalogue as materialized (select * from private.home_media_file_catalogue()),
  matches as materialized (
    select * from catalogue r where (not p_preview or r.status in ('verified','removing') or r.status='awaiting' and r.listing_id is not null)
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
    'items',coalesce((select jsonb_agg((to_jsonb(p)-'priority')||
      case when p.reason='owner_hold' then jsonb_build_object('etag',btrim(coalesce(o.metadata->>'eTag',o.metadata->>'etag'),'"'))
        else '{}'::jsonb end order by p.priority desc,p.bucket,p.name)
      from lookahead p left join storage.objects o on p.reason='owner_hold' and o.id=p.object_id),'[]')-30,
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

notify pgrst,'reload schema';
commit;
