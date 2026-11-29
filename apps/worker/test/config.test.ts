import { describe, expect, it } from 'vitest';
import { inspectConfig, isConfigured } from '../src/lib/config';
import type { Env } from '../src/types';

describe('isConfigured', () => {
  it('rejette les valeurs vides ou fictives', () => {
    expect(isConfigured(undefined)).toBe(false);
    expect(isConfigured('')).toBe(false);
    expect(isConfigured('votre-cle')).toBe(false);
    expect(isConfigured('https://example.com')).toBe(false);
    expect(isConfigured('id_fictif')).toBe(false);
  });

  it('accepte une valeur réelle', () => {
    expect(isConfigured('P-1234567890ABCDEF')).toBe(true);
  });
});

describe('inspectConfig', () => {
  it('signale toutes les configurations manquantes sans secrets', () => {
    const report = inspectConfig({});
    expect(report.config.supabase).toBe(false);
    expect(report.config.r2).toBe(false);
    expect(report.config.vps).toBe(false);
    expect(report.config.youtubeOAuth).toBe(false);
    expect(report.config.paypal).toBe(false);
    expect(report.missing).toHaveLength(6);
  });

  it('détecte un R2 bucket sans credentials comme incomplet', () => {
    const env = { VIDEOS_BUCKET: {} } as unknown as Env;
    expect(inspectConfig(env).config.r2).toBe(false);
  });

  it('accepte une clé publishable à la place de la clé anon', () => {
    const base = {
      SUPABASE_URL: 'https://mon-projet.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    };
    expect(inspectConfig({ ...base, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc' }).config.supabase).toBe(true);
    expect(inspectConfig({ ...base, SUPABASE_ANON_KEY: 'anon' }).config.supabase).toBe(true);
  });

  it('exige les deux clés de chiffrement et de signature média', () => {
    expect(inspectConfig({ SECRETS_ENCRYPTION_KEY: 'cle-aes' }).config.encryption).toBe(false);
    expect(
      inspectConfig({ SECRETS_ENCRYPTION_KEY: 'cle-aes', MEDIA_SIGNING_KEY: 'cle-hmac' }).config.encryption,
    ).toBe(true);
  });

  it('exige toutes les valeurs PayPal avant d’activer la facturation', () => {
    const base = {
      PAYPAL_CLIENT_ID: 'client-id',
      PAYPAL_CLIENT_SECRET: 'client-secret',
      PAYPAL_WEBHOOK_ID: 'webhook-id',
      PAYPAL_PLAN_PRO: 'P-PRO',
      PAYPAL_PLAN_BUSINESS: 'P-BUSINESS',
      FRONTEND_URL: 'https://stream24.fr',
    };
    expect(inspectConfig(base).config.paypal).toBe(true);
    expect(inspectConfig({ ...base, PAYPAL_WEBHOOK_ID: undefined }).config.paypal).toBe(false);
    expect(inspectConfig({ ...base, PAYPAL_PLAN_PRO: 'plan_fictif' }).config.paypal).toBe(false);
  });
});
