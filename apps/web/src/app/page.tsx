import Link from 'next/link';
import {
  BillingIcon,
  BroadcastIcon,
  ChannelIcon,
  ExternalIcon,
  VideoIcon,
} from '@/components/icons';
import { formatMonthlyPrice, PLAN_CATALOG } from '@/lib/plans';

const features = [
  {
    title: 'Bibliothèque vidéo privée',
    description: 'Importez vos fichiers dans un stockage R2 privé. Chaque lecture est signée et contrôlée.',
    icon: VideoIcon,
  },
  {
    title: 'Diffusion continue',
    description: 'Le moteur FFmpeg tourne sur un VPS dédié. Le statut « en direct » n’apparaît qu’après confirmation réelle du moteur.',
    icon: BroadcastIcon,
  },
  {
    title: 'Chaînes YouTube connectées',
    description: 'Autorisez YouTube en OAuth, gérez vos chaînes et leurs jetons chiffrés depuis votre espace.',
    icon: ChannelIcon,
  },
  {
    title: 'Quotas maîtrisés',
    description: 'Vidéos, diffusions simultanées, stockage et egress sont suivis en temps réel dans votre abonnement.',
    icon: BillingIcon,
  },
];

const steps = [
  'Importez vos vidéos depuis « Mes vidéos ».',
  'Connectez votre chaîne YouTube depuis « Mes chaînes ».',
  'Créez une diffusion et laissez le moteur diffuser en continu.',
];

const faq = [
  {
    question: 'Puis-je commencer gratuitement ?',
    answer: 'Oui. L’offre Gratuit permet d’importer 5 vidéos et de créer 2 diffusions. Aucune carte bancaire n’est demandée pour l’inscription.',
  },
  {
    question: 'Comment fonctionne le paiement ?',
    answer: 'Les abonnements Pro et Business sont gérés par PayPal. Aucune donnée de carte ne transite par STREAM24 et le plan est activé après vérification du webhook signé.',
  },
  {
    question: 'Que se passe-t-il si j’épuise mon egress ?',
    answer: 'La lecture est bloquée avant le transfert des octets. Votre tableau de bord affiche la consommation et vous pouvez changer d’offre à tout moment.',
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-app-bg text-app-text">
      <header className="sticky top-0 z-40 border-b border-app-border bg-app-panel/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <Link href="/" className="flex items-center gap-3 font-bold tracking-tight">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-500 text-xs text-white">S24</span>
            STREAM24
          </Link>
          <nav aria-label="Navigation du site" className="hidden items-center gap-7 text-sm text-app-muted md:flex">
            <a href="#fonctionnalites" className="hover:text-app-text">Fonctionnalités</a>
            <a href="#fonctionnement" className="hover:text-app-text">Comment ça marche</a>
            <a href="#tarifs" className="hover:text-app-text">Tarifs</a>
            <a href="#faq" className="hover:text-app-text">FAQ</a>
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <Link href="/login" className="hidden text-app-muted hover:text-app-text sm:inline">
              Se connecter
            </Link>
            <Link
              href="/register?plan=free"
              className="rounded-xl bg-brand-500 px-4 py-2.5 font-semibold text-white hover:bg-brand-600"
            >
              Commencer
            </Link>
          </div>
        </div>
      </header>

      <main id="contenu">
        <section className="relative overflow-hidden border-b border-app-border">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(56,189,248,0.14),transparent_55%)]" />
          <div className="relative mx-auto grid max-w-7xl gap-12 px-5 py-20 sm:px-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-center lg:py-28">
            <div>
              <p className="mb-5 inline-flex rounded-full border border-brand-500/40 bg-brand-500/10 px-3 py-1 text-xs font-semibold text-brand-400">
                SaaS de diffusion vidéo 24/7
              </p>
              <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl lg:text-6xl">
                Vos vidéos, en continu sur YouTube.
              </h1>
              <p className="mt-6 max-w-xl text-lg text-app-muted">
                STREAM24 importe votre bibliothèque, connecte votre chaîne et diffuse vos vidéos en boucle. Vous gardez le contrôle sur chaque diffusion.
              </p>
              <div className="mt-9 flex flex-wrap gap-4">
                <Link
                  href="/register?plan=free"
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-5 py-3 font-semibold text-white hover:bg-brand-600"
                >
                  Créer un compte gratuit
                  <ExternalIcon width={16} height={16} />
                </Link>
                <Link
                  href="#tarifs"
                  className="inline-flex items-center rounded-xl border border-app-border px-5 py-3 font-semibold hover:bg-app-panel-2"
                >
                  Voir les offres
                </Link>
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-app-muted">
                <li>Paiement PayPal</li>
                <li>Aucune carte requise pour commencer</li>
                <li>État de diffusion confirmé par le moteur</li>
              </ul>
            </div>

            <div className="rounded-3xl border border-app-border bg-app-panel/70 p-6 shadow-2xl shadow-black/20 sm:p-8">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-app-border" />
                  <span className="h-2.5 w-2.5 rounded-full bg-app-border" />
                  <span className="h-2.5 w-2.5 rounded-full bg-app-border" />
                </div>
                <span className="text-xs text-app-muted">Votre espace STREAM24</span>
              </div>
              <div className="mt-8 space-y-4">
                <div className="flex items-center gap-4 rounded-2xl border border-app-border bg-app-panel-2 p-4">
                  <VideoIcon className="shrink-0 text-brand-400" />
                  <div>
                    <p className="text-sm font-semibold">Bibliothèque vidéo</p>
                    <p className="text-xs text-app-muted">Import, stockage privé et aperçus signés</p>
                  </div>
                </div>
                <div className="flex items-center gap-4 rounded-2xl border border-app-border bg-app-panel-2 p-4">
                  <ChannelIcon className="shrink-0 text-brand-400" />
                  <div>
                    <p className="text-sm font-semibold">Chaîne YouTube</p>
                    <p className="text-xs text-app-muted">Connexion OAuth et jetons chiffrés</p>
                  </div>
                </div>
                <div className="flex items-center gap-4 rounded-2xl border border-app-border bg-app-panel-2 p-4">
                  <BroadcastIcon className="shrink-0 text-brand-400" />
                  <div>
                    <p className="text-sm font-semibold">Moteur de diffusion</p>
                    <p className="text-xs text-app-muted">Heartbeat vérifié, journaux et arrêt commandé</p>
                  </div>
                </div>
              </div>
              <div className="mt-8 rounded-xl border border-brand-500/30 bg-brand-500/10 p-4 text-center text-sm text-brand-400">
                Une seule plateforme pour importer, diffuser et suivre vos flux.
              </div>
            </div>
          </div>
        </section>

        <section id="fonctionnalites" className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
          <h2 className="text-3xl font-bold tracking-tight">Une plateforme pensée pour la diffusion</h2>
          <p className="mt-3 max-w-2xl text-app-muted">
            Chaque étape est contrôlée par le Worker et le moteur FFmpeg : vous ne voyez un état de diffusion qu’après confirmation réelle.
          </p>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {features.map(({ title, description, icon: Icon }) => (
              <article key={title} className="rounded-2xl border border-app-border bg-app-panel/70 p-6">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-500/15">
                  <Icon className="text-brand-400" />
                </span>
                <h3 className="mt-5 font-semibold">{title}</h3>
                <p className="mt-2 text-sm text-app-muted">{description}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="fonctionnement" className="border-y border-app-border bg-app-panel/40">
          <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
            <h2 className="text-3xl font-bold tracking-tight">Comment ça marche</h2>
            <ol className="mt-10 grid gap-5 md:grid-cols-3">
              {steps.map((step, index) => (
                <li key={step} className="rounded-2xl border border-app-border bg-app-bg p-6">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-500 text-sm font-bold text-white">
                    {index + 1}
                  </span>
                  <p className="mt-5 text-sm leading-relaxed">{step}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="tarifs" className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
          <div className="text-center">
            <h2 className="text-3xl font-bold tracking-tight">Des offres simples et sans surprise</h2>
            <p className="mx-auto mt-3 max-w-2xl text-app-muted">
              Choisissez votre formule dès l’inscription. Le paiement est traité par PayPal, sans stockage de données bancaires.
            </p>
          </div>
          <div className="mt-12 grid gap-6 lg:grid-cols-3">
            {PLAN_CATALOG.map((plan) => (
              <article
                key={plan.code}
                className={`relative flex flex-col rounded-3xl border p-7 ${
                  plan.featured
                    ? 'border-brand-500/70 bg-brand-500/10'
                    : 'border-app-border bg-app-panel/70'
                }`}
              >
                {plan.featured && (
                  <span className="absolute right-6 top-6 rounded-full border border-brand-500/40 px-2.5 py-1 text-xs text-brand-400">
                    Le plus choisi
                  </span>
                )}
                <h3 className="text-xl font-semibold">{plan.name}</h3>
                <p className="mt-1 text-sm text-app-muted">{plan.tagline}</p>
                <p className="mt-6 text-4xl font-bold tracking-tight">
                  {formatMonthlyPrice(plan.priceCents)}
                  {plan.priceCents > 0 && <span className="text-base font-normal text-app-muted"> / mois</span>}
                </p>
                <ul className="mt-7 flex-1 space-y-3 text-sm">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2">
                      <span aria-hidden="true" className="text-brand-400">✓</span>
                      {feature}
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/register?plan=${plan.code}`}
                  className={`mt-8 inline-flex justify-center rounded-xl px-5 py-3 text-sm font-semibold ${
                    plan.featured
                      ? 'bg-brand-500 text-white hover:bg-brand-600'
                      : 'border border-app-border hover:bg-app-panel-2'
                  }`}
                >
                  {plan.code === 'free' ? 'Commencer gratuitement' : `Choisir ${plan.name}`}
                </Link>
              </article>
            ))}
          </div>
          <p className="mt-6 text-center text-xs text-app-muted">
            Tarifs en dollars américains. Aucun paiement n’est demandé à l’inscription : l’abonnement est activé après confirmation sur PayPal.
          </p>
        </section>

        <section id="faq" className="border-t border-app-border bg-app-panel/40">
          <div className="mx-auto max-w-3xl px-5 py-20 sm:px-8">
            <h2 className="text-3xl font-bold tracking-tight">Questions fréquentes</h2>
            <div className="mt-8 space-y-4">
              {faq.map((item) => (
                <details key={item.question} className="rounded-2xl border border-app-border bg-app-bg p-5">
                  <summary className="cursor-pointer font-semibold">{item.question}</summary>
                  <p className="mt-3 text-sm text-app-muted">{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-app-border">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-app-muted sm:px-8">
          <p>© {new Date().getFullYear()} STREAM24. Diffusion vidéo 24/7.</p>
          <div className="flex gap-6">
            <Link href="/login" className="hover:text-app-text">Connexion</Link>
            <Link href="/register?plan=free" className="hover:text-app-text">Inscription</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
