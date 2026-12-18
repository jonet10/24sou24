-- STREAM24 - mode diffusion image/GIF + playlist MP3
-- Ajoute les médias audio/visuels et le mode de diffusion associé.

create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('image', 'audio')),
  r2_key text not null unique,
  title text not null check (char_length(title) between 1 and 200),
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  duration_seconds numeric(10, 2),
  status text not null default 'uploading'
    check (status in ('uploading', 'ready', 'failed', 'deleting')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists media_assets_user_kind_idx on public.media_assets (user_id, kind, created_at desc);

drop trigger if exists media_assets_updated_at on public.media_assets;
create trigger media_assets_updated_at before update on public.media_assets
for each row execute function public.set_updated_at();

alter table public.media_assets enable row level security;

drop policy if exists "media_assets_select_own" on public.media_assets;
create policy "media_assets_select_own" on public.media_assets
for select to authenticated
using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

drop policy if exists "media_assets_insert_own" on public.media_assets;
create policy "media_assets_insert_own" on public.media_assets
for insert to authenticated
with check (user_id = (select auth.uid()));

drop policy if exists "media_assets_update_own" on public.media_assets;
create policy "media_assets_update_own" on public.media_assets
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "media_assets_delete_own" on public.media_assets;
create policy "media_assets_delete_own" on public.media_assets
for delete to authenticated
using (user_id = (select auth.uid()));

alter table public.streams
  add column if not exists mode text not null default 'video'
    check (mode in ('video', 'audio_visual'));

alter table public.streams
  alter column video_id drop not null;

alter table public.streams
  add column if not exists visual_media_id uuid references public.media_assets(id) on delete restrict;

alter table public.streams
  drop constraint if exists streams_source_check;

alter table public.streams
  add constraint streams_source_check check (
    (mode = 'video' and video_id is not null and visual_media_id is null)
    or (mode = 'audio_visual' and video_id is null and visual_media_id is not null)
  );

create table if not exists public.stream_audio_tracks (
  id bigint generated always as identity primary key,
  stream_id uuid not null references public.streams(id) on delete cascade,
  media_asset_id uuid not null references public.media_assets(id) on delete restrict,
  position integer not null check (position >= 0),
  created_at timestamptz not null default now(),
  unique (stream_id, position)
);

create index if not exists stream_audio_tracks_stream_idx on public.stream_audio_tracks (stream_id, position);

alter table public.stream_audio_tracks enable row level security;

drop policy if exists "stream_audio_tracks_select_own" on public.stream_audio_tracks;
create policy "stream_audio_tracks_select_own" on public.stream_audio_tracks
for select to authenticated
using (
  exists (
    select 1 from public.streams s
    where s.id = stream_id and (s.user_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  )
);

drop policy if exists "stream_audio_tracks_insert_own" on public.stream_audio_tracks;
create policy "stream_audio_tracks_insert_own" on public.stream_audio_tracks
for insert to authenticated
with check (
  exists (
    select 1 from public.streams s
    where s.id = stream_id and s.user_id = (select auth.uid())
  )
);

drop policy if exists "stream_audio_tracks_delete_own" on public.stream_audio_tracks;
create policy "stream_audio_tracks_delete_own" on public.stream_audio_tracks
for delete to authenticated
using (
  exists (
    select 1 from public.streams s
    where s.id = stream_id and s.user_id = (select auth.uid())
  )
);
