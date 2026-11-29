-- Droits explicites : selon le projet, les grants par défaut du schéma public absent.
-- RLS reste la protection principale pour `authenticated` ; `service_role` contourne la RLS
-- et sert uniquement au Worker pour les tables secrètes et l'administration.

grant select on public.profiles to authenticated;
grant all on public.profiles to service_role;

grant select, insert, update, delete on public.videos to authenticated;
grant all on public.videos to service_role;

grant select, insert, update, delete on public.youtube_channels to authenticated;
grant all on public.youtube_channels to service_role;

grant select, insert, update, delete on public.streams to authenticated;
grant all on public.streams to service_role;

grant select on public.usage_records to authenticated;
grant select on public.stream_logs to authenticated;

grant execute on function public.is_admin(uuid) to authenticated, service_role;
grant execute on function public.get_dashboard_stats() to authenticated;
