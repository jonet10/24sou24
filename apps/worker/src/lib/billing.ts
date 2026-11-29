import { adminSupabaseClient } from './supabase';
import type { Env } from '../types';

export interface BillingQuotas {
  max_videos: number;
  max_streams: number;
  max_concurrent_streams: number;
  max_storage_bytes: number;
  monthly_egress_gb: number;
}

export interface BillingSnapshot {
  provider: 'paypal';
  plan: {
    code: string;
    name: string;
    description: string | null;
    source: 'subscription' | 'default' | 'profile';
  };
  subscription: {
    status: string;
    paypalSubscriptionId: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  quotas: BillingQuotas;
  usage: {
    videos: number;
    storage_bytes: number;
    streams: number;
    egress_bytes: number;
  };
  profile: {
    role: 'user' | 'admin';
    paypalCustomerId: string | null;
  };
}

/** Lit les quotas effectifs (abonnement actif ou profil) via RPC service_role. */
export async function getBillingSnapshot(env: Env, userId: string): Promise<BillingSnapshot | null> {
  const admin = adminSupabaseClient(env);
  const { data, error } = await admin.rpc('get_billing_status', { p_user_id: userId });
  if (error || !data) {
    console.warn('Impossible de charger l’état de facturation', error?.message ?? 'réponse vide');
    return null;
  }
  return data as unknown as BillingSnapshot;
}

/** Réserve des octets d'egress de façon atomique ; refused = quota dépassé. */
export async function reserveEgress(
  env: Env,
  userId: string,
  bytes: number,
): Promise<{ ok: boolean; error?: string }> {
  const admin = adminSupabaseClient(env);
  const { data, error } = await admin.rpc('reserve_egress', { p_user_id: userId, p_bytes: bytes });
  if (error) return { ok: false, error: error.message };
  return { ok: data === true };
}
