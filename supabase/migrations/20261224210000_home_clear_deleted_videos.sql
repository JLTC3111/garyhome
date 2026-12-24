begin;

-- Every video was deleted from Storage on 25 December 2026, and the site no longer has a
-- video player. Clear the saved links to those files. The empty video_url column stays,
-- because the listing, recovery and cleanup functions still name it.
update public.properties set video_url=null where video_url is not null;
delete from public.portal_guide_files where mime_type like 'video/%';

commit;
