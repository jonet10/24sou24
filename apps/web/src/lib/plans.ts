/** Tarifs publics, identiques aux plans PayPal créés dans le dashboard. Aucun secret ici. */
export const PLAN_PRICE_CENTS: Record<string, number> = { free: 0, pro: 999, business: 2999 };

export interface PlanOffer {
  code: 'free' | 'pro' | 'business';
  name: string;
  tagline: string;
  priceCents: number;
  features: string[];
  featured?: boolean;
}

/** Quotas aligned sur supabase/migrations/0005_billing_and_egress.sql. */
export const PLAN_CATALOG: PlanOffer[] = [
  {
    code: 'free',
    name: 'Gratuit',
    tagline: 'Pour découvrir STREAM24.',
    priceCents: PLAN_PRICE_CENTS.free!,
    features: [
      '5 vidéos importées',
      '2 diffusions',
      '1 diffusion simultanée',
      '1 Gio de stockage',
      '5 Gio d’egress par mois',
    ],
  },
  {
    code: 'pro',
    name: 'Pro',
    tagline: 'Pour les créateurs réguliers.',
    priceCents: PLAN_PRICE_CENTS.pro!,
    featured: true,
    features: [
      '30 vidéos importées',
      '10 diffusions',
      '3 diffusions simultanées',
      '10 Gio de stockage',
      '100 Gio d’egress par mois',
    ],
  },
  {
    code: 'business',
    name: 'Business',
    tagline: 'Pour les chaînes 24/7.',
    priceCents: PLAN_PRICE_CENTS.business!,
    features: [
      '200 vidéos importées',
      '50 diffusions',
      '10 diffusions simultanées',
      '100 Gio de stockage',
      '1 000 Gio d’egress par mois',
    ],
  },
];

export function formatMonthlyPrice(cents: number): string {
  if (!cents) return '0 $';
  return `${(cents / 100).toFixed(2).replace('.', ',')} $`;
}

export function isPlanCode(value: string | null): value is PlanOffer['code'] {
  return value === 'free' || value === 'pro' || value === 'business';
}
