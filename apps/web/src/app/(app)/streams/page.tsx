'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { MAX_AUDIO_TRACKS, MAX_VIDEO_TRACKS, toVisibleStatus, type DesiredStatus, type ReportedStatus } from '@stream24/shared';
import {
  createStream,
  deleteStream,
  sendStreamCommand,
  WorkerApiError,
} from '@/lib/api';
import { ConfigError } from '@/components/ConfigError';
import { EmptyState, ErrorState, LoadingState } from '@/components/DataState';
import { StatusBadge } from '@/components/StatusBadge';
import { formatDateTime } from '@/lib/format';
import { getSupabase } from '@/lib/supabase';

interface StreamRow {
  id: string;
  name: string;
  mode: 'video' | 'audio_visual' | 'video_playlist';
  video_id: string | null;
  visual_media_id: string | null;
  channel_id: string;
  desired_status: DesiredStatus;
  reported_status: ReportedStatus;
  last_heartbeat_at: string | null;
  scheduled_at: string | null;
  status_reason: string | null;
  repeat_enabled: boolean;
  created_at: string;
}

interface Option {
  id: string;
  title: string;
}

export default function StreamsPage() {
  const [streams, setStreams] = useState<StreamRow[]>([]);
  const [videos, setVideos] = useState<Option[]>([]);
  const [images, setImages] = useState<Option[]>([]);
  const [audios, setAudios] = useState<Option[]>([]);
  const [channels, setChannels] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<'video' | 'audio_visual' | 'video_playlist'>('video');
  const [name, setName] = useState('');
  const [videoId, setVideoId] = useState('');
  const [videoIds, setVideoIds] = useState<string[]>([]);
  const [visualMediaId, setVisualMediaId] = useState('');
  const [audioMediaIds, setAudioMediaIds] = useState<string[]>([]);
  const [channelId, setChannelId] = useState('');
  const [streamKey, setStreamKey] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [repeatEnabled, setRepeatEnabled] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyStream, setBusyStream] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { client, configError: config } = getSupabase();
    if (!client) {
      setConfigError(config);
      setLoading(false);
      return;
    }

    const [streamsResult, videosResult, channelsResult, mediaResult] = await Promise.all([
      client
        .from('streams')
        .select(
          'id,name,mode,video_id,visual_media_id,channel_id,desired_status,reported_status,last_heartbeat_at,scheduled_at,status_reason,repeat_enabled,created_at',
        )
        .order('created_at', { ascending: false }),
      client.from('videos').select('id,title').is('deleted_at', null).eq('status', 'ready').order('title'),
      client.from('youtube_channels').select('id,title').eq('status', 'connected').order('title'),
      client
        .from('media_assets')
        .select('id,title,kind')
        .is('deleted_at', null)
        .eq('status', 'ready')
        .order('created_at', { ascending: false }),
    ]);

    if (streamsResult.error) setError(streamsResult.error.message);
    else setStreams((streamsResult.data ?? []) as StreamRow[]);
    if (videosResult.error) setError((current) => current ?? videosResult.error.message);
    else {
      const options = (videosResult.data ?? []) as Option[];
      setVideos(options);
      setVideoId((current) => current || options[0]?.id || '');
      setVideoIds((current) => (current.length > 0 ? current : options[0] ? [options[0].id] : []));
    }
    if (channelsResult.error) setError((current) => current ?? channelsResult.error.message);
    else {
      const options = (channelsResult.data ?? []) as Option[];
      setChannels(options);
      setChannelId((current) => current || options[0]?.id || '');
    }
    if (mediaResult.error) setError((current) => current ?? mediaResult.error.message);
    else {
      const media = (mediaResult.data ?? []) as Array<Option & { kind: 'image' | 'audio' }>;
      const imgs = media.filter((m) => m.kind === 'image');
      const auds = media.filter((m) => m.kind === 'audio');
      setImages(imgs);
      setAudios(auds);
      setVisualMediaId((current) => current || imgs[0]?.id || '');
      setAudioMediaIds((current) => (current.length > 0 ? current : auds[0] ? [auds[0].id] : []));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function toggleIn(current: string[], id: string, max: number, label: string): string[] {
    if (current.includes(id)) return current.filter((x) => x !== id);
    if (current.length >= max) {
      setError(`Maximum ${max} ${label} par diffusion.`);
      return current;
    }
    setError(null);
    return [...current, id];
  }

  function moveIn(current: string[], id: string, dir: -1 | 1): string[] {
    const idx = current.indexOf(id);
    if (idx < 0) return current;
    const next = idx + dir;
    if (next < 0 || next >= current.length) return current;
    const copy = [...current];
    [copy[idx], copy[next]] = [copy[next], copy[idx]];
    return copy;
  }

  function toggleAudio(id: string) {
    setAudioMediaIds((current) => toggleIn(current, id, MAX_AUDIO_TRACKS, 'MP3'));
  }

  function moveAudio(id: string, dir: -1 | 1) {
    setAudioMediaIds((current) => moveIn(current, id, dir));
  }

  function toggleVideo(id: string) {
    setVideoIds((current) => toggleIn(current, id, MAX_VIDEO_TRACKS, 'vidéos'));
  }

  function moveVideo(id: string, dir: -1 | 1) {
    setVideoIds((current) => moveIn(current, id, dir));
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);

    if (!name.trim() || !channelId || streamKey.trim().length < 10) {
      setError('Renseignez un nom, une chaîne connectée et une clé de diffusion valide.');
      return;
    }
    if (mode === 'video' && !videoId) {
      setError('Sélectionnez une vidéo prête.');
      return;
    }
    if (mode === 'audio_visual' && (!visualMediaId || audioMediaIds.length === 0)) {
      setError('Sélectionnez une image/GIF et au moins un MP3.');
      return;
    }
    if (mode === 'video_playlist' && (videoIds.length === 0 || audioMediaIds.length === 0)) {
      setError('Sélectionnez au moins une vidéo et au moins un MP3.');
      return;
    }
    if (audioMediaIds.length > MAX_AUDIO_TRACKS || videoIds.length > MAX_VIDEO_TRACKS) {
      setError(`Maximum ${MAX_VIDEO_TRACKS} vidéos et ${MAX_AUDIO_TRACKS} MP3 par diffusion.`);
      return;
    }

    setCreating(true);
    try {
      if (mode === 'audio_visual') {
        await createStream({
          mode: 'audio_visual',
          name: name.trim(),
          visualMediaId,
          audioMediaIds,
          channelId,
          streamKey: streamKey.trim(),
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          repeatEnabled,
        });
      } else if (mode === 'video_playlist') {
        await createStream({
          mode: 'video_playlist',
          name: name.trim(),
          videoIds,
          audioMediaIds,
          channelId,
          streamKey: streamKey.trim(),
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          repeatEnabled,
        });
      } else {
        await createStream({
          mode: 'video',
          name: name.trim(),
          videoId,
          channelId,
          streamKey: streamKey.trim(),
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          repeatEnabled,
        });
      }
      setName('');
      setStreamKey('');
      setScheduledAt('');
      setNotice('Diffusion créée. La clé de diffusion a été chiffrée et ne sera plus affichée.');
      await load();
    } catch (caught) {
      if (caught instanceof WorkerApiError && caught.code === 'CONFIG_MISSING') setConfigError(caught.message);
      else setError(caught instanceof Error ? caught.message : 'Création impossible.');
    } finally {
      setCreating(false);
    }
  }

  async function handleCommand(stream: StreamRow, action: 'start' | 'stop' | 'pause' | 'restart') {
    setBusyStream(stream.id);
    setNotice(null);
    setError(null);
    try {
      const result = await sendStreamCommand(stream.id, action);
      setNotice(result.note);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Commande impossible.');
    } finally {
      setBusyStream(null);
    }
  }

  async function handleDelete(stream: StreamRow) {
    if (!window.confirm(`Supprimer la diffusion « ${stream.name} » ?`)) return;
    setBusyStream(stream.id);
    try {
      await deleteStream(stream.id);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Suppression impossible.');
    } finally {
      setBusyStream(null);
    }
  }

  const videoTitles = new Map(videos.map((video) => [video.id, video.title]));
  const imageTitles = new Map(images.map((m) => [m.id, m.title]));
  const channelTitles = new Map(channels.map((channel) => [channel.id, channel.title]));
  const selectedAudios = audioMediaIds.map((id) => audios.find((a) => a.id === id)).filter(Boolean) as Option[];
  const selectedVideos = videoIds.map((id) => videos.find((v) => v.id === id)).filter(Boolean) as Option[];

  return (
    <div className="space-y-7">
      {configError && <ConfigError message={configError} />}
      {error && <ErrorState message={error} />}
      {notice && (
        <p role="status" className="rounded-xl border border-brand-500/40 bg-brand-500/10 p-3 text-sm text-brand-400">
          {notice}
        </p>
      )}

      <section aria-labelledby="create-stream" className="rounded-2xl border border-app-border bg-app-panel/70 p-6">
        <h2 id="create-stream" className="font-semibold">
          Nouvelle diffusion
        </h2>
        <p className="mt-1 text-sm text-app-muted">
          La clé de diffusion est chiffrée AES-GCM par le Worker. Elle ne sera jamais réaffichée ni journalisée.
        </p>

        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode('video')} className={`rounded-lg px-3 py-2 text-sm ${mode === 'video' ? 'bg-brand-500 text-white' : 'border border-app-border text-app-muted hover:bg-app-panel-2'}`}>Vidéo en boucle</button>
          <button type="button" onClick={() => setMode('audio_visual')} className={`rounded-lg px-3 py-2 text-sm ${mode === 'audio_visual' ? 'bg-brand-500 text-white' : 'border border-app-border text-app-muted hover:bg-app-panel-2'}`}>Image/GIF + MP3 (playlist)</button>
          <button type="button" onClick={() => setMode('video_playlist')} className={`rounded-lg px-3 py-2 text-sm ${mode === 'video_playlist' ? 'bg-brand-500 text-white' : 'border border-app-border text-app-muted hover:bg-app-panel-2'}`}>Playlist vidéos muettes + MP3</button>
        </div>

        {channels.length === 0 ? (
          <div className="mt-5 rounded-xl border border-warning-500/40 bg-warning-500/10 p-4 text-sm text-warning-500">
            Connectez d&apos;abord une chaîne YouTube.{' '}
            <Link href="/channels" className="underline">Gérer les chaînes</Link>
          </div>
        ) : mode === 'video' && videos.length === 0 ? (
          <div className="mt-5 rounded-xl border border-warning-500/40 bg-warning-500/10 p-4 text-sm text-warning-500">
            Il faut au moins une vidéo prête.{' '}
            <Link href="/videos" className="underline">Gérer les vidéos</Link>
          </div>
        ) : mode === 'audio_visual' && (images.length === 0 || audios.length === 0) ? (
          <div className="mt-5 rounded-xl border border-warning-500/40 bg-warning-500/10 p-4 text-sm text-warning-500">
            Il faut au moins une image/GIF prête et un MP3 prêt.{' '}
            <Link href="/media" className="underline">Gérer les médias</Link>
          </div>
        ) : mode === 'video_playlist' && (videos.length === 0 || audios.length === 0) ? (
          <div className="mt-5 rounded-xl border border-warning-500/40 bg-warning-500/10 p-4 text-sm text-warning-500">
            Il faut au moins une vidéo prête et un MP3 prêt.{' '}
            <Link href="/videos" className="underline">Gérer les vidéos</Link> ·{' '}
            <Link href="/media" className="underline">Gérer les médias</Link>
          </div>
        ) : (
          <form onSubmit={(event) => void handleCreate(event)} className="mt-5 grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="stream-name" className="block text-sm font-medium">Nom de la diffusion</label>
              <input id="stream-name" type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} placeholder="Ma diffusion en boucle" className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm focus:border-brand-400 focus:outline-none" />
            </div>

            {mode === 'video' ? (
              <div className="space-y-1.5">
                <label htmlFor="stream-video" className="block text-sm font-medium">Vidéo</label>
                <select id="stream-video" value={videoId} onChange={(event) => setVideoId(event.target.value)} className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm focus:border-brand-400 focus:outline-none">
                  {videos.map((video) => (<option key={video.id} value={video.id}>{video.title}</option>))}
                </select>
              </div>
            ) : mode === 'audio_visual' ? (
              <div className="space-y-1.5">
                <label htmlFor="stream-visual" className="block text-sm font-medium">Image ou GIF</label>
                <select id="stream-visual" value={visualMediaId} onChange={(event) => setVisualMediaId(event.target.value)} className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm focus:border-brand-400 focus:outline-none">
                  {images.map((img) => (<option key={img.id} value={img.id}>{img.title}</option>))}
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="block text-sm font-medium">Source vidéo</p>
                <p className="rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm text-app-muted">
                  Composez les deux playlists ci-dessous : vidéos muettes + MP3.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="stream-channel" className="block text-sm font-medium">Chaîne YouTube</label>
              <select id="stream-channel" value={channelId} onChange={(event) => setChannelId(event.target.value)} className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm focus:border-brand-400 focus:outline-none">
                {channels.map((channel) => (<option key={channel.id} value={channel.id}>{channel.title}</option>))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="stream-key" className="block text-sm font-medium">Clé de diffusion YouTube</label>
              <input id="stream-key" type="password" value={streamKey} onChange={(event) => setStreamKey(event.target.value)} autoComplete="off" placeholder="Clé copiée depuis YouTube Studio" className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm placeholder:text-app-muted/70 focus:border-brand-400 focus:outline-none" />
            </div>

            {mode === 'video_playlist' && (
              <div className="space-y-2 md:col-span-2">
                <p className="block text-sm font-medium">Playlist vidéos (muettes, ordre de lecture)</p>
                <div className="grid gap-2 md:grid-cols-2">
                  <div className="rounded-xl border border-app-border bg-app-bg/40 p-3">
                    <p className="mb-2 text-xs text-app-muted">Vidéos disponibles (cliquez pour ajouter)</p>
                    <ul className="max-h-48 space-y-1 overflow-auto">
                      {videos.map((v) => {
                        const selected = videoIds.includes(v.id);
                        return (
                          <li key={v.id}>
                            <button type="button" onClick={() => toggleVideo(v.id)} className={`w-full rounded-lg px-2 py-1.5 text-left text-sm ${selected ? 'bg-brand-500/20 text-brand-400' : 'hover:bg-app-panel-2'}`}>
                              {selected ? '✓ ' : '+ '}{v.title}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-app-border bg-app-bg/40 p-3">
                    <p className="mb-2 text-xs text-app-muted">Ordre sélectionné (joué en boucle)</p>
                    {selectedVideos.length === 0 ? (
                      <p className="text-sm text-app-muted">Aucune vidéo sélectionnée.</p>
                    ) : (
                      <ol className="max-h-48 space-y-1 overflow-auto">
                        {selectedVideos.map((v, idx) => (
                          <li key={v.id} className="flex items-center justify-between gap-2 rounded-lg bg-app-panel-2 px-2 py-1.5 text-sm">
                            <span className="truncate">{idx + 1}. {v.title}</span>
                            <span className="flex shrink-0 gap-1">
                              <button type="button" onClick={() => moveVideo(v.id, -1)} className="rounded border border-app-border px-1.5 text-xs" aria-label="Monter">↑</button>
                              <button type="button" onClick={() => moveVideo(v.id, 1)} className="rounded border border-app-border px-1.5 text-xs" aria-label="Descendre">↓</button>
                              <button type="button" onClick={() => toggleVideo(v.id)} className="rounded border border-live-500/40 px-1.5 text-xs text-live-500" aria-label="Retirer">×</button>
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </div>
              </div>
            )}

            {(mode === 'audio_visual' || mode === 'video_playlist') && (
              <div className="space-y-2 md:col-span-2">
                <p className="block text-sm font-medium">Playlist MP3 (ordre de lecture)</p>
                <div className="grid gap-2 md:grid-cols-2">
                  <div className="rounded-xl border border-app-border bg-app-bg/40 p-3">
                    <p className="mb-2 text-xs text-app-muted">Pistes disponibles (cliquez pour ajouter)</p>
                    <ul className="max-h-48 space-y-1 overflow-auto">
                      {audios.map((a) => {
                        const selected = audioMediaIds.includes(a.id);
                        return (
                          <li key={a.id}>
                            <button type="button" onClick={() => toggleAudio(a.id)} className={`w-full rounded-lg px-2 py-1.5 text-left text-sm ${selected ? 'bg-brand-500/20 text-brand-400' : 'hover:bg-app-panel-2'}`}>
                              {selected ? '✓ ' : '+ '}{a.title}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-app-border bg-app-bg/40 p-3">
                    <p className="mb-2 text-xs text-app-muted">Ordre sélectionné (joué en boucle)</p>
                    {selectedAudios.length === 0 ? (
                      <p className="text-sm text-app-muted">Aucune piste sélectionnée.</p>
                    ) : (
                      <ol className="max-h-48 space-y-1 overflow-auto">
                        {selectedAudios.map((a, idx) => (
                          <li key={a.id} className="flex items-center justify-between gap-2 rounded-lg bg-app-panel-2 px-2 py-1.5 text-sm">
                            <span className="truncate">{idx + 1}. {a.title}</span>
                            <span className="flex shrink-0 gap-1">
                              <button type="button" onClick={() => moveAudio(a.id, -1)} className="rounded border border-app-border px-1.5 text-xs" aria-label="Monter">↑</button>
                              <button type="button" onClick={() => moveAudio(a.id, 1)} className="rounded border border-app-border px-1.5 text-xs" aria-label="Descendre">↓</button>
                              <button type="button" onClick={() => toggleAudio(a.id)} className="rounded border border-live-500/40 px-1.5 text-xs text-live-500" aria-label="Retirer">×</button>
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="stream-schedule" className="block text-sm font-medium">Date de démarrage (optionnelle)</label>
              <input id="stream-schedule" type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm focus:border-brand-400 focus:outline-none" />
            </div>

            <label className="flex items-end gap-3 pb-2.5 text-sm">
              <input type="checkbox" checked={repeatEnabled} onChange={(event) => setRepeatEnabled(event.target.checked)} className="h-4 w-4 accent-[#6d5efc]" />
              Diffuser en boucle
            </label>

            <div className="md:col-span-2">
              {(mode === 'audio_visual' || mode === 'video_playlist') && (
                <p className="mb-3 text-xs text-app-muted">
                  {mode === 'video_playlist'
                    ? 'Mode playlist vidéos muettes + MP3 : FFmpeg ré-encode en temps réel en 720p (CPU). Limité à 2 lives simultanés pour protéger le serveur gratuit.'
                    : 'Mode audio+image : FFmpeg ré-encode en temps réel (CPU). Limité à 2 lives simultanés pour protéger le serveur gratuit.'}
                </p>
              )}
              <button type="submit" disabled={creating} className="rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60">
                {creating ? 'Création…' : 'Créer la diffusion'}
              </button>
            </div>
          </form>
        )}
      </section>

      {loading && <LoadingState label="Chargement des diffusions…" />}

      {!loading && streams.length === 0 && (
        <EmptyState title="Aucune diffusion" description="Créez une diffusion après avoir importé une vidéo, un pack image+MP3 ou une playlist vidéos muettes+MP3." />
      )}

      <ul className="space-y-3">
        {streams.map((stream) => {
          const busy = busyStream === stream.id;
          const visibleStatus = toVisibleStatus(stream.desired_status, stream.reported_status, stream.last_heartbeat_at);
          return (
            <li key={stream.id} className="rounded-2xl border border-app-border bg-app-panel/70 p-5">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{stream.name}</p>
                    <StatusBadge status={visibleStatus} />
                    <span className="rounded-full border border-app-border px-2 py-0.5 text-[11px] text-app-muted">
                      {stream.mode === 'audio_visual'
                        ? 'Image/GIF + MP3'
                        : stream.mode === 'video_playlist'
                          ? 'Playlist vidéos muettes + MP3'
                          : 'Vidéo'}
                    </span>
                  </div>
                  <p className="text-sm text-app-muted">
                    {stream.mode === 'audio_visual'
                      ? (imageTitles.get(stream.visual_media_id ?? '') ?? 'Image/GIF')
                      : stream.mode === 'video_playlist'
                        ? 'Playlist vidéos (muettes) + playlist MP3'
                        : (videoTitles.get(stream.video_id ?? '') ?? 'Vidéo')}{' '}
                    → {channelTitles.get(stream.channel_id) ?? 'Chaîne'}
                  </p>
                  <p className="text-xs text-app-muted">
                    Créée le {formatDateTime(stream.created_at)}
                    {stream.scheduled_at ? ` · Programmée : ${formatDateTime(stream.scheduled_at)}` : ''}
                    {stream.repeat_enabled ? ' · Boucle' : ' · Une fois'}
                  </p>
                  {stream.status_reason && <p className="text-xs text-app-muted">Dernier message : {stream.status_reason}</p>}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => void handleCommand(stream, 'start')} className="rounded-lg bg-success-500 px-3 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50">Démarrer</button>
                  <button type="button" disabled={busy || visibleStatus !== 'en_direct'} onClick={() => void handleCommand(stream, 'pause')} className="rounded-lg border border-warning-500/50 px-3 py-2 text-xs text-warning-500 hover:bg-warning-500/10 disabled:opacity-50">Pause</button>
                  <button type="button" disabled={busy || visibleStatus === 'en_attente' || visibleStatus === 'erreur'} onClick={() => void handleCommand(stream, 'restart')} className="rounded-lg border border-brand-500/50 px-3 py-2 text-xs text-brand-400 hover:bg-brand-500/10 disabled:opacity-50">Redémarrer</button>
                  <button type="button" disabled={busy} onClick={() => void handleCommand(stream, 'stop')} className="rounded-lg border border-app-border px-3 py-2 text-xs hover:bg-app-panel-2 disabled:opacity-50">Arrêter</button>
                  <button type="button" disabled={busy} onClick={() => void handleDelete(stream)} className="rounded-lg border border-live-500/40 px-3 py-2 text-xs text-live-500 hover:bg-live-500/10 disabled:opacity-50">Supprimer</button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
