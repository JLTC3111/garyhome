begin;

-- Customers on Connect who ask for help, or who leave feedback and want a reply. Connect adds the rows
-- with the database owner's role. Staff can read them and change only the status and their own note.
create table public.help_requests (
 id uuid primary key,
 -- The number the customer keeps.
 reference text not null,
 kind text not null check(kind in ('help','reply')),
 name text not null,
 email text not null,
 phone text not null,
 message text not null,
 -- Only known when the customer also left feedback.
 services jsonb not null default '[]' check(jsonb_typeof(services)='array'),
 representative text not null default '',
 rating integer check(rating between 1 and 5),
 status text not null default 'new' check(status in ('new','in_progress','done')),
 staff_note text not null default '' check(char_length(staff_note)<=4000),
 updated_by_name text not null default '',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index help_requests_created_at_idx on public.help_requests(created_at desc);
alter table public.help_requests enable row level security;
revoke all on public.help_requests from public,anon,authenticated;
grant select,update(status,staff_note) on public.help_requests to authenticated;
create policy help_requests_staff_read on public.help_requests for select to authenticated using((select private.is_editor()));
create policy help_requests_staff_update on public.help_requests for update to authenticated using((select private.is_editor())) with check((select private.is_editor()));

create function private.note_help_request_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 new.updated_at:=now();
 new.updated_by_name:=coalesce((select display_name from public.team_members where user_id=auth.uid()),'');
 return new;
end;
$$;
revoke all on function private.note_help_request_change() from public,anon,authenticated;
create trigger note_help_request_change before update on public.help_requests for each row execute function private.note_help_request_change();

-- Staff notices for these requests.
alter table public.studio_notifications
 drop constraint studio_notifications_category_check,
 add constraint studio_notifications_category_check check(category in ('team','profile','enquiry','feedback','commission','landlord','help'));
alter policy studio_notifications_staff_read on public.studio_notifications using(
 (select private.is_editor()) and (
 category in ('enquiry','feedback','landlord','help') or category='commission' and (select private.can_order_properties()) or
 category in ('team','profile') and ((select private.staff_role())='owner' or actor_user_id=(select auth.uid()) or target_user_id=(select auth.uid()) or (select private.staff_rank(private.staff_role()))>=2 and private.staff_rank(target_role)<(select private.staff_rank(private.staff_role())))
 ));

-- Unchanged except for the new source.
create or replace function private.log_submission_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare event_category text; event_action text;
begin
 event_category:=case tg_table_name when 'enquiries' then 'enquiry' when 'feedback_submissions' then 'feedback' when 'property_assistance' then 'commission' when 'help_requests' then 'help' else null end;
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
create trigger notify_help_request after insert or update of status on public.help_requests for each row execute function private.log_submission_activity();

notify pgrst,'reload schema';
commit;
