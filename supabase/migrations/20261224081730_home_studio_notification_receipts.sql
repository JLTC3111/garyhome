begin;

create table public.studio_notification_item_reads (
 user_id uuid not null references auth.users(id) on delete cascade,
 notification_id uuid not null references public.studio_notifications(id) on delete cascade,
 primary key (user_id, notification_id)
);
create index studio_notification_item_reads_notification_idx on public.studio_notification_item_reads(notification_id);
alter table public.studio_notification_item_reads enable row level security;
revoke all on public.studio_notification_item_reads from public,anon,authenticated;
grant select,insert on public.studio_notification_item_reads to authenticated;

create policy studio_notification_item_reads_select_self on public.studio_notification_item_reads
 for select to authenticated using (user_id=(select auth.uid()) and (select private.is_editor()));
create policy studio_notification_item_reads_insert_self on public.studio_notification_item_reads
 for insert to authenticated with check (
  user_id=(select auth.uid()) and (select private.is_editor())
  and exists(select 1 from public.studio_notifications n where n.id=notification_id)
 );

create function public.mark_studio_notification_read(target_notification uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if not coalesce(private.is_editor(),false) then raise exception 'Staff access required' using errcode='42501'; end if;
 -- The existing notification RLS controls which IDs the caller can mark.
 insert into public.studio_notification_item_reads(user_id,notification_id)
 select auth.uid(),n.id from public.studio_notifications n where n.id=target_notification
 on conflict do nothing;
 return exists(select 1 from public.studio_notification_item_reads r
  join public.studio_notifications n on n.id=r.notification_id
  where r.user_id=auth.uid() and n.id=target_notification);
end;
$$;
revoke all on function public.mark_studio_notification_read(uuid) from public,anon,authenticated;
grant execute on function public.mark_studio_notification_read(uuid) to authenticated;

create or replace function public.get_studio_notifications(before_time timestamptz default null,before_id uuid default null,page_size integer default 30) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare viewer uuid := auth.uid(); seen timestamptz; items jsonb; unread bigint;
begin
 if not coalesce(private.is_editor(),false) then raise exception 'Staff access required' using errcode='42501'; end if;
 select last_seen_at into seen from public.staff_notification_reads where user_id=viewer;
 select count(*) into unread from public.studio_notifications n
 where (seen is null or n.created_at>seen)
  and not exists(select 1 from public.studio_notification_item_reads r where r.user_id=viewer and r.notification_id=n.id);
 select coalesce(jsonb_agg(to_jsonb(rows) order by rows.created_at desc,rows.id desc),'[]') into items
 from (
  select n.*,coalesce(p.avatar_path,'') as actor_avatar_path,p.avatar_bucket as actor_avatar_bucket,
   (seen is null or n.created_at>seen) and r.notification_id is null as unread
  from public.studio_notifications n
  left join public.staff_profiles p on p.user_id=n.actor_user_id
  left join public.studio_notification_item_reads r on r.user_id=viewer and r.notification_id=n.id
  where before_time is null or (n.created_at,n.id)<(before_time,before_id)
  order by n.created_at desc,n.id desc limit least(greatest(page_size,1),50)
 ) rows;
 return jsonb_build_object('items',items,'unread_count',unread);
end;
$$;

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
  event_action:=event_category||'.status_changed';
 end if;
 perform private.append_studio_event(event_category,event_action,null,'',null,jsonb_build_object('record_id',new.id,'status',new.status));
 return new;
end;
$$;

notify pgrst,'reload schema';
commit;
