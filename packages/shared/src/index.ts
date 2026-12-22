import { z } from 'zod';

/** Statut souhaité par l'utilisateur (commande). */
export const desiredStatusSchema = z.enum(['stopped', 'starting', 'live', 'paused', 'restarting']);
export type DesiredStatus = z.infer<typeof desiredStatusSchema>;

/** Statut réellement rapporté par le moteur FFmpeg du VPS. */
export const reportedStatusSchema = z.enum(['idle', 'starting', 'live', 'paused', 'stopped', 'error']);
export type ReportedStatus = z.infer<typeof reportedStatusSchema>;

/** Statut affiché à l'utilisateur : jamais « live » sans heartbeat frais. */
export const visibleStatusSchema = z.enum([
  'en_attente',
  'demarrage',
  'en_direct',
  'en_pause',
  'arrete',
  'erreur',
]);
export type VisibleStatus = z.infer<typeof visibleStatusSchema>;

export const HEARTBEAT_FRESH_MS = 30_000;

/**
 * Calcule le statut visible. `now` est injectable pour les tests.
 * Une commande « starting » sans heartbeat frais reste « demarrage ».
 */
export function toVisibleStatus(
  desired: DesiredStatus,
  reported: ReportedStatus,
  lastHeartbeatAt: string | null,
  now: number = Date.now(),
): VisibleStatus {
  const heartbeatAge = lastHeartbeatAt ? now - Date.parse(lastHeartbeatAt) : Number.POSITIVE_INFINITY;
  const fresh = Number.isFinite(heartbeatAge) && heartbeatAge >= 0 && heartbeatAge <= HEARTBEAT_FRESH_MS;

  if (reported === 'error') return 'erreur';
  if (desired === 'stopped') return reported === 'stopped' || reported === 'idle' ? 'arrete' : 'en_attente';
  if (!fresh) return desired === 'restarting' || reported === 'starting' ? 'demarrage' : 'en_attente';
  if (reported === 'live') return 'en_direct';
  if (reported === 'paused') return 'en_pause';
  if (reported === 'starting') return 'demarrage';
  if (reported === 'stopped' || reported === 'idle') return 'en_attente';
  return 'erreur';
}

export const VISIBLE_STATUS_LABELS: Record<VisibleStatus, string> = {
  en_attente: 'En attente',
  demarrage: 'Démarrage',
  en_direct: 'En direct',
  en_pause: 'En pause',
  arrete: 'Arrêté',
  erreur: 'Erreur',
};

export const ALLOWED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
  'video/mpeg',
] as const;

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/gif'] as const;
export const ALLOWED_AUDIO_MIME_TYPES = ['audio/mpeg', 'audio/mp3'] as const;

export const MAX_VIDEO_BYTES = 5 * 1024 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
export const MAX_AUDIO_TRACKS = 20;
export const MAX_VIDEO_TRACKS = 20;

export const signUpSchema = z.object({
  email: z.email(),
  password: z.string().min(12, '12 caractères minimum').max(128),
  fullName: z.string().trim().min(2).max(80).optional(),
});

export const signInSchema = z.object({
  email: z.email(),
  password: z.string().min(1).max(128),
});

export const videoInitSchema = z.object({
  title: z.string().trim().min(1).max(200),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().min(1).max(100),
  sizeBytes: z.number().int().positive(),
  // Obligatoire pour vérifier le débit moyen avant d'autoriser l'import.
  durationSeconds: z.number().positive().max(86400),
});

export const mediaAssetKindSchema = z.enum(['image', 'audio']);
export type MediaAssetKind = z.infer<typeof mediaAssetKindSchema>;

export const mediaAssetInitSchema = z.object({
  kind: mediaAssetKindSchema,
  title: z.string().trim().min(1).max(200),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().min(1).max(100),
  sizeBytes: z.number().int().positive(),
  durationSeconds: z.number().positive().max(86400).optional(),
});

export const createVideoStreamSchema = z.object({
  mode: z.literal('video').default('video'),
  name: z.string().trim().min(1).max(200),
  videoId: z.uuid(),
  channelId: z.uuid(),
  scheduledAt: z.iso.datetime().optional().nullable(),
  repeatEnabled: z.boolean().default(true),
  streamKey: z.string().trim().min(10).max(255),
});

export const createAudioVisualStreamSchema = z.object({
  mode: z.literal('audio_visual'),
  name: z.string().trim().min(1).max(200),
  visualMediaId: z.uuid(),
  audioMediaIds: z.array(z.uuid()).min(1).max(MAX_AUDIO_TRACKS),
  channelId: z.uuid(),
  scheduledAt: z.iso.datetime().optional().nullable(),
  repeatEnabled: z.boolean().default(true),
  streamKey: z.string().trim().min(10).max(255),
});

export const createVideoPlaylistStreamSchema = z.object({
  mode: z.literal('video_playlist'),
  name: z.string().trim().min(1).max(200),
  videoIds: z.array(z.uuid()).min(1).max(MAX_VIDEO_TRACKS),
  audioMediaIds: z.array(z.uuid()).min(1).max(MAX_AUDIO_TRACKS),
  channelId: z.uuid(),
  scheduledAt: z.iso.datetime().optional().nullable(),
  repeatEnabled: z.boolean().default(true),
  streamKey: z.string().trim().min(10).max(255),
});

const createStreamSchemaBase = z.discriminatedUnion('mode', [
  createVideoStreamSchema,
  createAudioVisualStreamSchema,
  createVideoPlaylistStreamSchema,
]);

export const createStreamSchema = z.preprocess((value) => {
  if (value && typeof value === 'object' && !('mode' in (value as Record<string, unknown>))) {
    return { ...(value as Record<string, unknown>), mode: 'video' };
  }
  return value;
}, createStreamSchemaBase);

export const streamCommandSchema = z.object({
  action: z.enum(['start', 'stop', 'pause', 'restart']),
});



/**
 * Débit moyen maximal d'une vidéo source, calibré pour 10 diffusions 24/7 sur
 * l'offre Oracle Always Free (10 To/mois de trafic sortant).
 */
export const MAX_VIDEO_BITRATE_KBPS = 2500;

/** Estime le débit moyen en kbit/s à partir de la taille et de la durée du fichier. */
export function estimateBitrateKbps(sizeBytes: number, durationSeconds: number): number {
  if (!Number.isFinite(sizeBytes) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  return (sizeBytes * 8) / durationSeconds / 1000;
}

export type StreamCommand = z.infer<typeof streamCommandSchema>['action'];

export interface DashboardStats {
  videos: number;
  storage_bytes: number;
  streams: number;
  active_streams: number;
  channels: number;
  stream_minutes_this_month: number;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
