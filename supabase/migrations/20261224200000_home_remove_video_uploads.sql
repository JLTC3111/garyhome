begin;

-- Videos can no longer be uploaded, to a listing or to a portal guide. Saved videos
-- stay readable, staff can still remove them, and their cleanup is unchanged. The
-- upload reservation shared with photos is unchanged too: Storage refuses the file.
drop policy if exists listing_video_upload on storage.objects;
alter policy listing_video_upload_guard on storage.objects with check(bucket_id<>'listing-videos');
update storage.buckets set allowed_mime_types=array['application/pdf','image/gif','image/webp','image/png','image/apng','image/jpeg']
where id='portal-guides';

-- Correct the built-in guide for owners. Wording edited since then is left alone.
update public.portal_guides set
  summary_en=replace(summary_en,'Upload videos, animations and PDFs','Upload animations, screenshots and PDFs'),
  summary_vi=replace(summary_vi,'Tải video, hoạt ảnh và PDF','Tải hoạt ảnh, ảnh chụp màn hình và PDF'),
  body_en=replace(replace(body_en,'Upload MP4/WebM/MOV video, GIF/WebP/APNG animation','Upload a GIF/WebP/APNG animation'),
    'Add written steps or a transcript alongside videos for accessibility.','Add written steps for accessibility.'),
  body_vi=replace(body_vi,'Tải video MP4/WebM/MOV, hoạt ảnh GIF/WebP/APNG','Tải hoạt ảnh GIF/WebP/APNG')
where id='b24dd86a-aa2f-5ded-8b45-2afc0719e4fc';

commit;
