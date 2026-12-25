begin;

-- The feedback widget also takes bug reports and ideas about the website. They have no star rating,
-- need no name or email, and stay private: only a review can be approved and published.
alter table public.feedback_submissions
 add column kind text not null default 'review' check(kind in ('review','bug','idea')),
 -- The page the visitor was on, and for a bug also their browser and window size.
 add column page text not null default '' check(char_length(page)<=300 and (page='' or page ~ '^/(?![/\\])[^?#\s\\]*$')),
 add column device text not null default '' check(char_length(device)<=400),
 alter column rating drop not null,
 drop constraint feedback_submissions_name_check,
 drop constraint feedback_submissions_email_check,
 drop constraint feedback_submissions_status_check,
 add constraint feedback_submissions_name_check check(char_length(btrim(name)) between 2 and 120 or kind<>'review' and name=''),
 add constraint feedback_submissions_email_check check(char_length(email) between 3 and 254 and email like '%@%' or kind<>'review' and email=''),
 add constraint feedback_submissions_status_check check(case when kind='review' then status in ('pending','approved','declined') else status in ('pending','handled') end),
 add constraint feedback_submissions_review_check check((kind='review')=(rating is not null) and (kind='review' or not publish_consent));

-- Only the feedback branch changes. Permissions on the function stay as they are.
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
  insert into public.feedback_submissions(user_id,kind,name,email,rating,message,property_id,consent,publish_consent,page,device)
  values(verified_user,coalesce(details->>'kind','review'),coalesce(details->>'name',''),coalesce(details->>'email',''),(details->>'rating')::integer,details->>'message',property,true,
   coalesce((details->>'publish_consent')::boolean,false),coalesce(details->>'page',''),coalesce(details->>'device','')) returning id into saved;
 else
  insert into public.property_assistance(user_id,property_id,name,email,phone,helper_name,channel,helped_where,helped_on,helped_time,notes,consent)
  values(verified_user,property,details->>'name',details->>'email',coalesce(details->>'phone',''),details->>'helper_name',details->>'channel',details->>'helped_where',(details->>'helped_on')::date,nullif(details->>'helped_time','')::time,coalesce(details->>'notes',''),true) returning id into saved;
 end if;
 return saved;
end; $$;

notify pgrst,'reload schema';
commit;
