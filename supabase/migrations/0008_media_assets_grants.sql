-- STREAM24 - Droits explicites sur les tables du mode diffusion image/GIF + playlist MP3.
-- Sans ces GRANT, le Worker (service_role) reçoit 42501 sur media_assets et stream_audio_tracks.

grant select, insert, update, delete on public.media_assets to authenticated;
grant all on public.media_assets to service_role;

grant select, insert, delete on public.stream_audio_tracks to authenticated;
grant all on public.stream_audio_tracks to service_role;
