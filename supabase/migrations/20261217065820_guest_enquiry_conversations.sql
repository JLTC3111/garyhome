begin;

-- Guests retain the required email address and receive a private conversation.
-- Existing account and legacy guest rows keep their original ownership.
alter table public.enquiries add column guest_thread boolean not null default false;
alter table public.enquiries add constraint enquiries_guest_thread_owner_check check (not guest_thread or user_id is null);
grant select (guest_thread) on public.enquiries to authenticated;

-- Only a digest of the guest's random secret is stored. Studio never needs
-- access to the secret or its digest to respond to the conversation.
create table private.enquiry_guest_access (
 enquiry_id uuid primary key references public.enquiries(id) on delete cascade,
 key_digest text not null unique check(key_digest ~ '^[0-9a-f]{64}$')
);
alter table private.enquiry_guest_access enable row level security;
revoke all on private.enquiry_guest_access from public,anon,authenticated;
grant select,insert on private.enquiry_guest_access to service_role;

create table public.enquiry_messages (
 enquiry_id uuid not null references public.enquiries(id) on delete cascade,
 id uuid not null default gen_random_uuid(),
 sender text not null check(sender in ('guest','team')),
 message text not null check(char_length(btrim(message)) between 1 and 2000),
 created_at timestamptz not null default now(),
 primary key(enquiry_id,id)
);
create index enquiry_messages_timeline_idx on public.enquiry_messages(enquiry_id,created_at,id);
alter table public.enquiry_messages enable row level security;
revoke all on public.enquiry_messages from public,anon,authenticated;
grant select,insert on public.enquiry_messages to service_role;
grant select on public.enquiry_messages to authenticated;
grant insert(enquiry_id,id,sender,message) on public.enquiry_messages to authenticated;
create policy enquiry_messages_staff_read on public.enquiry_messages for select to authenticated
 using ((select private.is_editor()));
create policy enquiry_messages_staff_reply on public.enquiry_messages for insert to authenticated
 with check ((select private.is_editor()) and sender='team' and exists(
  select 1 from public.enquiries e where e.id=enquiry_messages.enquiry_id and e.guest_thread
 ));

-- Initial requests keep the existing shared quotas and validation boundary.
-- The link and the enquiry are inserted in the same transaction.
create or replace function public.submit_public_intake(channel text,client_key text,verified_user uuid,details jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare accepted boolean; saved uuid; property uuid; guest_digest text;
begin
 if channel is null or channel not in ('enquiry','feedback','assistance') or client_key is null or client_key !~ '^[a-f0-9]{64}$'
  or details is null or jsonb_typeof(details)<>'object' or (details->>'consent')::boolean is distinct from true then
  raise exception 'Invalid submission' using errcode='23514';
 end if;
 guest_digest:=details->>'guest_key_digest';
 if guest_digest is not null and (channel<>'enquiry' or verified_user is not null or guest_digest !~ '^[0-9a-f]{64}$') then
  raise exception 'Invalid guest conversation' using errcode='23514';
 end if;
 property:=nullif(details->>'property_id','')::uuid;
 if property is not null and not exists(select 1 from public.properties p where p.id=property and p.status='published' and p.listing_type='rent' and p.availability in ('available','on_request')) then
  raise exception 'Choose an available rental' using errcode='23514';
 end if;
 if channel='enquiry' and nullif(details->>'preferred_date','')::date < (now() at time zone 'UTC')::date then
  raise exception 'Choose a future viewing date' using errcode='23514';
 end if;
 if channel='assistance' and (details->>'helped_on')::date > (now() at time zone 'Asia/Ho_Chi_Minh')::date then
  raise exception 'Choose a valid assistance date' using errcode='23514';
 end if;
 insert into private.public_intake_limits as q values(channel,client_key,now(),1)
 on conflict on constraint public_intake_limits_pkey do update set
  window_started=case when q.window_started<=now()-interval '10 minutes' then now() else q.window_started end,
  requests=case when q.window_started<=now()-interval '10 minutes' then 1 else q.requests+1 end
 where q.window_started<=now()-interval '10 minutes' or q.requests<5
 returning true into accepted;
 if not coalesce(accepted,false) then return null;end if;
 delete from private.public_intake_limits q where q.window_started<now()-interval '7 days';
 if channel='enquiry' then
  saved:=gen_random_uuid();
  insert into public.enquiries(id,user_id,name,email,phone,message,property_id,preferred_date,kind,consent,guest_thread)
  values(saved,verified_user,
   case when guest_digest is not null then coalesce(nullif(btrim(details->>'name'),''),'GH-'||upper(left(replace(saved::text,'-',''),12))) else details->>'name' end,
   details->>'email',coalesce(details->>'phone',''),details->>'message',property,nullif(details->>'preferred_date','')::date,
   coalesce(details->>'kind','general'),true,guest_digest is not null);
  if guest_digest is not null then
   insert into private.enquiry_guest_access(enquiry_id,key_digest) values(saved,guest_digest);
  end if;
 elsif channel='feedback' then
  insert into public.feedback_submissions(user_id,name,email,rating,message,property_id,consent,publish_consent)
  values(verified_user,details->>'name',details->>'email',(details->>'rating')::integer,details->>'message',property,true,coalesce((details->>'publish_consent')::boolean,false)) returning id into saved;
 else
  insert into public.property_assistance(user_id,property_id,name,email,phone,helper_name,channel,helped_where,helped_on,helped_time,notes,consent)
  values(verified_user,property,details->>'name',details->>'email',coalesce(details->>'phone',''),details->>'helper_name',details->>'channel',details->>'helped_where',(details->>'helped_on')::date,nullif(details->>'helped_time','')::time,coalesce(details->>'notes',''),true) returning id into saved;
 end if;
 return saved;
end; $$;

-- A separate RPC also prevents a new application release from reporting a
-- working link against an older database that has not applied this migration.
create function public.submit_guest_enquiry(client_key text,details jsonb,link_digest text) returns uuid
language plpgsql security invoker set search_path='' as $$
begin
 if link_digest is null or link_digest !~ '^[0-9a-f]{64}$' or details is null or jsonb_typeof(details)<>'object' then
  raise exception 'Invalid guest conversation' using errcode='23514';
 end if;
 return public.submit_public_intake('enquiry',client_key,null,details||jsonb_build_object('guest_key_digest',link_digest));
end; $$;
revoke all on function public.submit_guest_enquiry(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.submit_guest_enquiry(text,jsonb,text) to service_role;

-- Conversation reads and replies require the digest and return an explicit
-- customer-visible projection. A reply ID makes retries safe and quotas apply
-- in the same transaction as a new message (including its notification).
alter table private.public_intake_limits drop constraint public_intake_limits_channel_check;
alter table private.public_intake_limits add constraint public_intake_limits_channel_check
 check(channel in ('enquiry','feedback','assistance','enquiry_reply'));

create function public.guest_enquiry_conversation(link_digest text,reply_id uuid default null,reply_body text default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare target uuid; inserted uuid; accepted boolean; conversation jsonb;
begin
 if link_digest is null or link_digest !~ '^[0-9a-f]{64}$'
  or (reply_id is null) is distinct from (reply_body is null)
  or (reply_body is not null and char_length(btrim(reply_body)) not between 1 and 2000) then
  raise exception 'Invalid guest conversation request' using errcode='23514';
 end if;
 select a.enquiry_id into target from private.enquiry_guest_access a join public.enquiries e on e.id=a.enquiry_id
 where a.key_digest=link_digest and e.guest_thread and e.user_id is null;
 if target is null then return null;end if;
 if reply_id is not null then
  insert into public.enquiry_messages(enquiry_id,id,sender,message) values(target,reply_id,'guest',btrim(reply_body))
   on conflict(enquiry_id,id) do nothing returning id into inserted;
  if inserted is not null then
   insert into private.public_intake_limits as q values('enquiry_reply',link_digest,now(),1)
   on conflict on constraint public_intake_limits_pkey do update set
    window_started=case when q.window_started<=now()-interval '10 minutes' then now() else q.window_started end,
    requests=case when q.window_started<=now()-interval '10 minutes' then 1 else q.requests+1 end
   where q.window_started<=now()-interval '10 minutes' or q.requests<5 returning true into accepted;
   if not coalesce(accepted,false) then raise exception 'Guest reply quota exceeded' using errcode='GH429';end if;
   delete from private.public_intake_limits q where q.window_started<now()-interval '7 days';
  elsif not exists(select 1 from public.enquiry_messages m where m.enquiry_id=target and m.id=reply_id and m.sender='guest' and m.message=btrim(reply_body)) then
   raise exception 'This reply ID has already been used' using errcode='23514';
  end if;
 end if;
 select jsonb_build_object('enquiry',jsonb_build_object('id',e.id,'message',e.message,'kind',e.kind,'status',e.status,
  'created_at',e.created_at,'appointment_at',e.appointment_at,'cancelled_at',e.cancelled_at),
  'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'sender',m.sender,'message',m.message,'created_at',m.created_at)
    order by m.created_at,m.id) from public.enquiry_messages m where m.enquiry_id=e.id),'[]'::jsonb))
 into conversation from public.enquiries e where e.id=target;
 return conversation;
end; $$;
revoke all on function public.guest_enquiry_conversation(text,uuid,text) from public,anon,authenticated;
grant execute on function public.guest_enquiry_conversation(text,uuid,text) to service_role;

create function public.reply_to_guest_enquiry(target_enquiry uuid,reply_id uuid,reply_body text) returns void
language plpgsql security invoker set search_path='' as $$
begin
 if not private.is_editor() then raise exception 'Editor access required' using errcode='42501';end if;
 if not exists(select 1 from public.enquiries e where e.id=target_enquiry and e.guest_thread) then
  raise exception 'Guest conversation not found' using errcode='P0002';
 end if;
 insert into public.enquiry_messages(enquiry_id,id,sender,message) values(target_enquiry,reply_id,'team',btrim(reply_body))
 on conflict(enquiry_id,id) do nothing;
 if not exists(select 1 from public.enquiry_messages m where m.enquiry_id=target_enquiry and m.id=reply_id and m.sender='team' and m.message=btrim(reply_body)) then
  raise exception 'This reply ID has already been used' using errcode='23514';
 end if;
end; $$;
revoke all on function public.reply_to_guest_enquiry(uuid,uuid,text) from public,anon;
grant execute on function public.reply_to_guest_enquiry(uuid,uuid,text) to authenticated;

-- Reuse Studio's notification feed without adding message contents or secrets.
create function private.log_guest_enquiry_reply() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform private.append_studio_event('enquiry','enquiry.reply_received',null,
  'GH-'||upper(left(replace(new.enquiry_id::text,'-',''),12)),null,jsonb_build_object('record_id',new.enquiry_id));
 return new;
end; $$;
revoke all on function private.log_guest_enquiry_reply() from public,anon,authenticated;
create trigger notify_guest_enquiry_reply after insert on public.enquiry_messages for each row
 when(new.sender='guest') execute function private.log_guest_enquiry_reply();

notify pgrst,'reload schema';
commit;
