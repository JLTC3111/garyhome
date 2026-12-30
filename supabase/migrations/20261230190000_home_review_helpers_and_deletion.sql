begin;
set local lock_timeout='5s';

-- Visitors see who helped the customer, as the customer wrote it on Connect. Staff see the name before they
-- publish. Reviews sent on Gary Home have no such name.
alter table public.feedback_public add column representative text not null default '' check(char_length(representative)<=150);

-- As with the rest of a review, staff can publish only what the customer wrote.
alter policy feedback_public_insert on public.feedback_public with check(
 (select private.is_editor()) and exists(select 1 from public.feedback_submissions s where s.id=feedback_public.id and s.status='approved' and (s.publish_consent or s.source='connect') and s.source=feedback_public.source and s.name=feedback_public.name and s.representative=feedback_public.representative and s.rating=feedback_public.rating and s.message=feedback_public.message and s.property_id is not distinct from feedback_public.property_id)
);
alter policy feedback_public_update on public.feedback_public with check(
 (select private.is_editor()) and exists(select 1 from public.feedback_submissions s where s.id=feedback_public.id and s.status='approved' and (s.publish_consent or s.source='connect') and s.source=feedback_public.source and s.name=feedback_public.name and s.representative=feedback_public.representative and s.rating=feedback_public.rating and s.message=feedback_public.message and s.property_id is not distinct from feedback_public.property_id)
);

-- As before, but the name goes with the review. Who may call this stays as it is.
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
  insert into public.feedback_public(id,source,name,representative,rating,message,property_id,staff_reply) values(s.id,s.source,s.name,s.representative,s.rating,s.message,s.property_id,btrim(coalesce(reply,'')));
 end if;
end;
$$;

-- Reviews name the staff who helped, so only an owner or an admin may delete one, as with enquiries.
-- Customers can still withdraw their own. The published copy goes with it.
alter policy feedback_delete on public.feedback_submissions using (user_id=(select auth.uid()) or (select private.is_staff_admin()));

-- Reviews that are already public.
update public.feedback_public p set representative=s.representative from public.feedback_submissions s where s.id=p.id and s.representative<>'';

notify pgrst,'reload schema';
commit;
