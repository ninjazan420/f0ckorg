'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import {
  Loader2,
  Download,
  Calendar,
  CreditCard,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Crown,
  Shield,
  Wallet,
} from 'lucide-react';
import { format } from 'date-fns';
import { enUS } from 'date-fns/locale';
import { toast } from 'sonner';
import PremiumButton from '@/components/PremiumButton';
import {
  formatHistoryAmount,
  type NormalizedHistoryEntry,
  type NormalizedSubscription,
} from '@/lib/premium-subscription';

/** Response of `GET /api/user/premium` (7.0.0 shape). */
interface SubscriptionResponse {
  isPremium: boolean;
  subscription: NormalizedSubscription;
  history: NormalizedHistoryEntry[];
}

const PROVIDER_LABEL: Record<
  NonNullable<NormalizedSubscription['provider']>,
  string
> = {
  stripe: 'Card · Stripe',
  monero: 'Monero (XMR)',
  staff: 'Staff access',
};

const STATUS_LABEL: Record<NormalizedSubscription['status'], string> = {
  active: 'Active Subscription',
  cancelling: 'Ends at period close',
  expired: 'Subscription expired',
  none: 'No active subscription',
};

function formatDate(value: string | null): string {
  if (!value) return 'Unknown';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Unknown';
  return format(date, 'PPP', { locale: enUS });
}

export function PremiumPanel() {
  const { data: session } = useSession();
  const [data, setData] = useState<SubscriptionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isReactivating, setIsReactivating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch('/api/user/premium', { cache: 'no-store' });
    if (!response.ok) {
      throw new Error('Failed to fetch premium status');
    }
    const payload = (await response.json()) as SubscriptionResponse;
    setData(payload);
    return payload;
  }, []);

  useEffect(() => {
    if (!session?.user) return;

    let cancelled = false;
    (async () => {
      try {
        const payload = await load();
        if (cancelled) return;
        setData(payload);
        setLoadError(false);
      } catch (error) {
        console.error('Error fetching premium info:', error);
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session, retryCount, load]);

  const runAction = async (action: 'cancel' | 'reactivate') => {
    setActionError(null);
    try {
      const response = await fetch('/api/user/premium', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        const message =
          payload?.error || `Failed to ${action} subscription.`;
        setActionError(message);
        toast.error(message);
        return;
      }

      if (payload?.noActionRequired) {
        // Monero/manual/staff: nothing was cancelled, and nothing pretends to be.
        toast.message(payload.message || 'No action was required.');
      } else {
        toast.success(
          payload?.message ||
            (action === 'cancel'
              ? 'Subscription cancelled.'
              : 'Subscription reactivated.'),
        );
      }

      await load();
    } catch (error) {
      console.error(`Error during ${action}:`, error);
      const message = `Failed to ${action} subscription. Check your connection and retry.`;
      setActionError(message);
      toast.error(message);
    }
  };

  const handleCancelSubscription = async () => {
    if (
      !confirm(
        'Cancel your premium subscription? You keep access until the end of the current period and it will not renew.',
      )
    ) {
      return;
    }
    setIsCancelling(true);
    try {
      await runAction('cancel');
    } finally {
      setIsCancelling(false);
    }
  };

  const handleReactivateSubscription = async () => {
    setIsReactivating(true);
    try {
      await runAction('reactivate');
    } finally {
      setIsReactivating(false);
    }
  };

  if (!session?.user) return null;

  if (isLoading) {
    return (
      <div className="p-6 rounded-2xl backdrop-blur-sm bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border border-purple-500/20">
        <div className="flex items-center justify-center py-8">
          <Loader2 className="w-8 h-8 text-purple-600 animate-spin" />
        </div>
        <p className="text-center text-xs text-gray-500 dark:text-gray-400">
          Loading your subscription...
        </p>
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div className="p-6 rounded-2xl backdrop-blur-sm bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border border-purple-500/20">
        <div className="flex items-center justify-between gap-2 text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-3" role="alert">
          <span>Could not load your subscription. Check your connection and retry.</span>
          <button onClick={() => { setIsLoading(true); setLoadError(false); setRetryCount((c) => c + 1); }} className="shrink-0 underline hover:no-underline">
            Retry
          </button>
        </div>
      </div>
    );
  }

  const subscription = data?.subscription;
  const history = data?.history ?? [];
  const hasAccess = !!data?.isPremium;
  const status = subscription?.status ?? 'none';
  const isPaying = status === 'active' || status === 'cancelling';

  // No billing on record and no entitlement: the upgrade card.
  if (!subscription || (!isPaying && !hasAccess && status !== 'expired')) {
    return (
      <div className="p-6 rounded-2xl backdrop-blur-sm bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border border-purple-500/20">
        <div className="text-center py-6 space-y-4">
          <h3 className="text-xl font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-white">
            Upgrade to Premium
          </h3>
          <p className="text-purple-700/80 dark:text-purple-300/80">
            Unlock all premium features and benefits
          </p>
          <PremiumButton href="/premium" text="Get Premium" />
        </div>
      </div>
    );
  }

  const providerLabel = subscription.provider
    ? PROVIDER_LABEL[subscription.provider]
    : 'Account credit';
  const isStaffAccess = subscription.provider === 'staff';
  const planLabel = subscription.planLabel || 'Premium';
  const expiryLabel =
    status === 'cancelling'
      ? 'Access ends'
      : subscription.provider === 'monero'
        ? 'Expires'
        : status === 'expired'
          ? 'Expired'
          : subscription.provider === 'stripe'
            ? 'Next billing'
            : 'Expires';

  return (
    <div className="p-6 rounded-2xl backdrop-blur-sm bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border border-purple-500/20">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-10 h-10 rounded-xl bg-purple-500/20 flex items-center justify-center">
          {subscription.provider === 'staff' ? (
            <Shield className="w-5 h-5 text-purple-600 dark:text-purple-400" aria-hidden="true" />
          ) : (
            <Crown className="w-5 h-5 text-purple-600 dark:text-purple-400" aria-hidden="true" />
          )}
        </div>
        <div>
          <h3 className="text-xl font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-white">
            Premium Membership
          </h3>
          <p className="text-xs text-purple-700/60 dark:text-purple-300/60">
            {isStaffAccess
              ? 'Role-based staff access'
              : `${planLabel} · ${providerLabel}`}
          </p>
        </div>
      </div>

      {/* Status */}
      <div className="mb-6 flex items-start">
        <div className="flex-shrink-0 mr-3 mt-0.5">
          {status === 'active' ? (
            <CheckCircle className="w-6 h-6 text-green-500" aria-hidden="true" />
          ) : status === 'cancelling' ? (
            <AlertTriangle className="w-6 h-6 text-yellow-500" aria-hidden="true" />
          ) : (
            <XCircle className="w-6 h-6 text-red-500" aria-hidden="true" />
          )}
        </div>
        <div>
          <div className="font-medium text-gray-900 dark:text-white">
            {isStaffAccess ? 'Staff Premium Access' : STATUS_LABEL[status]}
          </div>
          <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
            {status === 'active' &&
              (subscription.provider === 'monero'
                ? `Paid in Monero, no auto-renew. Access until ${formatDate(subscription.currentPeriodEnd)}.`
                : subscription.provider === 'staff'
                  ? 'Premium features are enabled by your staff role.'
                  : subscription.provider === null
                    ? `Premium is active${subscription.currentPeriodEnd ? ` until ${formatDate(subscription.currentPeriodEnd)}` : ''}. There is no recurring billing subscription.`
                    : `Your membership is active and renews on ${formatDate(subscription.currentPeriodEnd)}.`)}
            {status === 'cancelling' &&
              `Cancelled. Access ends on ${formatDate(subscription.currentPeriodEnd)} and will not renew.`}
            {status === 'expired' &&
              `This subscription ended on ${formatDate(subscription.currentPeriodEnd)}. Renew to restore your perks.`}
            {status === 'none' && 'No billing record was found for this account.'}
          </div>
        </div>
      </div>

      {/* Subscription details */}
      {isStaffAccess ? (
        <div className="mb-6 flex items-start rounded-xl border border-purple-500/20 bg-white/5 p-3">
          <Shield className="w-5 h-5 mr-3 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-sm text-purple-700/80 dark:text-purple-300/80">
            Premium features are included with your staff role
            (admin/moderator) and do not expire. Billing fields left on the
            account from earlier purchases are ignored.
          </p>
        </div>
      ) : (
      <div className="space-y-4 mb-6">
        <div className="flex items-start">
          <CreditCard className="w-5 h-5 mr-3 text-purple-600 mt-0.5" aria-hidden="true" />
          <div>
            <div className="font-medium text-gray-900 dark:text-white">Subscription Plan</div>
            <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
              {planLabel}
              {subscription.priceUsd !== null && (
                <> · ${subscription.priceUsd.toFixed(2)}</>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-start">
          <Wallet className="w-5 h-5 mr-3 text-purple-600 mt-0.5" aria-hidden="true" />
          <div>
            <div className="font-medium text-gray-900 dark:text-white">Provider</div>
            <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
              {providerLabel}
            </div>
          </div>
        </div>

        <div className="flex items-start">
          <Calendar className="w-5 h-5 mr-3 text-purple-600 mt-0.5" aria-hidden="true" />
          <div>
            <div className="font-medium text-gray-900 dark:text-white">Started</div>
            <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
              {formatDate(subscription.startedAt)}
            </div>
          </div>
        </div>

        <div className="flex items-start">
          <Calendar className="w-5 h-5 mr-3 text-purple-600 mt-0.5" aria-hidden="true" />
          <div>
            <div className="font-medium text-gray-900 dark:text-white">{expiryLabel}</div>
            <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
              {formatDate(subscription.currentPeriodEnd)}
            </div>
          </div>
        </div>
      </div>
      )}

      {actionError && (
        <div
          className="mb-4 text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-3"
          role="alert"
        >
          {actionError}
        </div>
      )}

      {/* Payment history */}
      {history.length > 0 && (
        <div className="mb-6">
          <h4 className="font-medium mb-3 text-gray-900 dark:text-white">Payment History</h4>
          <div className="space-y-2">
            {history.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-3 p-3 bg-white/5 rounded-lg">
                <div className="min-w-0">
                  <div className="font-medium text-gray-900 dark:text-white">
                    {formatDate(entry.date)}
                    {entry.planLabel ? (
                      <span className="ml-2 text-xs font-normal text-purple-700/70 dark:text-purple-300/70">
                        {entry.planLabel}
                      </span>
                    ) : null}
                  </div>
                  <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
                    {formatHistoryAmount(entry)}
                    <span className="mx-1.5 opacity-50">·</span>
                    <span className="capitalize">{entry.status}</span>
                    <span className="mx-1.5 opacity-50">·</span>
                    {entry.provider === 'monero' ? 'Monero' : 'Stripe'}
                  </div>
                  {entry.txHash && (
                    <div className="mt-0.5 font-mono text-[10px] text-purple-700/60 dark:text-purple-300/60 truncate">
                      {entry.txHash}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 space-x-2">
                  {entry.receiptUrl && (
                    <a
                      href={entry.receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 text-purple-600 hover:text-purple-700 transition-colors"
                      title="Download Receipt"
                    >
                      <Download className="w-5 h-5" aria-hidden="true" />
                    </a>
                  )}
                  {entry.invoiceUrl && (
                    <a
                      href={entry.invoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 text-purple-600 hover:text-purple-700 transition-colors"
                      title="View Invoice"
                    >
                      <CreditCard className="w-5 h-5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-3">
        {subscription.canCancel && (
          <button
            onClick={handleCancelSubscription}
            disabled={isCancelling}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium transition-all disabled:opacity-70 disabled:cursor-not-allowed flex items-center"
          >
            {isCancelling ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                Cancelling...
              </>
            ) : (
              <>
                <XCircle className="w-4 h-4 mr-2" aria-hidden="true" />
                Cancel Subscription
              </>
            )}
          </button>
        )}

        {subscription.canReactivate && (
          <button
            onClick={handleReactivateSubscription}
            disabled={isReactivating}
            className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white font-medium transition-all disabled:opacity-70 disabled:cursor-not-allowed flex items-center"
          >
            {isReactivating ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                Reactivating...
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4 mr-2" aria-hidden="true" />
                Reactivate Subscription
              </>
            )}
          </button>
        )}

        <Link
          href="/premium"
          className="px-4 py-2 rounded-lg bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 font-medium transition-all"
        >
          {status === 'expired' ? 'Renew Premium' : 'Manage Plan'}
        </Link>
      </div>
    </div>
  );
}
