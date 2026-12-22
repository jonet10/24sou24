-- STREAM24 - mode diffusion playlist de vidéos muettes + playlist MP3.
-- Les vidéos s'enchaînent sans leur piste audio ; les MP3 jouent en boucle par-dessus.

create table if not exists public.stream_video_tracks (
  id bigint generated always as identity primary key,
  stream_id uuid not null references public.streams(id) on delete cascade,
  video_id uuid not null references public.videos(id) on delete restrict,
  position integer not null check (position >= 0),
  created_at timestamptz not null default now(),
  unique (stream_id, position)
);

create index if not exists stream_video_tracks_stream_idx on public.stream_video_tracks (stream_id, position);
create index if not exists stream_video_tracks_video_idx on public.stream_video_tracks (video_id);

alter table public.stream_video_tracks enable row level security;

drop policy if exists "stream_video_tracks_select_own" on public.stream_video_tracks;
create policy "stream_video_tracks_select_own" on public.stream_video_tracks
for select to authenticated
using (
  exists (
    select 1 from public.streams s
    where s.id = stream_id and (s.user_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
);

drop policy if exists "stream_video_tracks_insert_own" on public.stream_video_tracks;
create policy "stream_video_tracks_insert_own" on public.stream_video_tracks
for insert to authenticated
with check (
  exists (
    select 1 from public.streams s
    where s.id = stream_id and s.user_id = (select auth.uid())
  )
);

drop policy if exists "stream_video_tracks_delete_own" on public.stream_video_tracks;
create policy "stream_video_tracks_delete_own" on public.stream_video_tracks
for delete to authenticated
using (
  exists (
    select 1 from public.streams s
    where s.id = stream_id and s.user_id = (select auth.uid())
  )
);

grant select, insert, delete on public.stream_video_tracks to authenticated;
grant all on public.stream_video_tracks to service_role;

alter table public.streams drop constraint if exists streams_mode_check;
alter table public.streams add constraint streams_mode_check
  check (mode in ('video', 'audio_visual', 'video_playlist'));

alter table public.streams drop constraint if exists streams_source_check;
alter table public.streams add constraint streams_source_check check (
  (mode = 'video' and video_id is not null and visual_media_id is null)
  or (mode = 'audio_visual' and video_id is null and visual_media_id is not null)
  or (mode = 'video_playlist' and video_id is null and visual_media_id is null)
);
