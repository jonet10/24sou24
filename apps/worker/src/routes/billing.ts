import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../types';
import { authenticate } from '../lib/auth';
import { getBillingSnapshot } from '../lib/billing';
import { inspectConfig } from '../lib/config';
import { isRateLimited } from '../lib/rate-limit';
import { apiError, configError, json } from '../lib/responses';
import { adminSupabaseClient, userSupabaseClient } from '../lib/supabase';
import { stripeDate, stripeRequest, verifyStripeSignature } from '../lib/stripe';

const checkoutSchema = z.object({ planCode: z.enum(['pro', 'business']) });
const supportedEvents = new Set([
  'checkout.session.completed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
]);

type StripeObject = Record<string, any>;

function frontendBase(env: Env): string {
  return (env.FRONTEND_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

function priceForPlan(env: Env, code: 'pro' | 'business'): string | undefined {
  return code === 'pro' ? env.STRIPE_PRICE_PRO : env.STRIPE_PRICE_BUSINESS;
}

function planCodeFromPrice(env: Env, priceId: string | null): string | null {
  if (!priceId) return null;
  if (priceId === env.STRIPE_PRICE_PRO) return 'pro';
  if (priceId === env.STRIPE_PRICE_BUSINESS) return 'business';
  return null;
}

export async function handleBillingStatus(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  if (await isRateLimited(env, `billing:${userId}`, 60, 60)) {
    return apiError(429, 'RATE_LIMITED', 'Trop de requêtes. Réessayez dans une minute.', undefined, cors);
  }

  const billing = await getBillingSnapshot(env, userId);
  if (!billing) return apiError(500, 'BILLING_ERROR', 'Impossible de charger votre abonnement.', undefined, cors);

  const { data: plans, error } = await userSupabaseClient(env, token)
    .from('plans')
    .select('code,name,description,max_videos,max_streams,max_concurrent_streams,max_storage_bytes,monthly_egress_gb')
    .eq('active', true)
    .order('sort_order', { ascending: true });
  if (error) return apiError(500, 'DATABASE_ERROR', 'Impossible de charger les offres.', undefined, cors);

  return json({ billing, plans: plans ?? [] }, 200, cors);
}

export async function handleBillingCheckout(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  const report = inspectConfig(env);
  if (!report.config.supabase || !report.config.stripe) return configError(report.missing, cors);

  if (await isRateLimited(env, `billing-checkout:${userId}`, 10, 60)) {
    return apiError(429, 'RATE_LIMITED', 'Trop de tentatives. Réessayez dans une minute.', undefined, cors);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, 'INVALID_JSON', 'Corps JSON invalide.', undefined, cors);
  }
  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Offre invalide.', undefined, cors);

  const planCode = parsed.data.planCode;
  const priceId = priceForPlan(env, planCode);
  if (!priceId) return configError(report.missing, cors);

  const supabase = userSupabaseClient(env, token);
  const [{ data: plan }, { data: profile }] = await Promise.all([
    supabase.from('plans').select('code,name').eq('code', planCode).eq('active', true).maybeSingle(),
    supabase.from('profiles').select('email,stripe_customer_id').eq('id', userId).maybeSingle(),
  ]);
  if (!plan) return apiError(404, 'PLAN_NOT_FOUND', 'Offre indisponible.', undefined, cors);
  if (!profile) return apiError(404, 'PROFILE_NOT_FOUND', 'Profil introuvable.', undefined, cors);

  const params = new URLSearchParams({
    mode: 'subscription',
    locale: 'fr',
    success_url: `${frontendBase(env)}/abonnement?checkout=success`,
    cancel_url: `${frontendBase(env)}/abonnement?checkout=cancel`,
    client_reference_id: userId,
    'line_items[0][price]': priceId,
    'line_items[0][quantity]': '1',
    'metadata[user_id]': userId,
    'metadata[plan_code]': planCode,
    'subscription_data[metadata][user_id]': userId,
    'subscription_data[metadata][plan_code]': planCode,
  });
  if (profile.email) params.set('customer_email', profile.email);
  if (profile.stripe_customer_id) params.set('customer', profile.stripe_customer_id);

  const session = await stripeRequest(env, 'POST', '/v1/checkout/sessions', params);
  if (typeof session.url !== 'string') {
    return apiError(502, 'STRIPE_ERROR', 'Stripe n’a pas renvoyé d’URL de paiement.', undefined, cors);
  }
  return json({ url: session.url, sessionId: session.id ?? null }, 200, cors);
}

export async function handleBillingPortal(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { token, userId } = auth.context;

  const report = inspectConfig(env);
  if (!report.config.supabase || !report.config.stripe) return configError(report.missing, cors);

  const { data: profile } = await userSupabaseClient(env, token)
    .from('profiles')
    .select('stripe_customer_id')
    .eq('id', userId)
    .maybeSingle();
  if (!profile?.stripe_customer_id) {
    return apiError(
      409,
      'CUSTOMER_NOT_FOUND',
      'Le portail sera disponible après la première confirmation de paiement.',
      undefined,
      cors,
    );
  }

  const session = await stripeRequest(
    env,
    'POST',
    '/v1/billing_portal/sessions',
    new URLSearchParams({
      customer: profile.stripe_customer_id,
      return_url: `${frontendBase(env)}/abonnement`,
    }),
  );
  if (typeof session.url !== 'string') {
    return apiError(502, 'STRIPE_ERROR', 'Stripe n’a pas renvoyé d’URL de portail.', undefined, cors);
  }
  return json({ url: session.url }, 200, cors);
}

async function resolvePlanId(
  env: Env,
  admin: SupabaseClient,
  priceId: string | null,
  planCode: string | null,
): Promise<string | null> {
  const code = planCode ?? planCodeFromPrice(env, priceId);
  if (!code) return null;

  const { data: plan } = await admin
    .from('plans')
    .select('id')
    .eq('code', code)
    .eq('active', true)
    .maybeSingle();
  return plan?.id ?? null;
}

async function upsertSubscription(
  env: Env,
  admin: SupabaseClient,
  userId: string,
  subscription: StripeObject,
): Promise<void> {
  const subscriptionId = subscription.id;
  if (typeof subscriptionId !== 'string') return;

  const metadata = (subscription.metadata ?? {}) as Record<string, string>;
  const resolvedUserId =
    metadata.user_id && z.uuid().safeParse(metadata.user_id).success
      ? metadata.user_id
      : userId;

  const item = (subscription.items?.data ?? [])[0] as StripeObject | undefined;
  const priceId = typeof item?.price?.id === 'string' ? item.price.id : null;
  const planId = await resolvePlanId(env, admin, priceId, metadata.plan_code ?? null);
  const customerId = typeof subscription.customer === 'string' ? subscription.customer : null;

  if (customerId) {
    await admin.from('profiles').update({ stripe_customer_id: customerId }).eq('id', resolvedUserId);
  }

  const { error } = await admin.from('subscriptions').upsert(
    {
      user_id: resolvedUserId,
      plan_id: planId,
      stripe_customer_id: customerId,
      stripe_subscription_id: subscriptionId,
      stripe_price_id: priceId,
      status: typeof subscription.status === 'string' ? subscription.status : 'incomplete',
      current_period_start: stripeDate(item?.current_period_start),
      current_period_end: stripeDate(item?.current_period_end),
      cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
      metadata,
    },
    { onConflict: 'user_id' },
  );
  if (error) throw new Error(error.message);
  if (!planId) console.warn('Abonnement reçu sans plan correspondant', subscriptionId, priceId, metadata.plan_code);
}

async function findUserIdForSubscription(
  admin: SupabaseClient,
  subscriptionId: string,
): Promise<string | null> {
  const { data } = await admin
    .from('subscriptions')
    .select('user_id')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  return data?.user_id ?? null;
}

async function processStripeEvent(
  env: Env,
  admin: SupabaseClient,
  event: StripeObject,
): Promise<void> {
  const type = typeof event.type === 'string' ? event.type : '';
  const object = (event.data?.object ?? {}) as StripeObject;

  if (!supportedEvents.has(type)) return;

  if (type === 'checkout.session.completed') {
    if (object.mode !== 'subscription') return;
    const reference = object.client_reference_id ?? object.metadata?.user_id;
    const subscriptionId = object.subscription;
    if (typeof subscriptionId !== 'string') return;

    let userId: string | null =
      typeof reference === 'string' && z.uuid().safeParse(reference).success ? reference : null;
    if (!userId) userId = await findUserIdForSubscription(admin, subscriptionId);
    if (!userId) {
      console.warn('Checkout Stripe sans utilisateur rattaché', subscriptionId);
      return;
    }
    const customerId = typeof object.customer === 'string' ? object.customer : null;
    if (customerId) {
      await admin.from('profiles').update({ stripe_customer_id: customerId }).eq('id', userId);
    }
    const subscription = await stripeRequest(
      env,
      'GET',
      `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
    );
    await upsertSubscription(env, admin, userId, subscription);
    return;
  }

  const subscriptionId = object.id;
  if (typeof subscriptionId !== 'string') return;
  const metadata = (object.metadata ?? {}) as Record<string, string>;
  const fromMetadata =
    metadata.user_id && z.uuid().safeParse(metadata.user_id).success ? metadata.user_id : null;
  const userId = fromMetadata ?? (await findUserIdForSubscription(admin, subscriptionId));
  if (!userId) {
    console.warn('Abonnement Stripe sans utilisateur rattaché', subscriptionId);
    return;
  }
  await upsertSubscription(env, admin, userId, object);
}

/** Webhook Stripe : corps brut obligatoire, signature vérifiée, événements idempotents. */
export async function handleStripeWebhook(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const report = inspectConfig(env);
  if (!report.config.supabase || !report.config.stripe) return configError(report.missing, cors);

  const rawBody = await request.text();
  const valid = await verifyStripeSignature(
    rawBody,
    request.headers.get('stripe-signature'),
    env.STRIPE_WEBHOOK_SECRET,
  );
  if (!valid) {
    return apiError(401, 'INVALID_STRIPE_SIGNATURE', 'Signature Stripe invalide.', undefined, cors);
  }

  let event: StripeObject;
  try {
    event = JSON.parse(rawBody) as StripeObject;
  } catch {
    return apiError(400, 'INVALID_JSON', 'Événement Stripe invalide.', undefined, cors);
  }
  const eventId = event.id;
  if (typeof eventId !== 'string' || !eventId) {
    return apiError(400, 'VALIDATION_ERROR', 'Identifiant d’événement manquant.', undefined, cors);
  }

  const admin = adminSupabaseClient(env);
  const { data: existing, error: lookupError } = await admin
    .from('payment_events')
    .select('event_id,processed_at')
    .eq('event_id', eventId)
    .maybeSingle();
  if (lookupError) return apiError(500, 'DATABASE_ERROR', 'Impossible de vérifier l’événement.', undefined, cors);

  if (existing?.processed_at) return json({ received: true, duplicate: true }, 200, cors);

  if (!existing) {
    const { error: insertError } = await admin.from('payment_events').insert({
      event_id: eventId,
      type: typeof event.type === 'string' ? event.type : 'unknown',
      payload: event,
    });
    if (insertError) return apiError(500, 'DATABASE_ERROR', 'Impossible d’enregistrer l’événement.', undefined, cors);
  }

  try {
    await processStripeEvent(env, admin, event);
    await admin
      .from('payment_events')
      .update({ processed_at: new Date().toISOString(), last_error: null })
      .eq('event_id', eventId);
    return json({ received: true }, 200, cors);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Erreur inconnue';
    await admin.from('payment_events').update({ last_error: message.slice(0, 500) }).eq('event_id', eventId);
    console.error('Traitement webhook Stripe impossible', message);
    return apiError(
      500,
      'WEBHOOK_PROCESSING_ERROR',
      'Événement enregistré mais non traité.',
      { eventId },
      cors,
    );
  }
}
