begin;

-- Live chat accepts a short greeting while the existing contact form retains
-- its message-length requirement. Every initial message requires an email.
alter table public.enquiries add column live_chat boolean not null default false;
alter table public.enquiries drop constraint enquiries_message_check;
alter table public.enquiries add constraint enquiries_message_check check (
 char_length(btrim(message)) between (case when live_chat then 1 else 10 end) and 4000
);
grant select (live_chat) on public.enquiries to authenticated;

create function public.submit_home_chat(client_key text,verified_user uuid,details jsonb,link_digest text) returns uuid
language plpgsql security invoker set search_path='' as $$
declare accepted boolean; saved uuid;
begin
 if client_key is null or client_key !~ '^[0-9a-f]{64}$' or details is null or jsonb_typeof(details)<>'object'
  or (details->>'consent')::boolean is distinct from true or coalesce(char_length(btrim(details->>'message')),0) not between 1 and 2000
  or (verified_user is null and (link_digest is null or link_digest !~ '^[0-9a-f]{64}$'))
  or (verified_user is not null and link_digest is not null) then raise exception 'Invalid chat submission' using errcode='23514';end if;
 insert into private.public_intake_limits as q values('enquiry',client_key,now(),1)
 on conflict on constraint public_intake_limits_pkey do update set
  window_started=case when q.window_started<=now()-interval '10 minutes' then now() else q.window_started end,
  requests=case when q.window_started<=now()-interval '10 minutes' then 1 else q.requests+1 end
 where q.window_started<=now()-interval '10 minutes' or q.requests<5 returning true into accepted;
 if not coalesce(accepted,false) then return null;end if;
 delete from private.public_intake_limits where window_started<now()-interval '7 days';
 saved:=gen_random_uuid();
 insert into public.enquiries(id,user_id,name,email,phone,message,consent,guest_thread,live_chat)
 values(saved,verified_user,coalesce(nullif(btrim(details->>'name'),''),'GH-'||upper(left(replace(saved::text,'-',''),12))),
  details->>'email',coalesce(details->>'phone',''),btrim(details->>'message'),true,verified_user is null,true);
 if verified_user is null then insert into private.enquiry_guest_access(enquiry_id,key_digest) values(saved,link_digest);end if;
 return saved;
end; $$;
revoke all on function public.submit_home_chat(text,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.submit_home_chat(text,uuid,jsonb,text) to service_role;

-- Presence is a short lease for each staff browser tab. Visitors receive only
-- the aggregate status, and a revoked staff account cannot advertise online.
create table private.home_chat_presence (
 staff_id uuid not null references public.team_members(user_id) on delete cascade,
 session_id uuid not null,
 seen_at timestamptz not null,
 primary key(staff_id,session_id)
);
alter table private.home_chat_presence enable row level security;
revoke all on private.home_chat_presence from public,anon,authenticated;

-- Realtime is an invalidation transport. Durable writes remain successful if
-- the transport is unavailable, and no message, email or access key is sent.
create function private.broadcast_home_chat(topic text,event_name text) returns void
language plpgsql set search_path='' as $$
begin
 if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
  begin perform realtime.send('{}'::jsonb,event_name,topic,false);
  exception when others then null; end;
 end if;
end; $$;
revoke all on function private.broadcast_home_chat(text,text) from public,anon,authenticated;

create function private.home_chat_status() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('server_time',now(),'available_count',count(distinct p.staff_id),
  'available_until',max(p.seen_at)+interval '45 seconds',
  'within_hours',(now() at time zone 'Asia/Ho_Chi_Minh')::time>=time '09:00'
    and (now() at time zone 'Asia/Ho_Chi_Minh')::time<time '17:00')
 from private.home_chat_presence p where p.seen_at>now()-interval '45 seconds'
  and private.home_staff_role_for(p.staff_id) in ('owner','admin','manager','editor');
$$;
revoke all on function private.home_chat_status() from public,anon,authenticated;
grant execute on function private.home_chat_status() to service_role;
create function public.home_chat_status() returns jsonb language sql stable security invoker set search_path='' as $$
 select private.home_chat_status();
$$;
revoke all on function public.home_chat_status() from public,anon,authenticated;
grant execute on function public.home_chat_status() to service_role;

create function private.set_home_chat_presence(p_session uuid,p_available boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); prior timestamptz;
begin
 if actor is null or not private.is_editor() then raise exception 'Staff authentication required' using errcode='42501';end if;
 if p_session is null or p_available is null then raise exception 'Invalid presence' using errcode='23514';end if;
 select seen_at into prior from private.home_chat_presence where staff_id=actor and session_id=p_session;
 if p_available then
  insert into private.home_chat_presence(staff_id,session_id,seen_at) values(actor,p_session,clock_timestamp())
   on conflict(staff_id,session_id) do update set seen_at=excluded.seen_at;
  if prior is null or prior<=now()-interval '45 seconds' then perform private.broadcast_home_chat('gary-home:support','availability');end if;
 else
  delete from private.home_chat_presence where staff_id=actor and session_id=p_session;
  if found then perform private.broadcast_home_chat('gary-home:support','availability');end if;
 end if;
 delete from private.home_chat_presence where seen_at<now()-interval '1 day';
end; $$;
revoke all on function private.set_home_chat_presence(uuid,boolean) from public,anon,authenticated;
grant execute on function private.set_home_chat_presence(uuid,boolean) to authenticated;
create function public.set_home_chat_presence(p_session uuid,p_available boolean) returns void
language sql security invoker set search_path='' as $$ select private.set_home_chat_presence(p_session,p_available); $$;
revoke all on function public.set_home_chat_presence(uuid,boolean) from public,anon;
grant execute on function public.set_home_chat_presence(uuid,boolean) to authenticated;

-- Account holders and private-link guests use the same message history.
alter table public.enquiry_messages drop constraint enquiry_messages_sender_check;
alter table public.enquiry_messages add constraint enquiry_messages_sender_check check(sender in ('guest','customer','team'));
alter policy enquiry_messages_staff_reply on public.enquiry_messages with check (
 (select private.is_editor()) and sender='team' and exists(select 1 from public.enquiries e
  where e.id=enquiry_messages.enquiry_id and (e.guest_thread or e.user_id is not null))
);
create or replace function public.reply_to_guest_enquiry(target_enquiry uuid,reply_id uuid,reply_body text) returns void
language plpgsql security invoker set search_path='' as $$
begin
 if not private.is_editor() then raise exception 'Editor access required' using errcode='42501';end if;
 if not exists(select 1 from public.enquiries e where e.id=target_enquiry and (e.guest_thread or e.user_id is not null)) then
  raise exception 'Conversation not found' using errcode='P0002';
 end if;
 insert into public.enquiry_messages(enquiry_id,id,sender,message) values(target_enquiry,reply_id,'team',btrim(reply_body))
 on conflict(enquiry_id,id) do nothing;
 if not exists(select 1 from public.enquiry_messages m where m.enquiry_id=target_enquiry and m.id=reply_id and m.sender='team' and m.message=btrim(reply_body)) then
  raise exception 'This reply ID has already been used' using errcode='23514';
 end if;
end; $$;

-- A customer receives durable, unread activity for receipts, public updates
-- and team replies. Authenticated Realtime reads enforce current ownership.
create table public.enquiry_client_activity (
 id uuid primary key default gen_random_uuid(),
 enquiry_id uuid not null references public.enquiries(id) on delete cascade,
 user_id uuid references auth.users(id) on delete set null,
 kind text not null check(kind in ('received','updated','reply')),
 created_at timestamptz not null default now(),
 read_at timestamptz
);
create index enquiry_client_activity_timeline_idx on public.enquiry_client_activity(enquiry_id,created_at desc,id);
create index enquiry_client_activity_user_idx on public.enquiry_client_activity(user_id,created_at desc) where user_id is not null;
alter table public.enquiry_client_activity enable row level security;
revoke all on public.enquiry_client_activity from public,anon,authenticated;
grant select on public.enquiry_client_activity to authenticated,service_role;
grant update(read_at) on public.enquiry_client_activity to service_role;
create policy enquiry_client_activity_read_self on public.enquiry_client_activity for select to authenticated using (
 user_id=(select auth.uid()) and exists(select 1 from public.enquiries e where e.id=enquiry_client_activity.enquiry_id and e.user_id=(select auth.uid()))
);
do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(
  select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='enquiry_client_activity'
 ) then alter publication supabase_realtime add table public.enquiry_client_activity;end if;
end $$;

drop trigger notify_guest_enquiry_reply on public.enquiry_messages;
create function private.log_home_enquiry_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid; customer uuid; has_link boolean; event_kind text; ref text;
begin
 if tg_table_name='enquiries' then
  target:=new.id;customer:=new.user_id;has_link:=new.guest_thread;
  if tg_op='INSERT' then event_kind:='received';
  elsif (new.status,new.appointment_at,new.customer_update,new.cancelled_at) is distinct from
        (old.status,old.appointment_at,old.customer_update,old.cancelled_at) then
   event_kind:='updated';
   if new.status is not distinct from old.status then
    perform private.append_studio_event('enquiry','enquiry.updated',null,'GH-'||upper(left(replace(target::text,'-',''),12)),null,jsonb_build_object('record_id',target));
   end if;
  else return new;end if;
 else
  target:=new.enquiry_id;
  select e.user_id,e.guest_thread into customer,has_link from public.enquiries e where e.id=target;
  ref:='GH-'||upper(left(replace(target::text,'-',''),12));
  if new.sender='team' then
   event_kind:='reply';
   perform private.append_studio_event('enquiry','enquiry.team_replied',null,ref,null,jsonb_build_object('record_id',target));
  else
   perform private.append_studio_event('enquiry','enquiry.reply_received',null,ref,null,jsonb_build_object('record_id',target));
  end if;
 end if;
 if event_kind is not null and (customer is not null or has_link) then
  insert into public.enquiry_client_activity(enquiry_id,user_id,kind) values(target,customer,event_kind);
 end if;
 perform private.broadcast_home_chat('gary-home:enquiry:'||target::text,'changed');
 perform private.broadcast_home_chat('gary-home:support','queue');
 return new;
end; $$;
revoke all on function private.log_home_enquiry_event() from public,anon,authenticated;
create trigger notify_home_enquiry_activity after insert or update of status,appointment_at,customer_update,cancelled_at on public.enquiries
 for each row execute function private.log_home_enquiry_event();
create trigger notify_home_enquiry_message after insert on public.enquiry_messages
 for each row execute function private.log_home_enquiry_event();

create function private.home_client_activity(target uuid,mark_read boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 if mark_read then update public.enquiry_client_activity set read_at=now() where enquiry_id=target and read_at is null;end if;
 return jsonb_build_object('unread_count',(select count(*) from public.enquiry_client_activity where enquiry_id=target and read_at is null),
  'notifications',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id) from (
   select id,kind,created_at,read_at from public.enquiry_client_activity where enquiry_id=target order by created_at desc,id limit 30
  ) a),'[]'::jsonb));
end; $$;
revoke all on function private.home_client_activity(uuid,boolean) from public,anon,authenticated;
grant execute on function private.home_client_activity(uuid,boolean) to service_role;

-- Keep the enquiry intake quota and allow normal back-and-forth chat bursts
-- under a separate durable reply quota. Retrying a committed message ID is free.
alter table private.public_intake_limits drop constraint public_intake_limits_channel_check;
alter table private.public_intake_limits add constraint public_intake_limits_channel_check
 check(channel in ('enquiry','feedback','assistance','enquiry_reply','live_chat_reply'));
alter table private.public_intake_limits drop constraint public_intake_limits_requests_check;
alter table private.public_intake_limits add constraint public_intake_limits_requests_check
 check(requests between 1 and (case when channel='live_chat_reply' then 20 else 5 end));

create function private.record_live_enquiry_reply(target uuid,author_kind text,reply_id uuid,reply_body text,reply_key text) returns void
language plpgsql security invoker set search_path='' as $$
declare inserted uuid;accepted boolean;
begin
 if author_kind not in ('guest','customer') or (reply_id is null) is distinct from (reply_body is null) or (reply_body is not null and
  (char_length(btrim(reply_body)) not between 1 and 2000 or reply_key is null or reply_key !~ '^[0-9a-f]{64}$')) then
  raise exception 'Invalid conversation request' using errcode='23514';end if;
 if reply_id is null then return;end if;
 insert into public.enquiry_messages(enquiry_id,id,sender,message) values(target,reply_id,author_kind,btrim(reply_body))
 on conflict(enquiry_id,id) do nothing returning id into inserted;
 if inserted is not null then
  insert into private.public_intake_limits as q values('live_chat_reply',reply_key,now(),1)
  on conflict on constraint public_intake_limits_pkey do update set
   window_started=case when q.window_started<=now()-interval '1 minute' then now() else q.window_started end,
   requests=case when q.window_started<=now()-interval '1 minute' then 1 else q.requests+1 end
  where q.window_started<=now()-interval '1 minute' or q.requests<20 returning true into accepted;
  if not coalesce(accepted,false) then raise exception 'Reply quota exceeded' using errcode='GH429';end if;
 elsif not exists(select 1 from public.enquiry_messages m where m.enquiry_id=target and m.id=reply_id and m.sender=author_kind and m.message=btrim(reply_body)) then
  raise exception 'This reply ID has already been used' using errcode='23514';
 end if;
end; $$;
revoke all on function private.record_live_enquiry_reply(uuid,text,uuid,text,text) from public,anon,authenticated;
grant execute on function private.record_live_enquiry_reply(uuid,text,uuid,text,text) to service_role;

create function public.home_guest_conversation(link_digest text,reply_id uuid,reply_body text,mark_read boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;target uuid;
begin
 select a.enquiry_id into target from private.enquiry_guest_access a join public.enquiries e on e.id=a.enquiry_id
 where a.key_digest=link_digest and e.guest_thread and e.user_id is null;
 if target is null then return null;end if;
 perform private.record_live_enquiry_reply(target,'guest',reply_id,reply_body,link_digest);
 result:=public.guest_enquiry_conversation(link_digest,null,null);
 if result is null then return null;end if;
 return result||private.home_client_activity((result->'enquiry'->>'id')::uuid,mark_read);
end; $$;
revoke all on function public.home_guest_conversation(text,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.home_guest_conversation(text,uuid,text,boolean) to service_role;

create function public.home_account_conversation(verified_user uuid,target_enquiry uuid,reply_id uuid,reply_body text,reply_key text,mark_read boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if verified_user is null or not exists(select 1 from public.enquiries e where e.id=target_enquiry and e.user_id=verified_user) then return null;end if;
 perform private.record_live_enquiry_reply(target_enquiry,'customer',reply_id,reply_body,reply_key);
 select jsonb_build_object('enquiry',jsonb_build_object('id',e.id,'message',e.message,'kind',e.kind,'status',e.status,
  'created_at',e.created_at,'appointment_at',e.appointment_at,'cancelled_at',e.cancelled_at,'customer_update',e.customer_update),
  'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'sender',m.sender,'message',m.message,'created_at',m.created_at)
   order by m.created_at,m.id) from public.enquiry_messages m where m.enquiry_id=e.id),'[]'::jsonb))
 into result from public.enquiries e where e.id=target_enquiry and e.user_id=verified_user;
 return result||private.home_client_activity(target_enquiry,mark_read);
end; $$;
revoke all on function public.home_account_conversation(uuid,uuid,uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.home_account_conversation(uuid,uuid,uuid,text,text,boolean) to service_role;

-- The widget loads summaries in batches using verified account ownership or
-- the saved guest link digests. No account ID or email matching is trusted.
create function public.home_enquiry_summaries(verified_user uuid,link_digests text[]) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(summary) order by summary.last_activity_at desc,summary.id),'[]'::jsonb) from (
  select e.id,e.kind,e.status,e.live_chat,left(e.message,120) as subject,e.created_at,
   greatest(e.created_at,activity.latest_at,messages.latest_at) as last_activity_at,
   coalesce(activity.unread_count,0) as unread_count, activity.latest_kind
  from public.enquiries e
  left join lateral (select max(a.created_at) latest_at,count(*) filter(where a.read_at is null) unread_count,
   (array_agg(a.kind order by a.created_at desc,a.id))[1] latest_kind from public.enquiry_client_activity a where a.enquiry_id=e.id) activity on true
  left join lateral (select max(m.created_at) latest_at from public.enquiry_messages m where m.enquiry_id=e.id) messages on true
  where (verified_user is not null and e.user_id=verified_user) or (verified_user is null and e.guest_thread and e.user_id is null
   and exists(select 1 from private.enquiry_guest_access a where a.enquiry_id=e.id and a.key_digest=any(link_digests)))
 ) summary;
$$;
revoke all on function public.home_enquiry_summaries(uuid,text[]) from public,anon,authenticated;
grant execute on function public.home_enquiry_summaries(uuid,text[]) to service_role;

notify pgrst,'reload schema';
commit;
