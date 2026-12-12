import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import dbConnect from '@/lib/db/mongodb';
import User from '@/models/User';
import MoneroPayment from '@/models/MoneroPayment';
import { getStripe } from '@/lib/stripe';
import { isEffectivePremium, type PremiumAccessUser } from '@/lib/premium-access';
import {
  normalizeHistory,
  normalizeSubscription,
  type MoneroTicketLike,
} from '@/lib/premium-subscription';

export const dynamic = 'force-dynamic';

/** Only these ticket fields are read; keeps the payload small. */
const TICKET_FIELDS =
  'plan usdAmount xmrAmount status createdAt confirmedAt txHash';

/** Stripe period end in milliseconds, from the subscription or its item. */
function subscriptionPeriodEndMs(subscription: any): number | null {
  const item = subscription?.items?.data?.[0];
  const seconds =
    subscription?.current_period_end ?? item?.current_period_end ?? null;
  return typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : null;
}

/**
 * GET /api/user/premium
 *
 * Unified, honest subscription view for the signed-in user:
 *   - `isPremium` / `premium` are kept for 6.x compatibility;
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
      .select('role isPremium premium')
      .lean();
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const payments = (await MoneroPayment.find({ userId: user._id })
      .select(TICKET_FIELDS)
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()) as unknown as MoneroTicketLike[];

    const subscription = normalizeSubscription(user, { payments });
    const history = normalizeHistory({
      invoices: user.premium?.invoices,
      payments,
      fallbackPlan: user.premium?.plan,
      limit: 50,
    });

    return NextResponse.json({
      // Kept for 6.x callers: effective entitlement, not the raw role.
      isPremium: isEffectivePremium(user as unknown as PremiumAccessUser),
      premium: user.premium || {
        isActive: false,
      },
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
