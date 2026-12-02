begin;

-- Pausing a cycle leaves its existing cursor, counters and evidence intact.
alter table private.home_media_observation
  add column paused boolean not null default false,
  add column elapsed_ms bigint;

create or replace function private.home_media_observation_progress(p_status text default null) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('status',coalesce(p_status,case when paused then 'paused' else state end),
    'cycle',cycle,'checked',checked,'total',total,'recorded',recorded,'reset',reset_count,
    'startedAt',started_at,'elapsedMs',elapsed_ms,'lastSuccessfulAt',last_successful_at,'error',error)
  from private.home_media_observation where singleton;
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
  result:=private.home_media_observe_batch(32);
  if result->>'status'='busy' then return result; end if;
  update private.home_media_observation set
    cycle=prior.cycle+case when prior.state in ('idle','complete') then 1 else 0 end,
    elapsed_ms=case when prior.state in ('idle','complete') then 0 else coalesce(prior.elapsed_ms,0) end
      + round(extract(epoch from clock_timestamp()-batch_started)*1000)::bigint
    where singleton;
  return private.home_media_observation_progress();
end;
$$;

create function public.home_media_set_observation_paused(p_cycle bigint,p_paused boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior private.home_media_observation;
begin
  perform private.require_home_photo_owner();
  if p_cycle is null or p_cycle<1 or p_paused is null then
    raise exception 'listing_cleanup.invalid_manifest' using errcode='22023';
  end if;

  -- Wait for the active batch to commit or roll back. The same lock gates both
  -- the manual and hourly entry points, which then see the saved pause.
  select * into strict prior from private.home_media_observation where singleton for update;
  if prior.cycle=p_cycle and prior.state in ('running','failed') and prior.paused is distinct from p_paused then
    update private.home_media_observation set paused=p_paused where singleton;
  end if;
  return private.home_media_observation_progress();
end;
$$;

revoke all on function public.home_media_set_observation_paused(bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.home_media_set_observation_paused(bigint,boolean) to authenticated;

notify pgrst,'reload schema';
commit;
