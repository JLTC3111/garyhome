begin;

-- Serialize Home sends across server instances while Auth and email delivery
-- run outside the database transaction. The lease outlasts the HTTP deadline.
create table private.home_staff_invitation_attempts (
  email text primary key,
  expires_at timestamptz not null
);
alter table private.home_staff_invitation_attempts enable row level security;
revoke all on private.home_staff_invitation_attempts from public,anon,authenticated;

create function private.prepare_home_staff_invitation(target_email text, assigned_role text, reserve boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  normalized_email text := lower(btrim(target_email));
  target_id uuid;
  account_state text;
begin
  -- Reuse the Home role, allowed domain and protected account checks.
  target_id := private.find_staff_account(normalized_email,assigned_role);
  if target_id is not null then
    select case
      when u.email_confirmed_at is null and u.invited_at is not null then 'invitation_pending'
      when u.email_confirmed_at is null then 'unverified_login'
      when m.active then 'home_access_active'
      when m.user_id is not null then 'home_access_disabled'
      else 'existing_login'
    end into account_state
    from auth.users u left join public.team_members m on m.user_id=u.id
    where u.id=target_id and lower(u.email)=normalized_email;
    if found then return account_state; end if;
  end if;

  if reserve is not true then return 'missing'; end if;
  delete from private.home_staff_invitation_attempts where expires_at<=now();
  insert into private.home_staff_invitation_attempts(email,expires_at)
    values (normalized_email,now()+interval '1 minute')
    on conflict (email) do nothing;
  return case when found then 'send' else 'invitation_in_progress' end;
end;
$$;

create function public.prepare_home_staff_invitation(target_email text, assigned_role text, reserve boolean)
returns text language sql security invoker set search_path='' as $$
  select private.prepare_home_staff_invitation(target_email,assigned_role,reserve);
$$;
revoke all on function private.prepare_home_staff_invitation(text,text,boolean),
  public.prepare_home_staff_invitation(text,text,boolean) from public,anon,authenticated;
grant execute on function private.prepare_home_staff_invitation(text,text,boolean),
  public.prepare_home_staff_invitation(text,text,boolean) to authenticated;

notify pgrst,'reload schema';
commit;
