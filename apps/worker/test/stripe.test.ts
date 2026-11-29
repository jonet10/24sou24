import { describe, expect, it } from 'vitest';
import { stripeDate, verifyStripeSignature } from '../src/lib/stripe';

const encoder = new TextEncoder();

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sign(rawBody: string, secret: string, timestamp: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${rawBody}`));
  return `t=${timestamp},v1=${toHex(signature)}`;
}

describe('verifyStripeSignature', () => {
  const secret = 'whsec_test_secret';
  const body = '{"id":"evt_1","type":"customer.subscription.updated"}';

  it('accepte une signature fraîche calculée sur le corps brut', async () => {
    const header = await sign(body, secret, Math.floor(Date.now() / 1000));
    expect(await verifyStripeSignature(body, header, secret)).toBe(true);
  });

  it('rejette un corps modifié', async () => {
    const header = await sign(body, secret, Math.floor(Date.now() / 1000));
    expect(await verifyStripeSignature(`${body} `, header, secret)).toBe(false);
  });

  it('rejette un horodatage trop ancien', async () => {
    const header = await sign(body, secret, Math.floor(Date.now() / 1000) - 3600);
    expect(await verifyStripeSignature(body, header, secret)).toBe(false);
  });

  it('rejette les en-têtes absents, mal formés ou la mauvaise clé', async () => {
    const timestamp = Math.floor(Date.now() / 1000);
    expect(await verifyStripeSignature(body, null, secret)).toBe(false);
    expect(await verifyStripeSignature(body, 'v1=abc', secret)).toBe(false);
    expect(await verifyStripeSignature(body, await sign(body, 'autre_secret', timestamp), secret)).toBe(false);
  });
});

describe('stripeDate', () => {
  it('convertit un timestamp Stripe en ISO', () => {
    expect(stripeDate(0)).toBe('1970-01-01T00:00:00.000Z');
    expect(stripeDate(null)).toBeNull();
  });
});
