import Stripe from 'stripe';

// Singleton-Pattern für Stripe-Client
let stripeInstance: Stripe | null = null;
let isDemoMode = false;

export const getStripe = (): Stripe => {
  if (!stripeInstance) {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    
    if (!secretKey) {
      throw new Error('STRIPE_SECRET_KEY is not set in environment variables. Please configure it in your .env file.');
    }

    isDemoMode = secretKey.startsWith('sk_test_');

    if (isDemoMode) {
      console.warn('⚠️  Stripe: Running in TEST mode. Set STRIPE_SECRET_KEY with a live key for production.');
    }

    stripeInstance = new Stripe(secretKey, {
      apiVersion: '2023-10-16' as any,
      appInfo: {
        name: 'f0ck.org',
        version: '5.6.0',
      },
    });
  }

  return stripeInstance;
};

// Prüft ob Stripe im Demo-Modus läuft
export const isStripeDemoMode = (): boolean => {
  getStripe();
  return isDemoMode;
};

// Client-seitiger Stripe-Instance (für Frontend)
export const getStripePublic = async () => {
  const { loadStripe } = await import('@stripe/stripe-js');

  const publicKey = process.env.STRIPE_PUBLIC_KEY;

  if (!publicKey) {
    throw new Error('STRIPE_PUBLIC_KEY is not set in environment variables. Please configure it in your .env file.');
  }

  if (publicKey.startsWith('pk_test_')) {
    console.warn('⚠️  Stripe: Using TEST public key. Set STRIPE_PUBLIC_KEY with a live key for production.');
  }

  return loadStripe(publicKey);
};

export interface PremiumTierConfig {
  id: string;
  name: string;
  price: string;
  period: string;
  interval: string;
  rateLimit: number;
  maxApiKeys: number;
  maxPools: number;
  maxTagFavorites: number;
  features: string[];
  highlight?: boolean;
}

export const PREMIUM_TIERS: Record<string, PremiumTierConfig> = {
  free: {
    id: "free",
    name: "Free",
    price: "0",
    period: "forever",
    interval: "free",
    rateLimit: 30,
    maxApiKeys: 0,
    maxPools: 5,
    maxTagFavorites: 20,
    features: [
      "30 API requests/hour",
      "Basic upload limits (10MB GIFs)",
      "No custom styling",
      "Session-based auth only",
    ],
  },
  basic: {
    id: "basic",
    name: "Basic",
    price: "3",
    period: "month",
    interval: "monthly",
    rateLimit: 200,
    maxApiKeys: 1,
    maxPools: -1,
    maxTagFavorites: -1,
    features: [
      "200 API requests/hour",
      "Larger uploads (50MB GIFs)",
      "Colored nickname",
      "1 API key",
      "Ad-free",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    price: "7",
    period: "month",
    interval: "monthly",
    rateLimit: 1000,
    maxApiKeys: 3,
    maxPools: -1,
    maxTagFavorites: -1,
    highlight: true,
    features: [
      "1,000 API requests/hour",
      "Unlimited uploads",
      "Animated avatar frames",
      "3 API keys",
      "Priority support",
      "Original video quality",
    ],
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    price: "15",
    period: "month",
    interval: "monthly",
    rateLimit: 5000,
    maxApiKeys: 5,
    maxPools: -1,
    maxTagFavorites: -1,
    features: [
      "5,000 API requests/hour",
      "Everything in Pro",
      "Custom rate limits",
      "5 API keys",
      "Dedicated support",
      "Custom profile design",
    ],
  },
};

export const PREMIUM_PLANS = {
  monthly: {
    id: process.env.STRIPE_MONTHLY_PLAN_ID || '',
    name: 'Monthly Premium',
    price: '2.99',
    period: 'month',
    interval: 'month',
    savings: ''
  },
  quarterly: {
    id: process.env.STRIPE_QUARTERLY_PLAN_ID || '',
    name: 'Quarterly Premium',
    price: '7.99',
    period: 'quarter',
    interval: 'quarter',
    savings: 'Save ~11%'
  },
  halfyearly: {
    id: process.env.STRIPE_HALFYEARLY_PLAN_ID || '',
    name: '6-Month Premium',
    price: '14.99',
    period: '6 months',
    interval: 'halfyearly',
    savings: 'Save ~17%'
  },
  yearly: {
    id: process.env.STRIPE_YEARLY_PLAN_ID || '',
    name: 'Yearly Premium',
    price: '24.99',
    period: 'year',
    interval: 'year',
    savings: 'Save ~31%'
  }
};

/** Plan key -> expected amount in minor units (cents). */
export function expectedAmountCents(plan: string): number | null {
  const config = PREMIUM_PLANS[plan as keyof typeof PREMIUM_PLANS];
  if (!config) return null;
  const amount = Number.parseFloat(config.price);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

/** Reverse lookup: configured Stripe price id -> plan key. */
export function planForPriceId(priceId?: string | null): string | null {
  if (!priceId) return null;
  for (const [key, config] of Object.entries(PREMIUM_PLANS)) {
    if (config.id && config.id === priceId) return key;
  }
  return null;
}

/**
 * Milliseconds of a stored `premium.lastEventAt`, or 0 when absent/unparsable.
 * The webhook bookkeeping survives raw-collection writes as Date, ISO string
 * or epoch number depending on who wrote it, so all three are accepted.
 */
export function premiumEventTimestamp(
  value: Date | string | number | null | undefined,
): number {
  if (value === null || value === undefined || value === "") return 0;
  const parsed = value instanceof Date ? value : new Date(value);
  const time = parsed.getTime();
  return Number.isFinite(time) ? time : 0;
}

/**
 * Stripe does not guarantee delivery order. An event whose `created` time is
 * older than the newest applied billing event is a late arrival and must not
 * mutate subscription state. Exact replays are filtered separately by event id.
 */
export function isStalePremiumEvent(
  lastEventAt: Date | string | number | null | undefined,
  eventTimeMs: number,
): boolean {
  const last = premiumEventTimestamp(lastEventAt);
  return last > 0 && eventTimeMs < last;
}

// Hilfsfunktion zum Formatieren von Preisen
export const formatPrice = (amount: number, currency: string = 'eur') => {
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 2,
  }).format(amount);
};
