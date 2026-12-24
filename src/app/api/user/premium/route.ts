import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import dbConnect from '@/lib/db/mongodb';
import User from '@/models/User';
import MoneroPayment from '@/models/MoneroPayment';
import { getStripe } from '@/lib/stripe';
import {
  isEffectivePremium,
  premiumEffectiveEnd,
  type PremiumAccessUser,
} from '@/lib/premium-access';
import {
  normalizeHistory,
  normalizeSubscription,
  type MoneroTicketLike,
  type NormalizedSubscription,
  type PremiumStateLike,
} from '@/lib/premium-subscription';
import {
  viewerHidesAds,
  viewerKeepsOriginalVideo,
} from '@/lib/premium-limits';

export const dynamic = 'force-dynamic';

/** Only these ticket fields are read; keeps the payload small. */
const TICKET_FIELDS =
  'plan usdAmount xmrAmount status createdAt confirmedAt txHash';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The stored `premium` subdocument fields this route reads. */
interface StoredPremiumLike extends PremiumStateLike {
  tier?: string | null;
  hideAds?: boolean | null;
  maxGifSize?: boolean | null;
  keepOriginalVideoQuality?: boolean | null;
  bonusMs?: number | null;
  nicknameStyle?: unknown;
  avatarFrame?: string | null;
  font?: string | null;
}

/** Stripe period end in milliseconds, from the subscription or its item. */
function subscriptionPeriodEndMs(subscription: any): number | null {
  const item = subscription?.items?.data?.[0];
  const seconds =
    subscription?.current_period_end ?? item?.current_period_end ?? null;
  return typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : null;
}

/**
 * Whole days left in the current paid period, or null when no period end is
 * on record (lifetime / manual grant). Already-expired periods report 0.
 */
function daysLeftUntil(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const end = Date.parse(iso);
  if (!Number.isFinite(end)) return null;
  return Math.max(0, Math.ceil((end - now) / DAY_MS));
}

/**
 * Feature keys this account can actually use right now.
 *
 * Every key is derived from the same helper the feature itself checks with,
 * so the list can never promise something the product refuses:
 *   - autoTags            `autoTagAccessDecision` (premium or staff)
 *   - unlimitedPools      pool-limit.ts (free: 5 pools)
 *   - privatePools        POST/PUT /api/pools (403 "Private pools require Premium")
 *   - tagCategories       /api/user/tag-categories (403 for free)
 *   - apiKeys             /api/user/api-keys (403 for tier "free")
 *   - unlimitedMessages   message-limits.ts (free: 10 chats, 50 msgs/day)
 *   - gifUploads50mb      premium-limits.ts (free: 10 MB, premium: 50 MB)
 *   - originalVideoQuality `viewerKeepsOriginalVideo` (respects the opt-out)
 *   - adFree              `viewerHidesAds` (respects the opt-out)
 *   - supporterBadge      RoleBadge renders for premium-like roles
 */
function activeFeatureKeys(
  granted: boolean,
  role: string | null,
  premium: StoredPremiumLike | null,
): string[] {
  const features: string[] = [];

  // Capabilities gated on the effective entitlement.
  if (granted) {
    features.push(
      'autoTags',
      'unlimitedPools',
      'privatePools',
      'tagCategories',
      'apiKeys',
      'unlimitedMessages',
      // GIF size follows the same entitlement (getUploaderTier -> isEffectivePremium).
      'gifUploads50mb',
      'supporterBadge',
    );
  }

  // Perk switches that are opt-out and therefore not identical to `granted`.
  if (viewerHidesAds(granted, premium?.hideAds)) features.push('adFree');
  if (viewerKeepsOriginalVideo(granted, premium?.keepOriginalVideoQuality)) {
    features.push('originalVideoQuality');
  }

  return features;
}

/**
 * Public-safe view of the premium subdocument.
 *
 * Stripe identifiers (`customerId`, `subscriptionId`), invoice payloads and
 * webhook bookkeeping are deliberately dropped: the endpoint only answers
 * "what does this account have", never "which billing objects back it".
 */
function publicPremiumView(premium: StoredPremiumLike | null) {
  const effectiveEnd = premiumEffectiveEnd(premium);
  return {
    isActive: premium?.isActive === true,
    hideAds: premium?.hideAds,
    maxGifSize: premium?.maxGifSize,
    keepOriginalVideoQuality: premium?.keepOriginalVideoQuality,
    plan: premium?.plan ?? null,
    tier: premium?.tier ?? null,
    startDate: premium?.startDate ?? null,
    endDate:
      effectiveEnd.present && effectiveEnd.time !== null
        ? new Date(effectiveEnd.time).toISOString()
        : (premium?.endDate ?? null),
    cancelAtPeriodEnd: premium?.cancelAtPeriodEnd === true,
    stripeStatus: premium?.stripeStatus ?? null,
  };
}

/** Flat, additive convenience view derived from the normalized subscription. */
function flatStatus(
  subscription: NormalizedSubscription,
  granted: boolean,
  now: number,
) {
  return {
    active: granted,
    status: subscription.status,
    provider: subscription.provider,
    plan: subscription.plan,
    planLabel: subscription.planLabel,
    startDate: subscription.startedAt,
    endDate: subscription.currentPeriodEnd,
    daysLeft: daysLeftUntil(subscription.currentPeriodEnd, now),
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    canCancel: subscription.canCancel,
    canReactivate: subscription.canReactivate,
  };
}

/**
 * GET /api/user/premium
 *
 * Unified, honest subscription view for the signed-in user:
 *   - `isPremium` / `premium` are kept for 6.x compatibility (`premium` is a
 *     sanitised view — no Stripe ids, no invoice payloads);
 *   - the flat fields (`role`, `active`, `status`, `provider`, `plan`, `tier`,
 *     `startDate`, `endDate`, `daysLeft`, `cancelAtPeriodEnd`, `canCancel`,
 *     `canReactivate`) are the same data as `subscription`, without a nested
 *     lookup;
 *   - `features` lists the capability keys this account can actually use, and
 *     `styling` says which premium looks are configured;
 *   - `subscription` is the normalized live state (provider, status, plan,
 *     dates, cancel flags) derived from the Stripe state and the Monero
 *     tickets;
 *   - `history` merges Stripe invoices (CENTS) and Monero tickets (XMR) into
 *     one newest-first list, bounded to 50 entries.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    await dbConnect();

    // Lean so the legacy `isPremium` flag (not part of the schema) is still
    // visible to the entitlement check.
    const user = await User.findById(session.user.id)
      .select('role isPremium premium profileTheme')
      .lean();
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const payments = (await MoneroPayment.find({ userId: user._id })
      .select(TICKET_FIELDS)
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()) as unknown as MoneroTicketLike[];

    const now = Date.now();
    const subscription = normalizeSubscription(user, { payments, now });
    const history = normalizeHistory({
      invoices: user.premium?.invoices,
      payments,
      fallbackPlan: user.premium?.plan,
      limit: 50,
    });

    // Effective entitlement, not the raw role (a lapsed endDate wins).
    const granted = isEffectivePremium(user as unknown as PremiumAccessUser, now);
    const role = typeof user.role === 'string' ? user.role : null;
    const storedPremium = (user.premium ??
      null) as unknown as StoredPremiumLike | null;
    const flat = flatStatus(subscription, granted, now);

    return NextResponse.json({
      // Kept for 6.x callers: effective entitlement, not the raw role.
      isPremium: granted,
      /** Account role ("user" | "premium" | "moderator" | "admin" | "banned"). */
      role,
      // Additive flat fields — one place for "what do I have right now".
      ...flat,
      tier: storedPremium?.tier ?? null,
      /** Capability keys this account can use right now (see activeFeatureKeys). */
      features: activeFeatureKeys(granted, role, storedPremium),
      /**
       * Which premium looks are actually configured, so a UI can tell
       * "granted but unused" apart from "in use".
       */
      styling: {
        nicknameStyle: !!storedPremium?.nicknameStyle,
        avatarFrame: !!storedPremium?.avatarFrame,
        font: !!storedPremium?.font,
        profileHeader: !!user.profileTheme?.headerUrl,
      },
      /** Sanitised subdocument: no Stripe ids, no invoice payloads. */
      premium: publicPremiumView(storedPremium),
      subscription,
      history,
    });
  } catch (error) {
    console.error('Error fetching premium status:', error);
    return NextResponse.json(
      { error: 'Failed to fetch premium status' },
      { status: 500 },
    );
  }
}

/**
 * POST /api/user/premium
 *
 * Body: `{ action: "cancel" | "reactivate" }`.
 *
 * Stripe: flips `cancel_at_period_end` through a live API call and reflects
 * the returned subscription. Stripe errors are surfaced verbatim enough to act
 * on, and nothing is written locally when the API call fails - a cancellation
 * is never faked.
 *
 * Monero / manual / staff: no auto-renew exists, so there is nothing to cancel.
 * The route answers with the real expiry date and `canCancel: false`.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    if (action !== 'cancel' && action !== 'reactivate') {
      return NextResponse.json(
        { error: "Invalid action. Expected 'cancel' or 'reactivate'." },
        { status: 400 },
      );
    }

    await dbConnect();

    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Provider detection needs to know whether a period was actually paid in
    // XMR, so it does not call a Stripe subscription that does not exist.
    const confirmedXmr = await MoneroPayment.exists({
      userId: user._id,
      status: 'confirmed',
    });
    const payments: MoneroTicketLike[] = confirmedXmr
      ? [{ status: 'confirmed' }]
      : [];
    const before = normalizeSubscription(user, { payments });

    const stripeSubscriptionId = user.premium?.subscriptionId || null;

    const respondUnchanged = (message: string) =>
      NextResponse.json({
        success: true,
        noActionRequired: true,
        message,
        subscription: before,
      });

    if (action === 'cancel') {
      if (!stripeSubscriptionId || before.provider !== 'stripe') {
        if (before.status === 'expired' || before.provider === 'monero') {
          const until = before.currentPeriodEnd
            ? new Date(before.currentPeriodEnd).toISOString().slice(0, 10)
            : 'its end date';
          return respondUnchanged(
            before.status === 'expired'
              ? 'This subscription has already expired. There is nothing to cancel.'
              : `This subscription was paid in Monero and does not auto-renew. It expires on ${until}, so there is nothing to cancel - access simply ends on that date.`,
          );
        }
        if (before.provider === 'staff') {
          return respondUnchanged(
            'Staff access comes from your account role, not a billing subscription. There is nothing to cancel.',
          );
        }
        if (before.provider === null && before.status === 'active') {
          return respondUnchanged(
            'This premium access was granted manually and has no billing subscription. There is nothing to cancel.',
          );
        }
        return NextResponse.json(
          { error: 'No active subscription to cancel.' },
          { status: 400 },
        );
      }

      if (before.status === 'cancelling') {
        return NextResponse.json({
          success: true,
          message:
            'This subscription is already scheduled to end at the close of the current period.',
          subscription: before,
        });
      }

      if (before.status !== 'active') {
        return NextResponse.json(
          { error: 'This subscription is not active, so it cannot be cancelled.' },
          { status: 400 },
        );
      }

      const stripe = getStripe();
      const updated = await stripe.subscriptions
        .update(stripeSubscriptionId, { cancel_at_period_end: true })
        .catch((error: unknown) => {
          throw new StripeActionError(
            action,
            error instanceof Error ? error.message : 'Unknown Stripe error',
          );
        });

      // Reflect the API result locally only after it succeeded.
      if (!user.premium) user.premium = {} as NonNullable<typeof user.premium>;
      const premium = user.premium;
      premium.cancelAtPeriodEnd = true;
      premium.stripeStatus = updated.status;
      const periodEnd = subscriptionPeriodEndMs(updated);
      if (periodEnd) premium.endDate = new Date(periodEnd);
      await user.save();

      return NextResponse.json({
        success: true,
        message: periodEnd
          ? `Subscription cancelled. Premium stays active until ${new Date(periodEnd).toISOString().slice(0, 10)} and will not renew.`
          : 'Subscription cancelled. Premium stays active until the end of the current period and will not renew.',
        subscription: normalizeSubscription(user, { payments }),
      });
    }

    // action === 'reactivate'
    if (!stripeSubscriptionId || before.provider !== 'stripe') {
      return NextResponse.json(
        {
          error:
            'Only Stripe subscriptions can be reactivated. This subscription does not renew automatically.',
        },
        { status: 400 },
      );
    }

    if (!before.cancelAtPeriodEnd && before.status !== 'cancelling') {
      return NextResponse.json(
        { error: 'This subscription is not scheduled to be cancelled.' },
        { status: 400 },
      );
    }

    const stripe = getStripe();
    const updated = await stripe.subscriptions
      .update(stripeSubscriptionId, { cancel_at_period_end: false })
      .catch((error: unknown) => {
        throw new StripeActionError(
          action,
          error instanceof Error ? error.message : 'Unknown Stripe error',
        );
      });

    const premium = user.premium ?? (user.premium = {} as NonNullable<typeof user.premium>);
    premium.cancelAtPeriodEnd = false;
    premium.stripeStatus = updated.status;
    const periodEnd = subscriptionPeriodEndMs(updated);
    if (periodEnd) premium.endDate = new Date(periodEnd);
    await user.save();

    return NextResponse.json({
      success: true,
      message: 'Subscription reactivated. It will renew at the end of the period.',
      subscription: normalizeSubscription(user, { payments }),
    });
  } catch (error) {
    if (error instanceof StripeActionError) {
      console.error(`Error during Stripe ${error.action}:`, error.cause);
      return NextResponse.json(
        {
          error: `Stripe could not ${error.action === 'cancel' ? 'cancel' : 'reactivate'} this subscription: ${error.detail}. Nothing was changed on your account - try again, and contact support if it keeps failing.`,
        },
        { status: 502 },
      );
    }
    console.error('Error managing subscription:', error);
    return NextResponse.json(
      { error: 'Failed to manage subscription' },
      { status: 500 },
    );
  }
}

/** Wraps a Stripe failure so the handler can distinguish it from other errors. */
class StripeActionError extends Error {
  readonly action: 'cancel' | 'reactivate';
  readonly detail: string;

  constructor(action: 'cancel' | 'reactivate', detail: string) {
    super(`Stripe ${action} failed: ${detail}`);
    this.name = 'StripeActionError';
    this.action = action;
    this.detail = detail;
  }
}
