-- ============================================================
-- LOCATION MESSAGES
--
-- messages.location: { lat, lng, accuracy? } for a shared point
-- on the map. `content` keeps the preview ("📍 Location"), like
-- stickers and GIFs, so chat lists and push need no change.
-- ============================================================

alter table public.messages
  add column if not exists location jsonb;

alter table public.messages drop constraint if exists messages_location_check;

alter table public.messages
  add constraint messages_location_check check (
    location is null
    or (
      jsonb_typeof(location) = 'object'
      and jsonb_typeof(location -> 'lat') = 'number'
      and jsonb_typeof(location -> 'lng') = 'number'
      and (location ->> 'lat')::double precision between -90 and 90
      and (location ->> 'lng')::double precision between -180 and 180
    )
  );
