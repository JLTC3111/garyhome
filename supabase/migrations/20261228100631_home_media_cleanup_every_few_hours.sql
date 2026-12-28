begin;
set local lock_timeout='5s';

-- The media cleanup runs every six hours since 28 December 2026. Studio shows its
-- next run, which this function could only work out for a job that runs every hour.
create or replace function private.home_media_cleanup_policies() returns jsonb
language plpgsql set search_path='' as $$
declare
  ctrl private.home_media_control;
  cron_schedule text;
  cron_active boolean;
  cron_zone text:=current_setting('cron.timezone',true);
  checked_at timestamptz:=clock_timestamp();
  next_run timestamptz;
  parts text[];
  run_hours integer;
begin
  select * into strict ctrl from private.home_media_control where singleton;
  if to_regclass('cron.job') is not null then
    execute 'select schedule,active from cron.job where jobname=$1' into cron_schedule,cron_active
      using 'gary-home-media-expiry';
  end if;
  -- The operational job runs at a fixed minute, every hour or every few hours counted
  -- from midnight. Surface other expressions as configured and leave their next
  -- execution undetermined.
  parts:=regexp_match(cron_schedule,'^([0-5]?[0-9]) [*](?:/([1-9][0-9]?))? [*] [*] [*]$');
  run_hours:=coalesce(parts[2],'1')::integer;
  if cron_active and parts is not null and 24%run_hours=0
    and cron_zone in ('GMT','UTC','Etc/UTC','Etc/GMT') then
    next_run:=date_bin(make_interval(hours=>run_hours),checked_at-make_interval(mins=>parts[1]::integer),
      date_trunc('day',checked_at,'UTC'))+make_interval(hours=>run_hours,mins=>parts[1]::integer);
  end if;
  return jsonb_build_object(
    'checkedAt',checked_at,'masterEnabled',ctrl.permanent_enabled,
    'schedule',cron_schedule,'scheduleActive',coalesce(cron_active,false),
    'timeZone',cron_zone,'nextRunAt',next_run,
    'detached',jsonb_build_object('enabled',ctrl.detached_cleanup_enabled,'retentionHours',48),
    'referenced',jsonb_build_object('enabled',ctrl.listing_inactivity_enabled,'retentionHours',96));
end;
$$;

-- Changing any private.home_media_* function makes the cleanup forget what each
-- document mentions. Read it all again here, so the next run starts with a finished list.
do $$
declare known record;
begin
  select * into known from private.home_media_read_references('5 minutes');
  update private.home_media_observation set reference_digest=known.digest,
    reference_lookup=private.home_media_reference_list(known.documents)
    where singleton and reference_lookup is not null;
end;
$$;
analyze private.home_media_reference_memory;

commit;
