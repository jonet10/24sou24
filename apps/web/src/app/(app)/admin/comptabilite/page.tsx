'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { ConfigError } from '@/components/ConfigError';
import { EmptyState, ErrorState, LoadingState } from '@/components/DataState';
import { WorkerApiError, getAdminAccounting, type AdminAccounting } from '@/lib/api';
import { formatBytes, formatDateTime } from '@/lib/format';
import { getSupabase } from '@/lib/supabase';

function formatMoney(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} $`;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-app-border bg-app-panel-2 p-4">
      <dt className="text-xs text-app-muted">{label}</dt>
      <dd className="mt-2 text-xl font-semibold">{value}</dd>
    </div>
  );
}

export default function AccountingPage() {
  const { user } = useAuth();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [data, setData] = useState<AdminAccounting | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getAdminAccounting());
    } catch (caught) {
      if (caught instanceof WorkerApiError && caught.code === 'CONFIG_MISSING') setConfigError(caught.message);
      else setError(caught instanceof Error ? caught.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const { client, configError: config } = getSupabase();
    if (!client || !user) {
      setConfigError(config);
      setLoading(false);
      return;
    }

    let active = true;
    void (async () => {
      const { data: profile, error: roleError } = await client
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
      if (!active) return;
      if (roleError) {
        setError(roleError.message);
        setLoading(false);
        return;
      }
      if (profile?.role !== 'admin') {
        setIsAdmin(false);
        setLoading(false);
        return;
      }
      setIsAdmin(true);
      await load();
    })();

    return () => {
      active = false;
    };
  }, [user, load]);

  return (
    <div className="space-y-7">
      <p className="text-sm text-app-muted">
        Revenus et consommation agrégés. Les montants sont calculés à partir des plans PayPal actifs : aucune donnée bancaire n’est stockée dans STREAM24.
      </p>
      <Link href="/admin" className="inline-block text-sm text-brand-400 underline">
        ← Retour à l’administration
      </Link>
      {configError && <ConfigError message={configError} />}
      {error && <ErrorState message={error} />}
      {loading && <LoadingState label="Vérification des droits et chargement de la comptabilité…" />}
      {isAdmin === false && <ErrorState message="Accès refusé. Cette section est réservée aux administrateurs." />}

      {isAdmin && data && !loading && (
        <>
          <section aria-labelledby="comptabilite-resume">
            <h2 id="comptabilite-resume" className="font-semibold">Résumé du mois</h2>
            <p className="mt-1 text-sm text-app-muted">
              Période commencée le {formatDateTime(data.summary.periodStart)}
            </p>
            <dl className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Abonnements payants" value={String(data.summary.payingSubscriptions)} />
              <Metric label="Revenu mensuel estimé" value={formatMoney(data.summary.mrrCents)} />
              <Metric label="Egress consommé" value={formatBytes(data.summary.egressBytes)} />
              <Metric label="Minutes diffusées" value={String(data.summary.streamMinutes)} />
            </dl>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              <Metric label="Événements PayPal reçus" value={String(data.summary.webhookEvents)} />
              <Metric label="Événements en erreur" value={String(data.summary.failedWebhookEvents)} />
            </dl>
          </section>

          <section aria-labelledby="comptabilite-abonnes">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="comptabilite-abonnes" className="font-semibold">Espace des abonnés</h2>
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-lg border border-app-border px-3 py-2 text-xs hover:bg-app-panel-2"
              >
                Actualiser
              </button>
            </div>
            <p className="mt-1 text-sm text-app-muted">
              {data.summary.totalSubscriptions} abonnement(s) enregistré(s). Le statut réel est confirmé par le webhook PayPal signé.
            </p>
            {data.subscribers.length === 0 ? (
              <div className="mt-5">
                <EmptyState
                  title="Aucun abonnement"
                  description="Les nouveaux abonnés apparaîtront ici après confirmation PayPal."
                />
              </div>
            ) : (
              <div className="mt-5 overflow-x-auto rounded-2xl border border-app-border">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-app-panel-2 text-xs uppercase text-app-muted">
                    <tr>
                      <th className="px-4 py-3">Utilisateur</th>
                      <th className="px-4 py-3">Offre</th>
                      <th className="px-4 py-3">Statut</th>
                      <th className="px-4 py-3">Montant</th>
                      <th className="px-4 py-3">Fin de période</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.subscribers.map((subscriber) => (
                      <tr key={subscriber.userId} className="border-t border-app-border">
                        <td className="px-4 py-3">{subscriber.email ?? subscriber.userId}</td>
                        <td className="px-4 py-3">{subscriber.plan}</td>
                        <td className="px-4 py-3">
                          <span className={subscriber.active ? 'text-success-500' : 'text-app-muted'}>
                            {subscriber.active ? 'Actif' : subscriber.status}
                          </span>
                          {subscriber.cancelAtPeriodEnd && (
                            <span className="ml-2 text-xs text-amber-400">résiliation programmée</span>
                          )}
                        </td>
                        <td className="px-4 py-3">{formatMoney(subscriber.priceCents)}</td>
                        <td className="px-4 py-3">{formatDateTime(subscriber.currentPeriodEnd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-labelledby="comptabilite-evenements">
            <h2 id="comptabilite-evenements" className="font-semibold">Derniers événements PayPal</h2>
            {data.events.length === 0 ? (
              <div className="mt-5">
                <EmptyState
                  title="Aucun événement"
                  description="Aucun webhook PayPal reçu pour l’instant."
                />
              </div>
            ) : (
              <ul className="mt-5 space-y-2">
                {data.events.map((event) => (
                  <li
                    key={event.eventId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-app-border bg-app-panel/70 px-4 py-3 text-sm"
                  >
                    <span>{event.type}</span>
                    <span className="text-app-muted">
                      {formatDateTime(event.createdAt)}
                      {event.lastError ? ` · erreur : ${event.lastError}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
