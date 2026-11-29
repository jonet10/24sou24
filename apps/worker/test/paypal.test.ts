import { afterEach, describe, expect, it, vi } from 'vitest';
import { paypalBaseUrl, paypalDate, verifyPaypalWebhook } from '../src/lib/paypal';

const headers = {
  authAlgo: 'SHA256withRSA',
  certUrl: 'https://api.paypal.com/certs/cert.pem',
  transmissionId: 'transmission-1',
  transmissionSig: 'signature-1',
  transmissionTime: '2026-11-29T12:00:00Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('paypalBaseUrl', () => {
  it('utilise le sandbox par défaut et l’API live en mode live', () => {
    expect(paypalBaseUrl({})).toBe('https://api-m.sandbox.paypal.com');
    expect(paypalBaseUrl({ PAYPAL_MODE: 'live' })).toBe('https://api-m.paypal.com');
  });
});

describe('paypalDate', () => {
  it('normalise une date ISO et rejette une valeur invalide', () => {
    expect(paypalDate('2026-12-01T10:00:00Z')).toBe('2026-12-01T10:00:00.000Z');
    expect(paypalDate('pas-une-date')).toBeNull();
    expect(paypalDate(null)).toBeNull();
  });
});

describe('verifyPaypalWebhook', () => {
  it('réinjecte le corps brut sans le resérialiser', async () => {
    const rawEvent = '{ "id": "evt_1", "resource": { "id": "sub_1" } }';
    let verificationBody = '';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/oauth2/token')) {
          return { ok: true, status: 200, json: async () => ({ access_token: 'token' }) } as Response;
        }
        verificationBody = String(init?.body ?? '');
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ verification_status: 'SUCCESS' }),
        } as Response;
      }),
    );

    const valid = await verifyPaypalWebhook(
      {
        PAYPAL_CLIENT_ID: 'client-id',
        PAYPAL_CLIENT_SECRET: 'client-secret',
        PAYPAL_WEBHOOK_ID: 'whid',
      },
      headers,
      rawEvent,
    );

    expect(valid).toBe(true);
    expect(verificationBody).toContain(`"webhook_event":${rawEvent}`);
    expect(verificationBody).toContain('"webhook_id":"whid"');
    expect(verificationBody).toContain('"transmission_sig":"signature-1"');
  });

  it('refuse une vérification sans en-têtes complets', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const valid = await verifyPaypalWebhook({ PAYPAL_WEBHOOK_ID: 'whid' }, { ...headers, certUrl: '' }, '{}');
    expect(valid).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuse une vérification PayPal en échec', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/oauth2/token')) {
          return { ok: true, status: 200, json: async () => ({ access_token: 'token' }) } as Response;
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ verification_status: 'FAILURE' }),
        } as Response;
      }),
    );

    const valid = await verifyPaypalWebhook(
      { PAYPAL_CLIENT_ID: 'id', PAYPAL_CLIENT_SECRET: 'secret', PAYPAL_WEBHOOK_ID: 'whid' },
      headers,
      '{}',
    );
    expect(valid).toBe(false);
  });
});
