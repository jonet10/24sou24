'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ALLOWED_AUDIO_MIME_TYPES,
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_AUDIO_BYTES,
  MAX_IMAGE_BYTES,
} from '@stream24/shared';
import {
  completeMediaAssetUpload,
  deleteMediaAsset,
  failMediaAssetUpload,
  getMediaAssetPlayUrl,
  initMediaAssetUpload,
  WorkerApiError,
} from '@/lib/api';
import { ConfigError } from '@/components/ConfigError';
import { EmptyState, ErrorState, LoadingState } from '@/components/DataState';
import { formatBytes, formatDateTime, formatDuration } from '@/lib/format';
import { getSupabase } from '@/lib/supabase';

interface MediaAssetRow {
  id: string;
  kind: 'image' | 'audio';
  title: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  duration_seconds: number | null;
  status: string;
  error_message: string | null;
  created_at: string;
}

const statusLabels: Record<string, string> = {
  uploading: 'Import en cours',
  ready: 'Prêt',
  failed: 'Échec',
  deleting: 'Suppression',
};

async function readAudioDuration(file: File): Promise<number> {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<number>((resolve, reject) => {
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      const release = () => {
        audio.removeAttribute('src');
        audio.load();
      };
      audio.onloadedmetadata = () => {
        const d = audio.duration;
        release();
        if (Number.isFinite(d) && d > 0) resolve(d);
        else reject(new Error('Durée illisible.'));
      };
      audio.onerror = () => {
        release();
        reject(new Error('Durée illisible.'));
      };
      audio.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function AssetCard({
  asset,
  onDelete,
  onPreview,
}: {
  asset: MediaAssetRow;
  onDelete: (a: MediaAssetRow) => void;
  onPreview: (a: MediaAssetRow) => void;
}) {
  return (
    <li className="rounded-2xl border border-app-border bg-app-panel/70 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{asset.title}</p>
          <p className="mt-1 truncate text-xs text-app-muted">{asset.file_name}</p>
        </div>
        <span className="shrink-0 rounded-full border border-app-border bg-app-panel-2 px-2.5 py-1 text-xs text-app-muted">
          {statusLabels[asset.status] ?? asset.status}
        </span>
      </div>
      {asset.error_message && (
        <p role="alert" className="mt-3 rounded-lg bg-live-500/10 p-2 text-xs text-live-500">
          {asset.error_message}
        </p>
      )}
      <dl className="mt-4 space-y-1 text-sm text-app-muted">
        <div className="flex justify-between gap-3">
          <dt>Taille</dt>
          <dd className="text-app-text">{formatBytes(asset.size_bytes)}</dd>
        </div>
        {asset.kind === 'audio' && (
          <div className="flex justify-between gap-3">
            <dt>Durée</dt>
            <dd className="text-app-text">{formatDuration(asset.duration_seconds)}</dd>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <dt>Format</dt>
          <dd className="text-app-text">{asset.mime_type}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Ajouté</dt>
          <dd className="text-app-text">{formatDateTime(asset.created_at)}</dd>
        </div>
      </dl>
      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={() => onPreview(asset)}
          disabled={asset.status !== 'ready'}
          className="rounded-lg border border-app-border px-3 py-2 text-xs hover:bg-app-panel-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Aperçu
        </button>
        <button
          type="button"
          onClick={() => onDelete(asset)}
          className="rounded-lg border border-live-500/40 px-3 py-2 text-xs text-live-500 hover:bg-live-500/10"
        >
          Supprimer
        </button>
      </div>
    </li>
  );
}

export default function MediaPage() {
  const [assets, setAssets] = useState<MediaAssetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [imageTitle, setImageTitle] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const [audioTitle, setAudioTitle] = useState('');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUploading, setAudioUploading] = useState(false);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const [preview, setPreview] = useState<{ title: string; url: string; kind: 'image' | 'audio'; mime: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { client, configError: config } = getSupabase();
    if (!client) {
      setConfigError(config);
      setLoading(false);
      return;
    }
    const { data, error: qErr } = await client
      .from('media_assets')
      .select('id,kind,title,file_name,mime_type,size_bytes,duration_seconds,status,error_message,created_at')
      .is('deleted_at', null)
      .order('created_at', { ascending: false });
    if (qErr) setError(qErr.message);
    else setAssets((data ?? []) as MediaAssetRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function upload(
    kind: 'image' | 'audio',
    file: File,
    title: string,
    setUploading: (v: boolean) => void,
    reset: () => void,
  ) {
    setNotice(null);
    setError(null);
    const allowed = kind === 'image' ? ALLOWED_IMAGE_MIME_TYPES : ALLOWED_AUDIO_MIME_TYPES;
    const max = kind === 'image' ? MAX_IMAGE_BYTES : MAX_AUDIO_BYTES;
    if (!(allowed as readonly string[]).includes(file.type)) {
      setError(kind === 'image' ? 'Format image autorisé : JPG, PNG, GIF.' : 'Format audio autorisé : MP3.');
      return;
    }
    if (file.size > max) {
      setError(`Fichier trop volumineux (max ${formatBytes(max)}).`);
      return;
    }
    let durationSeconds: number | undefined;
    if (kind === 'audio') {
      try {
        durationSeconds = await readAudioDuration(file);
      } catch {
        setError('Impossible de lire la durée du MP3.');
        return;
      }
    }
    setUploading(true);
    let assetId: string | null = null;
    try {
      const init = await initMediaAssetUpload({
        kind,
        title: title.trim(),
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        durationSeconds,
      });
      assetId = init.asset.id;
      const put = await fetch(init.upload.url, { method: 'PUT', headers: init.upload.headers, body: file });
      if (!put.ok) {
        await failMediaAssetUpload(assetId, `Échec de l'envoi R2 (HTTP ${put.status}).`);
        throw new WorkerApiError("L'envoi vers R2 a échoué. Vérifiez la configuration CORS du bucket.", 'UPLOAD_FAILED', put.status);
      }
      await completeMediaAssetUpload(assetId);
      setNotice(`« ${title.trim()} » est prêt.`);
      reset();
      await load();
    } catch (caught) {
      if (caught instanceof WorkerApiError && caught.code === 'CONFIG_MISSING') setConfigError(caught.message);
      else {
        setError(caught instanceof Error ? caught.message : 'Import impossible.');
        if (assetId) await load();
      }
    } finally {
      setUploading(false);
    }
  }

  async function handleImageUpload(e: FormEvent) {
    e.preventDefault();
    if (!imageFile || imageTitle.trim().length < 1) {
      setError('Donnez un titre et sélectionnez une image ou un GIF.');
      return;
    }
    await upload('image', imageFile, imageTitle, setImageUploading, () => {
      setImageTitle('');
      setImageFile(null);
      if (imageInputRef.current) imageInputRef.current.value = '';
    });
  }

  async function handleAudioUpload(e: FormEvent) {
    e.preventDefault();
    if (!audioFile || audioTitle.trim().length < 1) {
      setError('Donnez un titre et sélectionnez un MP3.');
      return;
    }
    await upload('audio', audioFile, audioTitle, setAudioUploading, () => {
      setAudioTitle('');
      setAudioFile(null);
      if (audioInputRef.current) audioInputRef.current.value = '';
    });
  }

  async function handlePreview(asset: MediaAssetRow) {
    setError(null);
    try {
      const signed = await getMediaAssetPlayUrl(asset.id);
      setPreview({ title: asset.title, url: signed.url, kind: asset.kind, mime: asset.mime_type });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Aperçu impossible.');
    }
  }

  async function handleDelete(asset: MediaAssetRow) {
    if (!window.confirm(`Supprimer définitivement « ${asset.title} » ?`)) return;
    try {
      await deleteMediaAsset(asset.id);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Suppression impossible.');
    }
  }

  const images = assets.filter((a) => a.kind === 'image');
  const audios = assets.filter((a) => a.kind === 'audio');

  return (
    <div className="space-y-7">
      {configError && <ConfigError message={configError} />}
      {error && <ErrorState message={error} />}
      {notice && (
        <p role="status" className="rounded-xl border border-success-500/40 bg-success-500/10 p-3 text-sm text-success-500">
          {notice}
        </p>
      )}

      <section aria-labelledby="import-image" className="rounded-2xl border border-app-border bg-app-panel/70 p-6">
        <h2 id="import-image" className="font-semibold">Image ou GIF de fond</h2>
        <p className="mt-1 text-sm text-app-muted">
          Utilisée comme visuel fixe ou animé pendant le live. Formats : JPG, PNG, GIF · 10 Mo max.
        </p>
        <form onSubmit={(e) => void handleImageUpload(e)} className="mt-5 grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div className="space-y-1.5">
            <label htmlFor="image-title" className="block text-sm font-medium">Titre</label>
            <input
              id="image-title"
              type="text"
              value={imageTitle}
              onChange={(e) => setImageTitle(e.target.value)}
              placeholder="Fond studio"
              maxLength={200}
              className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm focus:border-brand-400 focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="image-file" className="block text-sm font-medium">Fichier image/GIF</label>
            <input
              id="image-file"
              ref={imageInputRef}
              type="file"
              accept={ALLOWED_IMAGE_MIME_TYPES.join(',')}
              onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-app-muted file:mr-3 file:rounded-lg file:border-0 file:bg-brand-500 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white"
            />
          </div>
          <button type="submit" disabled={imageUploading} className="rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
            {imageUploading ? 'Import…' : 'Importer'}
          </button>
        </form>
        {imageFile && <p className="mt-3 text-xs text-app-muted">{imageFile.name} · {formatBytes(imageFile.size)}</p>}
      </section>

      <section aria-labelledby="import-audio" className="rounded-2xl border border-app-border bg-app-panel/70 p-6">
        <h2 id="import-audio" className="font-semibold">Pistes MP3 (playlist)</h2>
        <p className="mt-1 text-sm text-app-muted">
          Ajoutez plusieurs MP3 : ils seront lus dans l&apos;ordre choisi puis en boucle. Format : MP3 · 50 Mo max par piste.
        </p>
        <form onSubmit={(e) => void handleAudioUpload(e)} className="mt-5 grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div className="space-y-1.5">
            <label htmlFor="audio-title" className="block text-sm font-medium">Titre</label>
            <input
              id="audio-title"
              type="text"
              value={audioTitle}
              onChange={(e) => setAudioTitle(e.target.value)}
              placeholder="Piste 1"
              maxLength={200}
              className="w-full rounded-xl border border-app-border bg-app-bg/60 px-3.5 py-2.5 text-sm focus:border-brand-400 focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="audio-file" className="block text-sm font-medium">Fichier MP3</label>
            <input
              id="audio-file"
              ref={audioInputRef}
              type="file"
              accept={ALLOWED_AUDIO_MIME_TYPES.join(',')}
              onChange={(e) => setAudioFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-app-muted file:mr-3 file:rounded-lg file:border-0 file:bg-brand-500 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white"
            />
          </div>
          <button type="submit" disabled={audioUploading} className="rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
            {audioUploading ? 'Import…' : 'Importer'}
          </button>
        </form>
        {audioFile && <p className="mt-3 text-xs text-app-muted">{audioFile.name} · {formatBytes(audioFile.size)}</p>}
      </section>

      {loading && <LoadingState label="Chargement de vos médias…" />}

      {!loading && images.length === 0 && audios.length === 0 && (
        <EmptyState title="Aucun média" description="Importez une image/GIF et des MP3 pour créer un live audio+image." />
      )}

      {images.length > 0 && (
        <section aria-labelledby="images-list">
          <h3 id="images-list" className="mb-3 text-sm font-semibold text-app-muted">Images / GIF ({images.length})</h3>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {images.map((asset) => (
              <AssetCard key={asset.id} asset={asset} onDelete={(a) => void handleDelete(a)} onPreview={(a) => void handlePreview(a)} />
            ))}
          </ul>
        </section>
      )}

      {audios.length > 0 && (
        <section aria-labelledby="audios-list">
          <h3 id="audios-list" className="mb-3 text-sm font-semibold text-app-muted">Pistes MP3 ({audios.length})</h3>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {audios.map((asset) => (
              <AssetCard key={asset.id} asset={asset} onDelete={(a) => void handleDelete(a)} onPreview={(a) => void handlePreview(a)} />
            ))}
          </ul>
        </section>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-labelledby="preview-title">
          <div className="w-full max-w-3xl rounded-2xl border border-app-border bg-app-panel p-5">
            <div className="flex items-center justify-between gap-4">
              <h2 id="preview-title" className="truncate font-semibold">{preview.title}</h2>
              <button type="button" onClick={() => setPreview(null)} className="rounded-lg border border-app-border px-3 py-1.5 text-sm hover:bg-app-panel-2">
                Fermer
              </button>
            </div>
            {preview.kind === 'image' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview.url} alt={preview.title} className="mt-4 max-h-[70vh] w-full rounded-xl bg-black object-contain" />
            ) : (
              <audio src={preview.url} controls autoPlay className="mt-4 w-full" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
