/** Utilitaires PayPal Subscriptions sans SDK : fetch + Web Crypto, compatibles Cloudflare Workers. */

export interface PayPalConfig {
  PAYPAL_MODE?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
}

export interface PayPalWebhookHeaders {
  authAlgo: string;
  certUrl: string;
  transmissionId: string;
  transmissionSig: string;
  transmissionTime: string;
}

type PayPalObject = Record<string, any>;

export function paypalBaseUrl(env: PayPalConfig): string {
  return env.PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

async function paypalAccessToken(env: PayPalConfig): Promise<string> {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    throw new Error('PAYPAL_NOT_CONFIGURED');
  }

  const credentials = `${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`;
  const response = await fetch(`${paypalBaseUrl(env)}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(credentials)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  });

  const data = (await response.json().catch(() => ({}))) as PayPalObject;
  if (!response.ok || typeof data.access_token !== 'string') {
    throw new Error(typeof data.error_description === 'string' ? data.error_description : `Erreur PayPal ${response.status}`);
  }
  return data.access_token;
}

/** Appel JSON authentifié vers l'API REST PayPal. */
export async function paypalRequest(
  env: PayPalConfig,
  method: 'GET' | 'POST',
  path: string,
  body?: PayPalObject,
  extraHeaders: Record<string, string> = {},
): Promise<PayPalObject> {
  const token = await paypalAccessToken(env);
  const response = await fetch(`${paypalBaseUrl(env)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let data: PayPalObject = {};
  if (text) {
    try {
      data = JSON.parse(text) as PayPalObject;
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    const message =
      data.message ?? data.error_description ?? data.name ?? `Erreur PayPal ${response.status}`;
    throw new Error(typeof message === 'string' ? message : `Erreur PayPal ${response.status}`);
  }
  return data;
}

/**
 * Vérifie la signature d'un webhook via l'endpoint officiel PayPal.
 * Le corps BRUT doit être réinjecté tel quel dans `webhook_event` : une resérialisation
 * casserait la signature. On construit donc la charge utile par concaténation JSON.
 */
export async function verifyPaypalWebhook(
  env: PayPalConfig,
  headers: PayPalWebhookHeaders,
  rawEvent: string,
): Promise<boolean> {
  if (!env.PAYPAL_WEBHOOK_ID) return false;
  if (
    !headers.authAlgo ||
    !headers.certUrl ||
    !headers.transmissionId ||
    !headers.transmissionSig ||
    !headers.transmissionTime
  ) {
    return false;
  }

  const requestBody =
    `{"auth_algo":${JSON.stringify(headers.authAlgo)}` +
    `,"cert_url":${JSON.stringify(headers.certUrl)}` +
    `,"transmission_id":${JSON.stringify(headers.transmissionId)}` +
    `,"transmission_sig":${JSON.stringify(headers.transmissionSig)}` +
    `,"transmission_time":${JSON.stringify(headers.transmissionTime)}` +
    `,"webhook_id":${JSON.stringify(env.PAYPAL_WEBHOOK_ID)}` +
    `,"webhook_event":${rawEvent}}`;

  const result = await paypalRequestRaw(env, '/v1/notifications/verify-webhook-signature', requestBody);
  return result.verification_status === 'SUCCESS';
}

async function paypalRequestRaw(env: PayPalConfig, path: string, body: string): Promise<PayPalObject> {
  const token = await paypalAccessToken(env);
  const response = await fetch(`${paypalBaseUrl(env)}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body,
  });

  const text = await response.text();
  let data: PayPalObject = {};
  if (text) {
    try {
      data = JSON.parse(text) as PayPalObject;
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    const message = data.message ?? data.name ?? `Erreur PayPal ${response.status}`;
    throw new Error(typeof message === 'string' ? message : `Erreur PayPal ${response.status}`);
  }
  return data;
}

/** Convertit une date ISO PayPal en ISO normalisée, ou null. */
export function paypalDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
