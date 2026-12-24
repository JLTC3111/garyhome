begin;

-- Corrections to the staff inbox update, which is already applied. A message
-- sent after closing or cancelling starts a fresh wait.
create or replace function private.track_staff_inbox() returns trigger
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
  -- A customer who has never had a reply has waited since the first message,
  -- unless the enquiry was already settled by closing or cancelling it.
  select case when e.status='closed' or e.cancelled_at is not null
    or exists(select 1 from public.enquiry_messages m where m.enquiry_id=e.id and m.sender='team')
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

-- A customer who cancels their viewing is no longer waiting for an answer.
drop trigger settle_closed_enquiry on public.enquiries;
create trigger settle_closed_enquiry after update of status,cancelled_at on public.enquiries
 for each row when(new.status='closed' or (new.cancelled_at is not null and old.cancelled_at is null))
 execute function private.settle_closed_enquiry();

-- Unchanged except for the automatic-status guard: "Team replied" already covers the
-- status that follows from a reply.
create or replace function private.log_submission_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare event_category text; event_action text;
begin
 event_category:=case tg_table_name when 'enquiries' then 'enquiry' when 'feedback_submissions' then 'feedback' when 'property_assistance' then 'commission' else null end;
 if event_category is null then raise exception 'Unsupported activity source'; end if;
 if tg_op='INSERT' then
  event_action:=case when event_category='enquiry' and to_jsonb(new)->>'live_chat'='true'
   then 'enquiry.chat_started' else event_category||'.received' end;
 else
  if old.status is not distinct from new.status then return new; end if;
  if event_category='enquiry' and current_setting('gary_home.automatic_status',true)='on' then return new; end if;
  event_action:=event_category||'.status_changed';
 end if;
 perform private.append_studio_event(event_category,event_action,null,'',null,jsonb_build_object('record_id',new.id,'status',new.status));
 return new;
end;
$$;

-- Conversations settled before this update do not stay marked as waiting. One
-- with an unread message is left alone, because staff have not seen it yet.
update public.enquiry_notes n set waiting_since=null from public.enquiries e
where e.id=n.enquiry_id and n.waiting_since is not null and n.read_at is not null
 and (e.status='closed' or e.cancelled_at is not null);

notify pgrst,'reload schema';
commit;
