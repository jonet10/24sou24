import type { KVNamespace, R2Bucket } from '@cloudflare/workers-types';

export interface Env {
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  FRONTEND_URL?: string;

  // Secrets à fournir avec `wrangler secret put`.
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SECRETS_ENCRYPTION_KEY?: string;
  MEDIA_SIGNING_KEY?: string;
  VPS_SYNC_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  PAYPAL_MODE?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
  PAYPAL_PLAN_PRO?: string;
  PAYPAL_PLAN_BUSINESS?: string;

  // Capacité totale du moteur FFmpeg (non secrète). Valeur par défaut : 11 flux,
  // calibrée pour ~2,5 Mbit/s par flux sur l'offre Oracle Always Free.
  MAX_TOTAL_CONCURRENT_STREAMS?: string;
  // Lives image+MP3 encodés en temps réel (CPU). Défaut : 2.
  MAX_AUDIO_VISUAL_STREAMS?: string;

  VIDEOS_BUCKET?: R2Bucket;
  RATE_LIMIT_KV?: KVNamespace;
}

export interface ConfigReport {
  config: {
    supabase: boolean;
    r2: boolean;
    vps: boolean;
    youtubeOAuth: boolean;
    encryption: boolean;
    paypal: boolean;
  };
  missing: string[];
}
