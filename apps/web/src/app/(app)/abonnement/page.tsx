'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ConfigError } from '@/components/ConfigError';
import { ErrorState, LoadingState } from '@/components/DataState';
import {
  PLAN_PRICE_CENTS,
  WorkerApiError,
  createBillingPortalSession,
  createCheckoutSession,
  getBillingStatus,
  type BillingPlan,
  type BillingStatus,
} from '@/lib/api';
import { formatBytes, formatDateTime } from '@/lib/format';
import { PLAN_CATALOG, isPlanCode } from '@/lib/plans';

const GIB = 1024 * 1024 * 1024;

function percent(used: number, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

function formatPrice(cents: number): string {
  if (!cents) return 'Gratuit';
  return `${(cents / 100).toFixed(2).replace('.', ',')} $ / mois`;
}

function UsageBar({ label, used, limit }: { label: string; used: string; limit: number }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-app-muted">{label}</span>
        <span>{used}</span>
      </div>
      <div
        role="progressbar"
        aria-label={`Utilisation ${label}`}
        aria-valuenow={limit}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-2 h-2 overflow-hidden rounded-full bg-app-panel-2"
      >
        <div className="h-full rounded-full bg-brand-500" style={{ width: `${limit}%` }} />
      </div>
    </div>
  );
}

function PlanCard({
  plan,
  current,
  busy,
  onSubscribe,
  onPortal,
}: {
  plan: BillingPlan;
  current: boolean;
  busy: boolean;
  onSubscribe: () => void;
  onPortal: () => void;
}) {
  const paid = plan.code !== 'free';
  return (
    <article
      className={`flex flex-col rounded-2xl border p-6 ${
        current ? 'border-brand-500/60 bg-brand-500/10' : 'border-app-border bg-app-panel/70'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">{plan.name}</h3>
        {current && (
          <span className="rounded-full border border-brand-500/40 px-2.5 py-1 text-xs text-brand-400">
            Offre actuelle
          </span>
        )}
      </div>
      <p className="mt-2 min-h-10 text-sm text-app-muted">{plan.description ?? '—'}</p>
      <p className="mt-2 text-lg font-semibold text-brand-400">
        {formatPrice(PLAN_PRICE_CENTS[plan.code] ?? 0)}
      </p>
      <ul className="mt-5 space-y-2 text-sm">
        <li>{plan.max_videos} vidéos</li>
        <li>{plan.max_streams} diffusions · {plan.max_concurrent_streams} simultanées</li>
        <li>{formatBytes(plan.max_storage_bytes)} de stockage</li>
        <li>{plan.monthly_egress_gb} Gio d’egress par mois</li>
      </ul>
      <div className="mt-auto pt-6">
        {current && paid ? (
          <button
            type="button"
            onClick={onPortal}
            disabled={busy}
            className="w-full rounded-xl border border-app-border px-4 py-2.5 text-sm font-semibold hover:bg-app-panel-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Gérer sur PayPal
          </button>
        ) : current ? (
          <p className="text-center text-xs text-app-muted">Aucun paiement requis</p>
        ) : (
          <button
            type="button"
            onClick={onSubscribe}
            disabled={busy}
            className="w-full rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? 'Redirection…' : `Choisir ${plan.name}`}
          </button>
        )}
      </div>
    </article>
  );
}

function BillingContent() {
  const searchParams = useSearchParams();
  const checkout = searchParams.get('checkout');
  const requestedPlan = searchParams.get('plan');
  const selectedOffer = isPlanCode(requestedPlan)
    ? PLAN_CATALOG.find((offer) => offer.code === requestedPlan)
    : undefined;
  const [data, setData] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    checkout === 'success'
      ? 'Abonnement confirmé par PayPal. Le plan sera activé dès réception du webhook sécurisé.'
      : checkout === 'cancel'
        ? 'Paiement annulé : aucun abonnement n’a été créé.'
        : selectedOffer && selectedOffer.code !== 'free'
          ? `Offre ${selectedOffer.name} choisie à l’inscription. Cliquez sur « Choisir ${selectedOffer.name} » pour activer votre abonnement PayPal.`
          : null,
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getBillingStatus());
    } catch (caught) {
      if (caught instanceof WorkerApiError && caught.code === 'CONFIG_MISSING') {
        setConfigError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : 'Chargement impossible.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function subscribe(planCode: 'pro' | 'business') {
    setBusy(planCode);
    setError(null);
    try {
      const { url } = await createCheckoutSession(planCode);
      window.location.assign(url);
    } catch (caught) {
      if (caught instanceof WorkerApiError && caught.code === 'CONFIG_MISSING') {
        setConfigError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : 'Paiement impossible.');
      }
      setBusy(null);
    }
  }

  async function openPortal() {
    setBusy('portal');
    setError(null);
    try {
      const { url } = await createBillingPortalSession();
      window.location.assign(url);
    } catch (caught) {
      if (caught instanceof WorkerApiError && caught.code === 'CONFIG_MISSING') {
        setConfigError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : 'Portail indisponible.');
      }
      setBusy(null);
    }
  }

  const egressLimitBytes = (data?.billing.quotas.monthly_egress_gb ?? 0) * GIB;

  return (
    <div className="space-y-7">
      <p className="text-sm text-app-muted">
        Espace abonnés : choisissez une offre pour diffuser vos vidéos en continu. Le paiement est géré par PayPal.
      </p>
      {configError && <ConfigError message={configError} />}
      {error && <ErrorState message={error} />}
      {notice && (
        <p role="status" className="rounded-xl border border-brand-500/40 bg-brand-500/10 p-3 text-sm text-brand-400">
          {notice}
        </p>
      )}
      {loading && <LoadingState label="Chargement de votre abonnement…" />}

      {data && (
        <>
          <section className="rounded-2xl border border-app-border bg-app-panel/70 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-semibold">Votre offre</h2>
                <p className="mt-1 text-sm text-app-muted">
                  {data.billing.plan.name}
                  {data.billing.plan.source === 'subscription' ? ' (abonnement actif)' : ' (quotas du profil)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-lg border border-app-border px-3 py-2 text-xs hover:bg-app-panel-2"
              >
                Actualiser
              </button>
            </div>
            <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-app-muted">Statut PayPal</dt>
                <dd className="mt-1">{data.billing.subscription?.status ?? 'Aucun abonnement payant'}</dd>
              </div>
              <div>
                <dt className="text-app-muted">Fin de période</dt>
                <dd className="mt-1">{formatDateTime(data.billing.subscription?.currentPeriodEnd)}</dd>
              </div>
              {data.billing.subscription?.cancelAtPeriodEnd && (
                <div className="sm:col-span-2">
                  <dt className="text-app-muted">Résiliation programmée</dt>
                  <dd className="mt-1 text-amber-400">
                    Votre accès payant reste actif jusqu’à la fin de la période. Aucun prélèvement supplémentaire.
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <section className="rounded-2xl border border-app-border bg-app-panel/70 p-6">
            <h2 className="font-semibold">Utilisation du mois</h2>
            <p className="mt-1 text-sm text-app-muted">
              Le quota d’egress est appliqué avant chaque lecture, y compris par le moteur FFmpeg.
            </p>
            <div className="mt-6 grid gap-5 sm:grid-cols-2">
              <UsageBar
                label="Vidéos"
                used={`${data.billing.usage.videos} / ${data.billing.quotas.max_videos}`}
                limit={percent(data.billing.usage.videos, data.billing.quotas.max_videos)}
              />
              <UsageBar
                label="Diffusions"
                used={`${data.billing.usage.streams} / ${data.billing.quotas.max_streams}`}
                limit={percent(data.billing.usage.streams, data.billing.quotas.max_streams)}
              />
              <UsageBar
                label="Stockage"
                used={`${formatBytes(data.billing.usage.storage_bytes)} / ${formatBytes(data.billing.quotas.max_storage_bytes)}`}
                limit={percent(data.billing.usage.storage_bytes, data.billing.quotas.max_storage_bytes)}
              />
              <UsageBar
                label="Egress"
                used={`${formatBytes(data.billing.usage.egress_bytes)} / ${formatBytes(egressLimitBytes)}`}
                limit={percent(data.billing.usage.egress_bytes, egressLimitBytes)}
              />
            </div>
          </section>

          <section aria-labelledby="offres">
            <h2 id="offres" className="font-semibold">Choisir une offre</h2>
            <p className="mt-1 text-sm text-app-muted">
              Le paiement est traité par PayPal. Aucune donnée de paiement ne transite par STREAM24.
            </p>
            <div className="mt-5 grid gap-5 lg:grid-cols-3">
              {data.plans.map((plan) => (
                <PlanCard
                  key={plan.code}
                  plan={plan}
                  current={plan.code === data.billing.plan.code}
                  busy={busy === plan.code || (busy === 'portal' && plan.code === data.billing.plan.code)}
                  onSubscribe={() => void subscribe(plan.code as 'pro' | 'business')}
                  onPortal={() => void openPortal()}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export default function BillingPage() {
  return (
    <Suspense fallback={<p className="text-sm text-app-muted">Chargement…</p>}>
      <BillingContent />
    </Suspense>
  );
}
