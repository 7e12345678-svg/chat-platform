-- ============================================================
-- VIDEO STORIES
--
-- 1. stories.kind may be 'video' (the file path is in
--    image_path, like a photo) + duration_ms for the progress bar
-- 2. the private "stories" bucket takes videos up to 50 MB
--    (uploaded by the browser to a signed upload URL)
-- ============================================================

-- 1. kinds ------------------------------------------------------

alter table public.stories drop constraint if exists stories_kind_check;
alter table public.stories drop constraint if exists stories_check;
alter table public.stories drop constraint if exists stories_content_check;

alter table public.stories
  add constraint stories_kind_check check (kind in ('image', 'text', 'video'));

alter table public.stories
  add constraint stories_content_check check (
    (kind = 'text' and text is not null)
    or (kind in ('image', 'video') and image_path is not null)
  );

alter table public.stories
  add column if not exists duration_ms integer;

alter table public.stories drop constraint if exists stories_duration_ms_check;

alter table public.stories
  add constraint stories_duration_ms_check check (
    duration_ms is null or (kind = 'video' and duration_ms between 1 and 60000)
  );

-- 2. bucket -----------------------------------------------------

update storage.buckets
set file_size_limit = 52428800,
    allowed_mime_types = array[
      'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'video/mp4', 'video/webm', 'video/quicktime'
    ]
where id = 'stories';
