begin;

create table private.home_staff_invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email=lower(btrim(email)) and char_length(email)<=254),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  role text not null check (role in ('admin','manager','editor')),
  recipient_id uuid,
  created_by uuid not null,
  invited_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  verified_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  check (accepted_at is null or (revoked_at is null and recipient_id is not null and verified_at is not null))
);
create unique index home_staff_invitation_current on private.home_staff_invitations(email)
  where accepted_at is null and revoked_at is null;
create index home_staff_invitation_page on private.home_staff_invitations(created_at desc,id desc);
create index home_staff_invitation_recipient on private.home_staff_invitations(email,created_at desc,id desc);

create table private.home_staff_invitation_mail (
  id uuid primary key,
  invitation_id uuid not null references private.home_staff_invitations(id),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  method text not null check (method in ('invite','signup')),
  previous_provider_at timestamptz,
  completed_at timestamptz,
  outcome text not null default 'pending' check (outcome in ('pending','sent','failed'))
);
create index home_staff_invitation_mail_history on private.home_staff_invitation_mail(invitation_id,requested_at desc,id desc);
create index home_staff_invitation_mail_limit on private.home_staff_invitation_mail(requested_by,requested_at desc);
alter table private.home_staff_invitations enable row level security;
alter table private.home_staff_invitation_mail enable row level security;
revoke all on private.home_staff_invitations,private.home_staff_invitation_mail from public,anon,authenticated,service_role;

-- The same Home authority check serves live sessions and the stored inviter.
create function private.home_staff_role_for(actor uuid) returns text
language sql stable set search_path='' as $$
  select m.role from public.team_members m
  join auth.users u on u.id=m.user_id
  join public.staff_settings s on s.id='main'
  where m.user_id=actor and m.active and private.staff_identity_eligible(actor)
    and u.email_confirmed_at is not null and m.email=lower(u.email)
    and ((m.role='owner' and m.bootstrap_owner) or split_part(m.email,'@',2)=any(s.email_domains));
$$;
create or replace function private.staff_role() returns text
language sql stable security definer set search_path='' as $$
  select private.home_staff_role_for(auth.uid());
$$;

-- A missing recipient ID is possible only for a newly requested Auth invite.
-- Recover its binding after a lost response using the provider's invitation
-- timestamp and an actual Home mail attempt, never client metadata.
create function private.home_invitation_recipient(i private.home_staff_invitations) returns uuid
language sql stable set search_path='' as $$
  select u.id from auth.users u
  where u.id=coalesce(i.recipient_id,(
    select case when count(*)=1 then (array_agg(invited.id))[1] end
    from auth.users invited
    where invited.email=i.email and invited.invited_at>=i.created_at and exists (
      select 1 from private.home_staff_invitation_mail a where a.invitation_id=i.id and a.method='invite'
    )
  ))
    and lower(u.email)=i.email and u.deleted_at is null and not coalesce(u.is_anonymous,false)
    and (u.banned_until is null or u.banned_until<=now());
$$;

create function private.home_invitation_record(i private.home_staff_invitations) returns jsonb
language plpgsql stable set search_path='' as $$
declare last_attempt private.home_staff_invitation_mail;
  cooldown timestamptz;
  verified boolean := false;
  last_sent timestamptz;
  state text;
begin
  select * into last_attempt from private.home_staff_invitation_mail a
    where a.invitation_id=i.id order by a.requested_at desc,a.id desc limit 1;
  select max(a.completed_at) into last_sent from private.home_staff_invitation_mail a
    where a.invitation_id=i.id and a.outcome='sent';
  select a.expires_at into cooldown from private.home_staff_invitation_attempts a
    where a.email=i.email and a.expires_at>now();
  verified := coalesce(private.staff_identity_eligible(private.home_invitation_recipient(i)),false);
  state := case
    when i.accepted_at is not null then 'accepted'
    when i.revoked_at is not null then 'revoked'
    when i.expires_at<=now() then 'expired'
    when verified then 'verified'
    when last_attempt.outcome='failed' or (last_attempt.outcome='pending' and cooldown is null) then 'send_failed'
    when last_attempt.outcome='sent' then 'sent'
    else 'awaiting_verification'
  end;
  return jsonb_build_object('id',i.id,'email',i.email,'full_name',i.full_name,'role',i.role,
    'created_at',i.created_at,'expires_at',i.expires_at,'status',state,
    'verified',verified,'last_sent_at',last_sent,'retry_at',cooldown);
end;
$$;

create function private.manage_home_staff_invitations(
  p_action text,p_id uuid,p_email text,p_name text,p_role text,p_request uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  actor_rank integer := private.staff_rank(private.staff_role());
  email_key text := lower(btrim(p_email));
  i private.home_staff_invitations;
  target auth.users;
  target_id uuid;
  member public.team_members;
  prior private.home_staff_invitation_mail;
  latest jsonb;
  result jsonb;
  retry_at timestamptz;
  cursor_time timestamptz := 'infinity';
  method text;
  role_to_check text;
begin
  if actor is null or actor_rank<2 then raise exception 'Team management access required' using errcode='42501'; end if;
  if p_action='list' then
    if p_id is not null then
      select x.created_at into cursor_time from private.home_staff_invitations x where x.id=p_id;
    end if;
    select coalesce(jsonb_agg(private.home_invitation_record(page.invitation) order by page.created_at desc,page.id desc),'[]')
    into result from (
      select x as invitation,x.created_at,x.id from private.home_staff_invitations x
      left join public.team_members m on m.user_id=x.recipient_id
      where (x.created_at,x.id)<(cursor_time,coalesce(p_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'))
        and private.staff_rank(x.role)<actor_rank
        and private.staff_rank(m.role)<actor_rank and x.recipient_id is distinct from actor
      order by x.created_at desc,x.id desc limit 51
    ) page;
    return result;
  end if;
  if p_action is null or p_action not in ('inspect','send','renew','change_role','revoke') then
    raise exception 'Unknown invitation action' using errcode='22023';
  end if;

  if p_id is not null then
    select x.email into email_key from private.home_staff_invitations x where x.id=p_id;
    if not found then return jsonb_build_object('state','missing'); end if;
  end if;
  if email_key is null then raise exception 'Check the staff email' using errcode='23514'; end if;
  if p_action<>'inspect' then
    perform pg_advisory_xact_lock(hashtextextended(email_key,0));
    perform 1 from public.team_members where user_id=actor for share;
    perform 1 from auth.users where id=actor for share;
    actor_rank := private.staff_rank(private.staff_role());
    if actor_rank<2 then raise exception 'Team management access required' using errcode='42501'; end if;
  end if;
  if p_id is null then
    select x.* into i from private.home_staff_invitations x
      where x.email=email_key and x.accepted_at is null and x.revoked_at is null;
  else
    select x.* into i from private.home_staff_invitations x where x.id=p_id;
  end if;

  role_to_check := coalesce(i.role,p_role);
  target_id := private.find_staff_account(email_key,role_to_check);
  if p_role is not null and (private.staff_rank(p_role)<1 or private.staff_rank(p_role)>=actor_rank) then
    raise exception 'You can assign only lower roles' using errcode='42501';
  end if;
  if i.recipient_id=actor or exists(select 1 from public.team_members m
    where m.user_id=i.recipient_id and private.staff_rank(m.role)>=actor_rank) then
    raise exception 'You can manage only lower staff roles' using errcode='42501';
  end if;
  select * into target from auth.users u where u.id=target_id;
  select * into member from public.team_members m where m.user_id=target_id;
  if i.id is not null then latest := private.home_invitation_record(i); end if;
  if p_action<>'revoke' and exists(select 1 from auth.users u where lower(u.email)=email_key and u.id<>target_id) then
    return jsonb_build_object('state','identity_changed','invitation',latest);
  end if;
  if p_action='inspect' then
    return jsonb_build_object('state',case
      when member.user_id is not null then 'member'
      when i.id is not null then 'record'
      when target.email_confirmed_at is not null then 'verified'
      when target_id is not null then 'unverified'
      else 'new' end,'invitation',latest,
      'last_sent_at',case when target.email_confirmed_at is null then greatest(target.confirmation_sent_at,target.invited_at) end);
  end if;
  if p_action in ('change_role','revoke') then
    if p_id is null or i.id is null then return jsonb_build_object('state','missing'); end if;
    if i.accepted_at is not null or i.revoked_at is not null then
      return jsonb_build_object('state','closed','invitation',latest);
    end if;
    if p_action='revoke' then
      update private.home_staff_invitations set revoked_at=now(),revoked_by=actor where id=i.id returning * into i;
      perform private.append_studio_event('team','team.invitation_revoked',target_id,i.full_name,i.role);
    else
      if p_role is null then raise exception 'Choose a role' using errcode='23514'; end if;
      if i.expires_at<=now() then return jsonb_build_object('state','expired','invitation',latest); end if;
      if i.role<>p_role then
        update private.home_staff_invitations set role=p_role,invited_by=actor where id=i.id returning * into i;
        perform private.append_studio_event('team','team.invitation_role_changed',target_id,i.full_name,i.role,
          jsonb_build_object('from',latest->>'role','to',p_role));
      end if;
    end if;
    return jsonb_build_object('state','record','invitation',private.home_invitation_record(i));
  end if;

  if p_request is null then raise exception 'Missing invitation request ID' using errcode='23514'; end if;
  select * into prior from private.home_staff_invitation_mail a where a.id=p_request;
  if found then
    if prior.invitation_id is distinct from i.id or prior.requested_by<>actor then
      raise exception 'Invitation request does not match' using errcode='42501';
    end if;
    return jsonb_build_object('state','record','invitation',latest);
  end if;
  if member.user_id is not null then return jsonb_build_object('state','member','invitation',latest); end if;
  if i.id is not null and (i.accepted_at is not null or i.revoked_at is not null) then
    return jsonb_build_object('state','closed','invitation',latest);
  end if;
  if i.id is not null and i.recipient_id is not null and i.recipient_id is distinct from target_id then
    return jsonb_build_object('state','identity_changed','invitation',latest);
  end if;
  if target_id is not null and (target.deleted_at is not null or coalesce(target.is_anonymous,false) or target.banned_until>now()) then
    return jsonb_build_object('state','identity_changed','invitation',latest);
  end if;
  if p_action='renew' then
    if i.id is null or p_id is null then return jsonb_build_object('state','missing'); end if;
    if i.expires_at>now() then return jsonb_build_object('state','record','invitation',latest); end if;
    if target.email_confirmed_at is not null then
      update private.home_staff_invitations set expires_at=now()+interval '7 days',invited_by=actor
        where id=i.id returning * into i;
      perform private.append_studio_event('team','team.invitation_renewed',target_id,i.full_name,i.role);
      return jsonb_build_object('state','renewed','invitation',private.home_invitation_record(i));
    end if;
  else
    if i.id is not null and i.expires_at<=now() then return jsonb_build_object('state','expired','invitation',latest); end if;
    if target.email_confirmed_at is not null then
      return jsonb_build_object('state',case when i.id is null then 'verified' else 'record' end,'invitation',latest);
    end if;
    -- A second initial submission can reconcile the first request, but only a
    -- row-specific resend is allowed to send again.
    if i.id is not null and p_id is null then return jsonb_build_object('state','record','invitation',latest); end if;
    if i.id is null and (p_name is null or char_length(btrim(p_name)) not between 2 and 120) then
      raise exception 'Enter the staff name' using errcode='23514';
    end if;
    if i.id is not null and private.staff_rank(private.home_staff_role_for(i.invited_by))<=private.staff_rank(i.role) then
      return jsonb_build_object('state','authority_changed','invitation',latest);
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('home-invite-sender:'||actor::text,0));
  select min(a.requested_at)+interval '1 hour' into retry_at
    from private.home_staff_invitation_mail a where a.requested_by=actor and a.requested_at>now()-interval '1 hour'
    having count(*)>=15;
  if retry_at is not null then return jsonb_build_object('state','cooldown','retry_at',retry_at,'invitation',latest); end if;
  insert into private.home_staff_invitation_attempts as a(email,expires_at) values(email_key,now()+interval '90 seconds')
    on conflict(email) do update set expires_at=excluded.expires_at where a.expires_at<=now();
  if not found then
    select a.expires_at into retry_at from private.home_staff_invitation_attempts a where a.email=email_key;
    return jsonb_build_object('state','cooldown','retry_at',retry_at,'invitation',latest);
  end if;
  delete from private.home_staff_invitation_attempts
    where email in (select a.email from private.home_staff_invitation_attempts a where a.expires_at<=now()
      limit 20 for update skip locked);

  if i.id is null then
    insert into private.home_staff_invitations(email,full_name,role,recipient_id,created_by,invited_by,expires_at)
      values(email_key,btrim(p_name),p_role,target_id,actor,actor,now()+interval '7 days') returning * into i;
  elsif p_action='renew' then
    update private.home_staff_invitations set expires_at=now()+interval '7 days',invited_by=actor,recipient_id=coalesce(recipient_id,target_id)
      where id=i.id returning * into i;
    perform private.append_studio_event('team','team.invitation_renewed',target_id,i.full_name,i.role);
  elsif i.recipient_id is null and target_id is not null then
    update private.home_staff_invitations set recipient_id=target_id where id=i.id returning * into i;
  end if;
  method := case when target_id is null or target.invited_at is not null then 'invite' else 'signup' end;
  insert into private.home_staff_invitation_mail(id,invitation_id,requested_by,method,previous_provider_at)
    values(p_request,i.id,actor,method,greatest(target.confirmation_sent_at,target.invited_at));
  return jsonb_build_object('state','prepared','method',method,'invitation',private.home_invitation_record(i));
end;
$$;

create function private.finish_home_staff_invitation_mail(p_request uuid,p_ok boolean,p_user uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare attempt private.home_staff_invitation_mail;
  i private.home_staff_invitations;
  target auth.users;
  provider_at timestamptz;
  email_key text;
begin
  select * into attempt from private.home_staff_invitation_mail a where a.id=p_request;
  if not found then return null; end if;
  select x.email into email_key from private.home_staff_invitations x where x.id=attempt.invitation_id;
  perform pg_advisory_xact_lock(hashtextextended(email_key,0));
  select * into i from private.home_staff_invitations x where x.id=attempt.invitation_id for update;
  select * into attempt from private.home_staff_invitation_mail a where a.id=p_request for update;
  if attempt.outcome<>'pending' then
    return jsonb_build_object('sent',attempt.outcome='sent','invitation',private.home_invitation_record(i));
  end if;
  select * into target from auth.users u where u.id=coalesce(i.recipient_id,p_user,private.home_invitation_recipient(i))
    and lower(u.email)=i.email and u.deleted_at is null;
  if target.id is not null and i.recipient_id is null and target.invited_at>=i.created_at then
    update private.home_staff_invitations set recipient_id=target.id where id=i.id returning * into i;
  end if;
  provider_at := greatest(target.confirmation_sent_at,target.invited_at);
  -- Auth can return a neutral success if a signup was already verified.
  -- Confirm the attempt advanced Auth's timestamp before showing it as sent.
  p_ok := p_ok is true and provider_at is not null
    and (attempt.previous_provider_at is null or provider_at>attempt.previous_provider_at)
    and (p_user is null or target.id=p_user);
  update private.home_staff_invitation_mail set completed_at=now(),outcome=case when p_ok then 'sent' else 'failed' end
    where id=p_request;
  return jsonb_build_object('sent',p_ok,'invitation',private.home_invitation_record(i));
end;
$$;

create function private.home_staff_invitation_for_recipient(p_id uuid,p_accept boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid();
  account auth.users;
  i private.home_staff_invitations;
begin
  if actor is null or not private.staff_identity_eligible(actor) then
    if p_accept then raise exception 'Verified recipient required' using errcode='42501'; end if;
    return null;
  end if;
  select * into account from auth.users u where u.id=actor;
  if p_accept then
    perform pg_advisory_xact_lock(hashtextextended(lower(account.email),0));
    select x.* into i from private.home_staff_invitations x
      where x.id=p_id and x.email=lower(account.email) for update;
    if i.id is null or private.home_invitation_recipient(i) is distinct from actor then
      raise exception 'This invitation belongs to a different account' using errcode='42501';
    end if;
  else
    select x.* into i from private.home_staff_invitations x
      where x.email=lower(account.email) and private.home_invitation_recipient(x)=actor
      order by (x.accepted_at is null and x.revoked_at is null) desc,x.created_at desc,x.id desc limit 1;
    if i.id is null then return null; end if;
  end if;
  if i.accepted_at is not null then
    return case when private.staff_role() is not null then jsonb_build_object('state','accepted','role',i.role)
      else jsonb_build_object('state','ended') end;
  end if;
  if i.revoked_at is not null then return jsonb_build_object('state','revoked'); end if;
  if i.expires_at<=clock_timestamp() then return jsonb_build_object('state','expired'); end if;
  if p_accept then
    -- Serialize with invitation mutations and keep the authorizer's active
    -- membership and Auth identity stable through the access grant.
    perform 1 from public.team_members where user_id=i.invited_by for share;
    perform 1 from auth.users where id=i.invited_by for share;
    perform 1 from public.staff_settings where id='main' for share;
    select * into account from auth.users u where u.id=actor for update;
    if lower(account.email) is distinct from i.email or not private.staff_identity_eligible(actor) then
      raise exception 'Verified recipient required' using errcode='42501';
    end if;
  end if;
  if private.staff_rank(private.home_staff_role_for(i.invited_by))<=private.staff_rank(i.role)
    or not exists(select 1 from public.staff_settings s where s.id='main' and split_part(i.email,'@',2)=any(s.email_domains)) then
    return jsonb_build_object('state','authority_changed');
  end if;
  if exists(select 1 from public.team_members m where m.user_id=actor or m.email=i.email) then
    return jsonb_build_object('state','member');
  end if;
  if p_accept then
    if i.expires_at<=clock_timestamp() then return jsonb_build_object('state','expired'); end if;
    insert into public.team_members(user_id,email,display_name,role,active,assigned_by,password_change_reminder)
      values(actor,i.email,i.full_name,i.role,true,i.invited_by,false) on conflict do nothing;
    if not found then return jsonb_build_object('state','member'); end if;
    update private.home_staff_invitations set recipient_id=actor,verified_at=account.email_confirmed_at,accepted_at=now() where id=i.id;
    return jsonb_build_object('state','accepted','role',i.role);
  end if;
  return jsonb_build_object('state','ready','id',i.id,'role',i.role,
    'needs_password',account.invited_at is not null and coalesce(account.encrypted_password,'')='');
end;
$$;

create function public.manage_home_staff_invitations(
  p_action text,p_id uuid default null,p_email text default null,p_name text default null,p_role text default null,p_request uuid default null
) returns jsonb language sql security invoker set search_path='' as $$
  select private.manage_home_staff_invitations(p_action,p_id,p_email,p_name,p_role,p_request);
$$;
create function public.finish_home_staff_invitation_mail(p_request uuid,p_ok boolean,p_user uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
  select private.finish_home_staff_invitation_mail(p_request,p_ok,p_user);
$$;
create function public.home_staff_invitation_for_recipient(p_id uuid default null,p_accept boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select private.home_staff_invitation_for_recipient(p_id,p_accept);
$$;
revoke all on function private.home_staff_role_for(uuid),private.home_invitation_recipient(private.home_staff_invitations),
  private.home_invitation_record(private.home_staff_invitations) from public,anon,authenticated,service_role;
revoke all on function private.manage_home_staff_invitations(text,uuid,text,text,text,uuid),
  public.manage_home_staff_invitations(text,uuid,text,text,text,uuid),
  private.home_staff_invitation_for_recipient(uuid,boolean),public.home_staff_invitation_for_recipient(uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.manage_home_staff_invitations(text,uuid,text,text,text,uuid),
  public.manage_home_staff_invitations(text,uuid,text,text,text,uuid),
  private.home_staff_invitation_for_recipient(uuid,boolean),public.home_staff_invitation_for_recipient(uuid,boolean) to authenticated;
revoke all on function private.finish_home_staff_invitation_mail(uuid,boolean,uuid),
  public.finish_home_staff_invitation_mail(uuid,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function private.finish_home_staff_invitation_mail(uuid,boolean,uuid),
  public.finish_home_staff_invitation_mail(uuid,boolean,uuid) to service_role;

notify pgrst,'reload schema';
commit;
