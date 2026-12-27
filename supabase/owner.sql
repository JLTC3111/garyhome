-- Gary Home CMS owner setup, for the selected project's SQL Editor.
-- 1. Run setup.sql first.
-- 2. In Authentication > Users > Add user, create the owner's email/password user
--    and enable Auto Confirm User.
--    Choose your own password; do not share it with the agent.
-- 3. Paste this file into the same project's SQL Editor, replace owner@example.com
--    with that user's address, and run it. Never save the real address in this
--    file, because the repository is public.

begin;

do $$
declare
  owner_email constant text := lower('owner@example.com');
begin
  if not exists (
    select 1 from auth.users
    where lower(email) = owner_email
      and email_confirmed_at is not null
  ) then
    raise exception 'Create and confirm the Auth user % under Authentication > Users before running owner.sql.', owner_email;
  end if;

  insert into public.team_members (user_id, email, role, bootstrap_owner)
  select id, lower(email), 'owner', true
  from auth.users
  where lower(email) = owner_email
    and email_confirmed_at is not null
  on conflict (user_id) do update set role = excluded.role, email = excluded.email, bootstrap_owner = true;
end;
$$;

commit;

select m.role, u.email
from public.team_members m
join auth.users u on u.id = m.user_id
where m.bootstrap_owner;
