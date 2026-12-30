begin;

-- Housing comments sent on Connect join the same staff list. Connect needs no email address, one word is
-- enough there, and its customers are not asked about publication: staff decide.
alter table public.feedback_submissions
 add column source text not null default 'home' check(source in ('home','connect')),
 -- Who helped the customer, as they wrote it on Connect. Only staff see this.
 add column representative text not null default '' check(char_length(representative)<=150),
 drop constraint feedback_submissions_name_check,
 drop constraint feedback_submissions_email_check,
 drop constraint feedback_submissions_message_check,
 add constraint feedback_submissions_name_check check(case when source='connect' then char_length(name)<=120 else char_length(btrim(name)) between 2 and 120 or kind<>'review' and name='' end),
 add constraint feedback_submissions_email_check check(char_length(email) between 3 and 254 and email like '%@%' or (source='connect' or kind<>'review') and email=''),
 add constraint feedback_submissions_message_check check(char_length(btrim(message)) between case when source='connect' then 1 else 10 end and 4000);

-- Connect already counts the stars of its own reviews, so the public average must be able to skip them here.
alter table public.feedback_public add column source text not null default 'home' check(source in ('home','connect'));

alter policy feedback_public_insert on public.feedback_public with check(
 (select private.is_editor()) and exists(select 1 from public.feedback_submissions s where s.id=feedback_public.id and s.status='approved' and (s.publish_consent or s.source='connect') and s.source=feedback_public.source and s.name=feedback_public.name and s.rating=feedback_public.rating and s.message=feedback_public.message and s.property_id is not distinct from feedback_public.property_id)
);
alter policy feedback_public_update on public.feedback_public with check(
 (select private.is_editor()) and exists(select 1 from public.feedback_submissions s where s.id=feedback_public.id and s.status='approved' and (s.publish_consent or s.source='connect') and s.source=feedback_public.source and s.name=feedback_public.name and s.rating=feedback_public.rating and s.message=feedback_public.message and s.property_id is not distinct from feedback_public.property_id)
);

-- Reviews sent on Gary Home still need the customer's permission. Who may call this stays as it is.
create or replace function public.moderate_feedback(submission_id uuid, decision text, reply text default '') returns void
language plpgsql security invoker set search_path='' as $$
declare s public.feedback_submissions;
begin
 if not coalesce(private.is_editor(),false) then raise exception 'Staff access required' using errcode='42501'; end if;
 if decision not in ('approved','declined') or char_length(reply)>2000 then raise exception 'Invalid review decision' using errcode='23514'; end if;
 select * into s from public.feedback_submissions where id=submission_id for update;
 if not found then raise exception 'Submission no longer exists' using errcode='P0002'; end if;
 if decision='approved' and not s.publish_consent and s.source<>'connect' then raise exception 'Publication permission was not given' using errcode='23514'; end if;
 update public.feedback_submissions set status=decision where id=submission_id;
 delete from public.feedback_public where id=submission_id;
 if decision='approved' then
  insert into public.feedback_public(id,source,name,rating,message,property_id,staff_reply) values(s.id,s.source,s.name,s.rating,s.message,s.property_id,btrim(coalesce(reply,'')));
 end if;
end;
$$;

notify pgrst,'reload schema';
commit;
