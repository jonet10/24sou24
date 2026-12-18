import { z } from 'zod';
import {
  ALLOWED_AUDIO_MIME_TYPES,
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_AUDIO_BYTES,
  MAX_IMAGE_BYTES,
  mediaAssetInitSchema,
} from '@stream24/shared';
import type { Env } from '../types';
import { authenticate } from '../lib/auth';
import { inspectConfig } from '../lib/config';
import { configError, apiError, json } from '../lib/responses';
import { isRateLimited } from '../lib/rate-limit';
import { adminSupabaseClient, userSupabaseClient } from '../lib/supabase';
import { signMediaUrl, verifyMediaSignature } from '../lib/media-signature';
import { presignR2Put } from '../lib/sigv4';

const completeSchema = z.object({ assetId: z.uuid() });
const failSchema = z.object({ assetId: z.uuid(), reason: z.string().trim().max(500).optional() });

interface MediaAssetRow {
  id: string;
  user_id: string;
  kind: 'image' | 'audio';
  r2_key: string;
  mime_type: string;
  size_bytes: number;
  status: string;
  deleted_at: string | null;
}

function sanitizeFileName(fileName: string): string {
  const baseName = fileName.split(/[\\/]/).pop() ?? 'media';
  const normalized = baseName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);
  return normalized || 'media';
}

function extensionForMime(mimeType: string): string {
  const extensions: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
  };
  return extensions[mimeType] ?? '';
}

function ensureExtension(fileName: string, mimeType: string): string {
  return fileName.includes('.') ? fileName : `${fileName}${extensionForMime(mimeType)}`;
}

async function findOwnedAsset(
  env: Env,
  token: string,
  userId: string,
  assetId: string,
  includeDeleted = false,
): Promise<MediaAssetRow | null> {
  const supabase = userSupabaseClient(env, token);
  let query = supabase
    .from('media_assets')
    .select('id,user_id,kind,r2_key,mime_type,size_bytes,status,deleted_at')
    .eq('id', assetId)
    .eq('user_id', userId);
  if (!includeDeleted) query = query.is('deleted_at', null);
  const { data, error } = await query.maybeSingle();
  if (error || !data) return null;
  return data as MediaAssetRow;
}

export async function handleMediaAssetInit(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  if (await isRateLimited(env, `media-asset-init:${userId}`, 40, 60)) {
    return apiError(429, 'RATE_LIMITED', 'Trop d\'imports. Réessayez dans une minute.', undefined, cors);
  }

  const report = inspectConfig(env);
  if (!report.config.r2 || !report.config.supabase) return configError(report.missing, cors);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, 'INVALID_JSON', 'Corps JSON invalide.', undefined, cors);
  }

  const parsed = mediaAssetInitSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(400, 'VALIDATION_ERROR', 'Métadonnées invalides.', parsed.error.issues, cors);
  }

  const { kind, title, fileName, mimeType, sizeBytes, durationSeconds } = parsed.data;
  const allowed = kind === 'image' ? ALLOWED_IMAGE_MIME_TYPES : ALLOWED_AUDIO_MIME_TYPES;
  if (!(allowed as readonly string[]).includes(mimeType)) {
    return apiError(415, 'UNSUPPORTED_MIME', 'Type MIME non autorisé.', { mimeType }, cors);
  }
  const maxBytes = kind === 'image' ? MAX_IMAGE_BYTES : MAX_AUDIO_BYTES;
  if (sizeBytes > maxBytes) {
    return apiError(413, 'FILE_TOO_LARGE', 'Le fichier dépasse la taille maximale autorisée.', { maxBytes }, cors);
  }
  if (kind === 'audio' && (!durationSeconds || durationSeconds <= 0)) {
    return apiError(400, 'VALIDATION_ERROR', 'La durée du MP3 est obligatoire.', undefined, cors);
  }

  const assetId = crypto.randomUUID();
  const safeName = ensureExtension(sanitizeFileName(fileName), mimeType);
  const r2Key = `users/${userId}/media/${kind}s/${assetId}/${safeName}`;
  const supabase = userSupabaseClient(env, token);

  const { error: insertError } = await supabase.from('media_assets').insert({
    id: assetId,
    user_id: userId,
    kind,
    r2_key: r2Key,
    title,
    file_name: fileName,
    mime_type: mimeType,
    size_bytes: sizeBytes,
    duration_seconds: kind === 'audio' ? durationSeconds ?? null : null,
    status: 'uploading',
  });
  if (insertError) {
    return apiError(500, 'DATABASE_ERROR', "Impossible d'enregistrer le média.", undefined, cors);
  }

  const upload = await presignR2Put({
    accountId: env.R2_ACCOUNT_ID!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    bucket: 'stream24-videos',
    key: r2Key,
    mimeType,
  });

  return json({ asset: { id: assetId, kind, title, status: 'uploading' }, upload }, 201, cors);
}

export async function handleMediaAssetComplete(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  const report = inspectConfig(env);
  if (!report.config.r2) return configError(report.missing, cors);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, 'INVALID_JSON', 'Corps JSON invalide.', undefined, cors);
  }
  const parsed = completeSchema.safeParse(body);
  if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Identifiant invalide.', undefined, cors);

  const asset = await findOwnedAsset(env, token, userId, parsed.data.assetId);
  if (!asset) return apiError(404, 'MEDIA_NOT_FOUND', 'Média introuvable.', undefined, cors);
  if (asset.status === 'ready') return json({ asset: { id: asset.id, status: 'ready' } }, 200, cors);

  const object = await env.VIDEOS_BUCKET!.head(asset.r2_key);
  const remoteType = object?.httpMetadata?.contentType ?? null;
  if (!object || object.size !== asset.size_bytes || remoteType !== asset.mime_type) {
    const supabase = userSupabaseClient(env, token);
    await supabase
      .from('media_assets')
      .update({ status: 'failed', error_message: 'Fichier R2 absent ou métadonnées incohérentes.' })
      .eq('id', asset.id);
    return apiError(400, 'UPLOAD_MISMATCH', 'Le fichier envoyé ne correspond pas aux métadonnées déclarées.', undefined, cors);
  }

  const supabase = userSupabaseClient(env, token);
  const { error: updateError } = await supabase
    .from('media_assets')
    .update({ status: 'ready', error_message: null })
    .eq('id', asset.id);
  if (updateError) return apiError(500, 'DATABASE_ERROR', 'Impossible de finaliser le média.', undefined, cors);

  const admin = adminSupabaseClient(env);
  await admin.from('usage_records').insert({
    user_id: userId,
    kind: 'storage',
    quantity: asset.size_bytes,
    unit: 'bytes',
    period_start: new Date(),
  });

  return json({ asset: { id: asset.id, status: 'ready' } }, 200, cors);
}

export async function handleMediaAssetFail(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  let body: unknown;
  try { body = await request.json(); } catch { return apiError(400, 'INVALID_JSON', 'Corps JSON invalide.', undefined, cors); }
  const parsed = failSchema.safeParse(body);
  if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Données invalides.', undefined, cors);

  const asset = await findOwnedAsset(env, token, userId, parsed.data.assetId);
  if (!asset) return apiError(404, 'MEDIA_NOT_FOUND', 'Média introuvable.', undefined, cors);

  const supabase = userSupabaseClient(env, token);
  await supabase
    .from('media_assets')
    .update({ status: 'failed', error_message: parsed.data.reason ?? "Échec de l'envoi vers R2." })
    .eq('id', asset.id);
  return json({ asset: { id: asset.id, status: 'failed' } }, 200, cors);
}

export async function handleMediaAssetPlayUrl(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  const report = inspectConfig(env);
  if (!report.config.r2 || !report.config.encryption) return configError(report.missing, cors);

  const assetId = new URL(request.url).pathname.split('/').filter(Boolean)[2] ?? '';
  if (!z.uuid().safeParse(assetId).success) return apiError(400, 'VALIDATION_ERROR', 'Identifiant invalide.', undefined, cors);
  const asset = await findOwnedAsset(env, token, userId, assetId);
  if (!asset) return apiError(404, 'MEDIA_NOT_FOUND', 'Média introuvable.', undefined, cors);
  if (asset.status !== 'ready') return apiError(409, 'MEDIA_NOT_READY', "Le média n'est pas prêt.", undefined, cors);

  const signed = await signMediaUrl(env.MEDIA_SIGNING_KEY!, new URL(request.url).origin, asset.id);
  return json(signed, 200, cors);
}

export async function handleMediaAssetDelete(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  const report = inspectConfig(env);
  if (!report.config.r2) return configError(report.missing, cors);

  const assetId = new URL(request.url).pathname.split('/').filter(Boolean)[2] ?? '';
  if (!z.uuid().safeParse(assetId).success) return apiError(400, 'VALIDATION_ERROR', 'Identifiant invalide.', undefined, cors);

  const asset = await findOwnedAsset(env, token, userId, assetId, true);
  if (!asset) return apiError(404, 'MEDIA_NOT_FOUND', 'Média introuvable.', undefined, cors);

  // Empêche la suppression d'un média utilisé par une diffusion.
  const admin = adminSupabaseClient(env);
  const { data: used } = await admin
    .from('stream_audio_tracks')
    .select('stream_id')
    .eq('media_asset_id', assetId)
    .limit(1)
    .maybeSingle();
  const { data: usedVisual } = await admin
    .from('streams')
    .select('id')
    .eq('visual_media_id', assetId)
    .limit(1)
    .maybeSingle();
  if (used || usedVisual) {
    return apiError(409, 'MEDIA_IN_USE', 'Ce média est utilisé par une diffusion.', undefined, cors);
  }

  const supabase = userSupabaseClient(env, token);
  await supabase.from('media_assets').update({ deleted_at: new Date().toISOString(), status: 'deleting' }).eq('id', assetId);
  try {
    await env.VIDEOS_BUCKET!.delete(asset.r2_key);
  } catch {
    await supabase.from('media_assets').update({ deleted_at: null, status: 'ready' }).eq('id', assetId);
    return apiError(500, 'STORAGE_ERROR', 'Impossible de supprimer le fichier dans R2.', undefined, cors);
  }

  await supabase.from('media_assets').delete().eq('id', assetId);
  return json({ deleted: true, id: assetId }, 200, cors);
}

/** Sert un média (image/audio) depuis R2 via URL signée HMAC. */
export async function handleSignedAsset(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const report = inspectConfig(env);
  if (!report.config.r2 || !report.config.encryption || !report.config.supabase) {
    return configError(report.missing, cors);
  }

  const url = new URL(request.url);
  const assetId = url.pathname.split('/').filter(Boolean).pop() ?? '';
  if (!z.uuid().safeParse(assetId).success) return apiError(400, 'VALIDATION_ERROR', 'Identifiant invalide.', undefined, cors);

  const valid = await verifyMediaSignature(env.MEDIA_SIGNING_KEY!, assetId, url.searchParams.get('exp'), url.searchParams.get('sig'));
  if (!valid) return apiError(403, 'INVALID_SIGNATURE', 'URL invalide ou expirée.', undefined, cors);

  const admin = adminSupabaseClient(env);
  const { data } = await admin
    .from('media_assets')
    .select('r2_key,mime_type,size_bytes,status,deleted_at')
    .eq('id', assetId)
    .maybeSingle();
  if (!data || data.deleted_at || data.status !== 'ready') {
    return apiError(404, 'MEDIA_NOT_FOUND', 'Média indisponible.', undefined, cors);
  }

  const object = await env.VIDEOS_BUCKET!.get(data.r2_key as string);
  if (!object) return apiError(404, 'OBJECT_NOT_FOUND', 'Fichier introuvable dans R2.', undefined, cors);

  const headers = new Headers({
    'Content-Type': data.mime_type as string,
    'Content-Length': String(data.size_bytes),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=60',
    ...cors,
  });
  if (request.method === 'HEAD') await object.body?.cancel().catch(() => undefined);
  return new Response(request.method === 'HEAD' ? null : (object.body as BodyInit), { status: 200, headers });
}
