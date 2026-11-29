import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../types';
import { authenticate } from '../lib/auth';
import { getBillingSnapshot } from '../lib/billing';
import { inspectConfig } from '../lib/config';
import { paypalDate, paypalRequest, verifyPaypalWebhook } from '../lib/paypal';
import { isRateLimited } from '../lib/rate-limit';
import { apiError, configError, json } from '../lib/responses';
import { adminSupabaseClient, userSupabaseClient } from '../lib/supabase';

const checkoutSchema = z.object({ planCode: z.enum(['pro', 'business']) });
const supportedEvents = new Set([
  'BILLING.SUBSCRIPTION.ACTIVATED',
  'BILLING.SUBSCRIPTION.UPDATED',
  'BILLING.SUBSCRIPTION.SUSPENDED',
  'BILLING.SUBSCRIPTION.CANCELLED',
  'BILLING.SUBSCRIPTION.EXPIRED',
]);

type PayPalObject = Record<string, any>;

function frontendBase(env: Env): string {
  return (env.FRONTEND_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

function paypalAccountBase(env: Env): string {
  return env.PAYPAL_MODE === 'live' ? 'https://www.paypal.com' : 'https://www.sandbox.paypal.com';
}

function planIdForPlan(env: Env, code: 'pro' | 'business'): string | undefined {
  return code === 'pro' ? env.PAYPAL_PLAN_PRO : env.PAYPAL_PLAN_BUSINESS;
}

function planCodeFromPlanId(env: Env, planId: string | null): 'pro' | 'business' | null {
  if (!planId) return null;
  if (planId === env.PAYPAL_PLAN_PRO) return 'pro';
  if (planId === env.PAYPAL_PLAN_BUSINESS) return 'business';
  return null;
}

function internalStatus(status: unknown): string {
  const value = typeof status === 'string' ? status.toUpperCase() : '';
  if (value === 'ACTIVE') return 'active';
  if (value === 'SUSPENDED') return 'suspended';
  if (value === 'CANCELLED') return 'canceled';
  if (value === 'EXPIRED') return 'expired';
  return value.toLowerCase() || 'incomplete';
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
  if (!report.config.supabase || !report.config.paypal) return configError(report.missing, cors);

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
  const planId = planIdForPlan(env, planCode);
  if (!planId) return configError(report.missing, cors);

  const supabase = userSupabaseClient(env, token);
  const [{ data: plan }, { data: profile }] = await Promise.all([
    supabase.from('plans').select('code,name').eq('code', planCode).eq('active', true).maybeSingle(),
    supabase.from('profiles').select('email,paypal_customer_id').eq('id', userId).maybeSingle(),
  ]);
  if (!plan) return apiError(404, 'PLAN_NOT_FOUND', 'Offre indisponible.', undefined, cors);
  if (!profile) return apiError(404, 'PROFILE_NOT_FOUND', 'Profil introuvable.', undefined, cors);

  const payload: PayPalObject = {
    plan_id: planId,
    custom_id: userId,
    application_context: {
      brand_name: 'STREAM24',
      locale: 'fr-FR',
      shipping_preference: 'NO_SHIPPING',
      user_action: 'SUBSCRIBE_NOW',
      return_url: `${frontendBase(env)}/abonnement?checkout=success`,
      cancel_url: `${frontendBase(env)}/abonnement?checkout=cancel`,
      payment_method: {
        payer_selected: 'PAYPAL',
        payee_preferred: 'IMMEDIATE_PAYMENT_REQUIRED',
      },
    },
  };
  if (profile.email) {
    payload.subscriber = {
      email_address: profile.email,
      ...(profile.paypal_customer_id ? { payer_id: profile.paypal_customer_id } : {}),
    };
  }

  const subscription = await paypalRequest(
    env,
    'POST',
    '/v1/billing/subscriptions',
    payload,
    {
      'PayPal-Request-Id': crypto.randomUUID(),
      Prefer: 'return=representation',
    },
  );
  const approve = (subscription.links ?? []).find(
    (link: PayPalObject) => link?.rel === 'approve' && typeof link.href === 'string',
  ) as PayPalObject | undefined;
  if (!approve) {
    return apiError(502, 'PAYPAL_ERROR', 'PayPal n’a pas renvoyé d’URL de paiement.', undefined, cors);
  }
  return json({ url: approve.href, subscriptionId: subscription.id ?? null }, 200, cors);
}

/**
 * PayPal ne fournit pas de portail d'abonnement hébergé équivalent à Stripe.
 * On redirige vers la gestion des paiements automatiques du compte PayPal du client.
 */
export async function handleBillingPortal(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const auth = await authenticate(request, env, cors);
  if (!auth.ok) return auth.response;
  const { userId } = auth.context;

  const report = inspectConfig(env);
  if (!report.config.supabase || !report.config.paypal) return configError(report.missing, cors);

  const { data: subscription } = await userSupabaseClient(env, auth.context.token)
    .from('subscriptions')
    .select('paypal_subscription_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (!subscription?.paypal_subscription_id) {
    return apiError(
      409,
      'CUSTOMER_NOT_FOUND',
      'La gestion sera disponible après la première confirmation de paiement.',
      undefined,
      cors,
    );
  }

  return json({ url: `${paypalAccountBase(env)}/myaccount/autopay/` }, 200, cors);
}

async function findUserIdForSubscription(
  admin: SupabaseClient,
  subscriptionId: string,
): Promise<string | null> {
  const { data } = await admin
    .from('subscriptions')
    .select('user_id')
    .eq('paypal_subscription_id', subscriptionId)
    .maybeSingle();
  return data?.user_id ?? null;
}

async function upsertPaypalSubscription(
  env: Env,
  admin: SupabaseClient,
  userId: string,
  subscription: PayPalObject,
): Promise<void> {
  const subscriptionId = subscription.id;
  if (typeof subscriptionId !== 'string' || !subscriptionId) return;

  const customId = typeof subscription.custom_id === 'string' ? subscription.custom_id : null;
  const resolvedUserId = customId && z.uuid().safeParse(customId).success ? customId : userId;

  const paypalPlanId = typeof subscription.plan_id === 'string' ? subscription.plan_id : null;
  const planCode = planCodeFromPlanId(env, paypalPlanId);
  let internalPlanId: string | null = null;
  if (planCode) {
    const { data: plan } = await admin
      .from('plans')
      .select('id')
      .eq('code', planCode)
      .eq('active', true)
      .maybeSingle();
    internalPlanId = plan?.id ?? null;
  }

  const subscriber = (subscription.subscriber ?? {}) as PayPalObject;
  const payerId = typeof subscriber.payer_id === 'string' ? subscriber.payer_id : null;
  const payerEmail = typeof subscriber.email_address === 'string' ? subscriber.email_address : null;
  if (payerId) {
    await admin.from('profiles').update({ paypal_customer_id: payerId }).eq('id', resolvedUserId);
  }

  const billingInfo = (subscription.billing_info ?? {}) as PayPalObject;
  const { error } = await admin.from('subscriptions').upsert(
    {
      user_id: resolvedUserId,
      plan_id: internalPlanId,
      paypal_subscription_id: subscriptionId,
      paypal_plan_id: paypalPlanId,
      paypal_payer_id: payerId,
      status: internalStatus(subscription.status),
      current_period_start: paypalDate(subscription.start_time ?? subscription.create_time),
      current_period_end: paypalDate(billingInfo.next_billing_time),
      cancel_at_period_end: false,
      metadata: {
        user_id: resolvedUserId,
        plan_code: planCode,
        payer_email: payerEmail,
        payer_id: payerId,
      },
    },
    { onConflict: 'user_id' },
  );
  if (error) throw new Error(error.message);
  if (!internalPlanId) {
    console.warn('Abonnement PayPal reçu sans plan correspondant', subscriptionId, paypalPlanId);
  }
}

async function processPaypalEvent(env: Env, admin: SupabaseClient, event: PayPalObject): Promise<void> {
  const type = typeof event.type === 'string' ? event.type : '';
  if (!supportedEvents.has(type)) return;

  const resource = (event.resource ?? {}) as PayPalObject;
  const subscriptionId = resource.id;
  if (typeof subscriptionId !== 'string' || !subscriptionId) return;

  const customId = typeof resource.custom_id === 'string' ? resource.custom_id : null;
  const fromCustomId = customId && z.uuid().safeParse(customId).success ? customId : null;
  const userId = fromCustomId ?? (await findUserIdForSubscription(admin, subscriptionId));
  if (!userId) {
    console.warn('Abonnement PayPal sans utilisateur rattaché', subscriptionId);
    return;
  }

  let subscription = resource;
  if (!resource.plan_id || !resource.billing_info || !resource.subscriber) {
    const fetched = await paypalRequest(
      env,
      'GET',
      `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`,
    );
    subscription = { ...fetched, ...resource, status: resource.status ?? fetched.status };
  }
  await upsertPaypalSubscription(env, admin, userId, subscription);
}

/** Webhook PayPal : signature vérifiée via l'API officielle, événements idempotents. */
export async function handlePaypalWebhook(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const report = inspectConfig(env);
  if (!report.config.supabase || !report.config.paypal) return configError(report.missing, cors);

  const rawBody = await request.text();
  let event: PayPalObject;
  try {
    event = JSON.parse(rawBody) as PayPalObject;
  } catch {
    return apiError(400, 'INVALID_JSON', 'Événement PayPal invalide.', undefined, cors);
  }

  const valid = await verifyPaypalWebhook(
    env,
    {
      authAlgo: request.headers.get('PAYPAL-AUTH-ALGO') ?? '',
      certUrl: request.headers.get('PAYPAL-CERT-URL') ?? '',
      transmissionId: request.headers.get('PAYPAL-TRANSMISSION-ID') ?? '',
      transmissionSig: request.headers.get('PAYPAL-TRANSMISSION-SIG') ?? '',
      transmissionTime: request.headers.get('PAYPAL-TRANSMISSION-TIME') ?? '',
    },
    rawBody,
  );
  if (!valid) {
    return apiError(401, 'INVALID_PAYPAL_SIGNATURE', 'Signature PayPal invalide.', undefined, cors);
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
    await processPaypalEvent(env, admin, event);
    await admin
      .from('payment_events')
      .update({ processed_at: new Date().toISOString(), last_error: null })
      .eq('event_id', eventId);
    return json({ received: true }, 200, cors);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Erreur inconnue';
    await admin.from('payment_events').update({ last_error: message.slice(0, 500) }).eq('event_id', eventId);
    console.error('Traitement webhook PayPal impossible', message);
    return apiError(
      500,
      'WEBHOOK_PROCESSING_ERROR',
      'Événement enregistré mais non traité.',
      { eventId },
      cors,
    );
  }
}
