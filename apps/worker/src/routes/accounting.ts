import { apiError, json } from '../lib/responses';
import { adminSupabaseClient } from '../lib/supabase';
import type { Env } from '../types';
import { requireAdmin } from './admin';

// Tarifs publics des offres, identiques à ceux des plans PayPal sandbox.
// Aucun montant n'est stocké dans la base : la source de vérité reste PayPal.
const PLAN_PRICE_CENTS: Record<string, number> = { pro: 999, business: 2999 };
const ACTIVE_STATUSES = new Set(['active', 'trialing']);

function priceCents(subscription: any, plansById: Map<string, any>, env: Env): number {
  const code = subscription.plan_id ? plansById.get(subscription.plan_id)?.code : null;
  if (code && PLAN_PRICE_CENTS[code]) return PLAN_PRICE_CENTS[code]!;
  if (subscription.paypal_plan_id === env.PAYPAL_PLAN_BUSINESS) return PLAN_PRICE_CENTS.business!;
  if (subscription.paypal_plan_id === env.PAYPAL_PLAN_PRO) return PLAN_PRICE_CENTS.pro!;
  return 0;
}

/**
 * Vue comptable réservée aux administrateurs : abonnements payants, revenu
 * mensuel récurrent estimé, événements PayPal reçus et consommation du mois.
 * Aucun secret ni payload brut de webhook n'est renvoyé au client.
 */
export async function handleAdminAccounting(request: Request, env: Env, cors: HeadersInit): Promise<Response> {
  const adminCheck = await requireAdmin(request, env, cors);
  if (!adminCheck.ok) return adminCheck.response;

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const admin = adminSupabaseClient(env);

  const [{ data: subscriptions, error: subscriptionsError }, { data: plans, error: plansError }, { data: profiles, error: profilesError }, { data: events, error: eventsError }, { data: usage, error: usageError }] =
    await Promise.all([
      admin
        .from('subscriptions')
        .select('user_id,plan_id,status,paypal_subscription_id,paypal_plan_id,cancel_at_period_end,current_period_start,current_period_end,created_at')
        .order('created_at', { ascending: false }),
      admin.from('plans').select('id,code,name,paypal_plan_id'),
      admin.from('profiles').select('id,email'),
      admin
        .from('payment_events')
        .select('event_id,type,processed_at,last_error,created_at')
        .order('created_at', { ascending: false })
        .limit(30),
      admin.from('usage_records').select('user_id,kind,quantity,unit').gte('period_start', monthStart),
    ]);

  if (subscriptionsError || plansError || profilesError || eventsError || usageError) {
    return apiError(500, 'DATABASE_ERROR', 'Impossible de charger la comptabilité.', undefined, cors);
  }

  const plansById = new Map((plans ?? []).map((plan) => [plan.id as string, plan]));
  const emailsById = new Map((profiles ?? []).map((profile) => [profile.id as string, profile.email as string | null]));

  const paying = (subscriptions ?? []).filter(
    (subscription) => ACTIVE_STATUSES.has(subscription.status) && (!subscription.current_period_end || new Date(subscription.current_period_end).getTime() > now.getTime()),
  );
  const mrrCents = paying.reduce((total, subscription) => total + priceCents(subscription, plansById, env), 0);

  let egressBytes = 0;
  let streamMinutes = 0;
  for (const row of usage ?? []) {
    if (row.kind === 'egress' && row.unit === 'bytes') egressBytes += Number(row.quantity ?? 0);
    if (row.kind === 'stream_minutes' && row.unit === 'minutes') streamMinutes += Number(row.quantity ?? 0);
  }

  const subscribers = (subscriptions ?? []).map((subscription) => {
    const price = priceCents(subscription, plansById, env);
    const active = ACTIVE_STATUSES.has(subscription.status);
    return {
      userId: subscription.user_id as string,
      email: emailsById.get(subscription.user_id as string) ?? null,
      plan: plansById.get(subscription.plan_id as string)?.code ?? 'inconnu',
      status: subscription.status as string,
      active,
      priceCents: price,
      cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
      currentPeriodEnd: subscription.current_period_end ?? null,
      paypalSubscriptionId: subscription.paypal_subscription_id ?? null,
    };
  });

  return json(
    {
      summary: {
        payingSubscriptions: paying.length,
        totalSubscriptions: subscribers.length,
        mrrCents,
        egressBytes: Math.round(egressBytes),
        streamMinutes: Math.round(streamMinutes),
        webhookEvents: (events ?? []).length,
        failedWebhookEvents: (events ?? []).filter((event) => Boolean(event.last_error)).length,
        periodStart: monthStart,
      },
      subscribers,
      events: (events ?? []).map((event) => ({
        eventId: event.event_id as string,
        type: event.type as string,
        processedAt: event.processed_at ?? null,
        lastError: event.last_error ?? null,
        createdAt: event.created_at as string,
      })),
    },
    200,
    cors,
  );
}
