begin;

-- Staff-only inbox state lives beside the internal notes, which customers can
-- never read. It is maintained by the message trigger, not by the browser.
alter table public.enquiry_notes
 add column last_message text not null default '',
 add column last_sender text check(last_sender in ('guest','customer','team')),
 add column last_message_at timestamptz,
 add column unread_count integer not null default 0 check(unread_count>=0),
 add column waiting_since timestamptz,
 add column assigned_to uuid references auth.users(id) on delete set null,
 add column assigned_name text not null default '';
create index enquiry_notes_assigned_to_idx on public.enquiry_notes(assigned_to);

-- The name is a snapshot so history stays readable after a colleague leaves.
-- Guest and customer reads use explicit field lists and do not include it.
alter table public.enquiry_messages
 add column author_id uuid references auth.users(id) on delete set null,
 add column author_name text not null default '';
create index enquiry_messages_author_idx on public.enquiry_messages(author_id);

create function private.stamp_enquiry_message_author() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 new.author_id:=null;new.author_name:='';
 if new.sender='team' then
  new.author_id:=auth.uid();
  new.author_name:=coalesce((select t.display_name from public.team_members t where t.user_id=new.author_id),'');
 end if;
 return new;
end; $$;
revoke all on function private.stamp_enquiry_message_author() from public,anon,authenticated;
create trigger stamp_enquiry_message_author before insert on public.enquiry_messages
 for each row execute function private.stamp_enquiry_message_author();

create function private.track_staff_inbox() returns trigger
language plpgsql security definer set search_path='' as $$
declare started timestamptz;
begin
 -- The message itself notifies the customer. The status that follows from it
 -- must not add a second "enquiry updated" notification.
 perform set_config('gary_home.automatic_status','on',true);
 if new.sender='team' then
  -- Answering a customer who wrote again after closing reopens the enquiry. The
  -- customer's own message cannot: their updates stay limited to cancelling.
  update public.enquiries e set status='contacted' where e.id=new.enquiry_id and e.cancelled_at is null and (e.status='new'
   or e.status='closed' and exists(select 1 from public.enquiry_notes w where w.enquiry_id=e.id and w.waiting_since is not null));
  insert into public.enquiry_notes as n(enquiry_id,notes,read_at,read_by,last_message,last_sender,last_message_at,assigned_to,assigned_name)
  values(new.enquiry_id,'',now(),new.author_id,left(new.message,160),'team',new.created_at,new.author_id,new.author_name)
  on conflict on constraint enquiry_notes_pkey do update set
   read_at=coalesce(n.read_at,excluded.read_at),read_by=case when n.read_at is null then excluded.read_by else n.read_by end,
   last_message=excluded.last_message,last_sender='team',last_message_at=excluded.last_message_at,unread_count=0,waiting_since=null,
   assigned_name=case when n.assigned_to is null then excluded.assigned_name else n.assigned_name end,
   assigned_to=coalesce(n.assigned_to,excluded.assigned_to);
 else
  -- A customer who has never had a reply has waited since the first message.
  select case when exists(select 1 from public.enquiry_messages m where m.enquiry_id=e.id and m.sender='team')
   then new.created_at else e.created_at end into started from public.enquiries e where e.id=new.enquiry_id;
  insert into public.enquiry_notes as n(enquiry_id,notes,last_message,last_sender,last_message_at,unread_count,waiting_since)
  values(new.enquiry_id,'',left(new.message,160),new.sender,new.created_at,1,started)
  on conflict on constraint enquiry_notes_pkey do update set
   read_at=null,read_by=null,last_message=excluded.last_message,last_sender=excluded.last_sender,last_message_at=excluded.last_message_at,
   unread_count=n.unread_count+1,waiting_since=coalesce(n.waiting_since,excluded.waiting_since);
 end if;
 perform set_config('gary_home.automatic_status','off',true);
 return new;
end; $$;
revoke all on function private.track_staff_inbox() from public,anon,authenticated;
create trigger track_staff_inbox after insert on public.enquiry_messages
 for each row execute function private.track_staff_inbox();

-- Saving a conversation as closed settles it: a final "thanks" needs no answer.
-- This also fires when an already closed conversation is saved again.
create function private.settle_closed_enquiry() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.enquiry_notes set waiting_since=null where enquiry_id=new.id and waiting_since is not null;
 return new;
end; $$;
revoke all on function private.settle_closed_enquiry() from public,anon,authenticated;
create trigger settle_closed_enquiry after update of status on public.enquiries
 for each row when(new.status='closed') execute function private.settle_closed_enquiry();

-- Unchanged from the live chat migration except for the automatic-status guard.
create or replace function private.log_home_enquiry_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid; customer uuid; has_link boolean; event_kind text; ref text;
begin
 if tg_table_name='enquiries' then
  if tg_op='UPDATE' and current_setting('gary_home.automatic_status',true)='on' then return new;end if;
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

-- Reading also clears the counter.
create or replace function public.mark_enquiry_read(target_enquiry uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare property_code text; property_address text; result jsonb;
begin
 if not coalesce(private.is_editor(),false) then raise exception 'Staff access required' using errcode='42501'; end if;
 select p.listing_code,p.address into property_code,property_address from public.enquiries e
 left join public.properties p on p.id=e.property_id where e.id=target_enquiry;
 if not found then raise exception 'Enquiry no longer exists' using errcode='P0002'; end if;
 insert into public.enquiry_notes(enquiry_id,notes,read_at,read_by,property_code,property_address)
 values(target_enquiry,'',now(),auth.uid(),coalesce(property_code,''),coalesce(property_address,''))
 on conflict(enquiry_id) do update set
  read_at=coalesce(public.enquiry_notes.read_at,excluded.read_at),
  read_by=case when public.enquiry_notes.read_at is null then excluded.read_by else public.enquiry_notes.read_by end,
  unread_count=0,
  property_code=coalesce(nullif(public.enquiry_notes.property_code,''),excluded.property_code),
  property_address=coalesce(nullif(public.enquiry_notes.property_address,''),excluded.property_address)
 returning jsonb_build_object('read_at',enquiry_notes.read_at,'read_by',enquiry_notes.read_by,'unread_count',enquiry_notes.unread_count,'property_code',enquiry_notes.property_code,'property_address',enquiry_notes.property_address) into result;
 return result;
end;
$$;

-- Staff may take a conversation for themselves or release it; the owner is
-- always the caller, so nobody can be assigned work under another name.
create function public.claim_enquiry(target_enquiry uuid,claim boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare owner_id uuid; owner_name text:=''; result jsonb;
begin
 if not coalesce(private.is_editor(),false) then raise exception 'Staff access required' using errcode='42501'; end if;
 if claim is null then raise exception 'Invalid claim' using errcode='23514'; end if;
 if not exists(select 1 from public.enquiries e where e.id=target_enquiry) then raise exception 'Enquiry no longer exists' using errcode='P0002'; end if;
 if claim then
  owner_id:=auth.uid();
  owner_name:=coalesce((select t.display_name from public.team_members t where t.user_id=owner_id),'');
 end if;
 insert into public.enquiry_notes(enquiry_id,notes,assigned_to,assigned_name) values(target_enquiry,'',owner_id,owner_name)
 on conflict on constraint enquiry_notes_pkey do update set assigned_to=excluded.assigned_to,assigned_name=excluded.assigned_name
 returning jsonb_build_object('assigned_to',enquiry_notes.assigned_to,'assigned_name',enquiry_notes.assigned_name) into result;
 perform private.announce_staff_inbox();
 return result;
end; $$;
create function private.announce_staff_inbox() returns void
language plpgsql security definer set search_path='' as $$
begin
 if private.is_editor() then perform private.broadcast_home_chat('gary-home:support','queue');end if;
end; $$;
revoke all on function private.announce_staff_inbox() from public,anon,authenticated;
grant execute on function private.announce_staff_inbox() to authenticated;
revoke all on function public.claim_enquiry(uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_enquiry(uuid,boolean) to authenticated;

-- Summarise existing conversations without changing what staff already read.
insert into public.enquiry_notes as n(enquiry_id,notes,last_message,last_sender,last_message_at,waiting_since)
select l.enquiry_id,'',left(l.message,160),l.sender,l.created_at,
 case when l.sender='team' then null else (select coalesce(min(m.created_at),l.created_at) from public.enquiry_messages m
  where m.enquiry_id=l.enquiry_id and m.sender<>'team' and m.created_at>coalesce((select max(r.created_at) from public.enquiry_messages r
   where r.enquiry_id=l.enquiry_id and r.sender='team'),'-infinity')) end
from (select distinct on (enquiry_id) * from public.enquiry_messages order by enquiry_id,created_at desc,id desc) l
on conflict on constraint enquiry_notes_pkey do update set last_message=excluded.last_message,last_sender=excluded.last_sender,
 last_message_at=excluded.last_message_at,waiting_since=excluded.waiting_since;

notify pgrst,'reload schema';
commit;
