'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { Loader2, Download, Calendar, CreditCard, AlertTriangle, CheckCircle, XCircle, Crown } from 'lucide-react';
import { format } from 'date-fns';
import { enUS } from 'date-fns/locale';
import { toast } from 'sonner';
import PremiumButton from '@/components/PremiumButton';
import { isPremiumRole } from '@/lib/premium-limits';

interface PremiumInfo {
  isActive: boolean;
  subscriptionId?: string;
  customerId?: string;
  plan?: 'monthly' | 'yearly';
  startDate?: string;
  endDate?: string;
  cancelAtPeriodEnd?: boolean;
  invoices?: Array<{
    id: string;
    amount: number;
    currency: string;
    status: string;
    created: string;
    invoiceUrl?: string;
    receiptUrl?: string;
  }>;
}

export function PremiumPanel() {
  const { data: session } = useSession();
  const [premiumInfo, setPremiumInfo] = useState<PremiumInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isReactivating, setIsReactivating] = useState(false);

  useEffect(() => {
    const fetchPremiumInfo = async () => {
      if (!session?.user) return;

      try {
        setIsLoading(true);
        setLoadError(false);
        // Staff (mod/admin) are premium-equivalent without a Stripe subscription.
        if (isPremiumRole(session?.user?.role) && session?.user?.role !== "premium") {
          setPremiumInfo({
            isActive: true,
            plan: "yearly",
            startDate: new Date().toISOString(),
            cancelAtPeriodEnd: false,
            invoices: [],
          });
          return;
        }
        const response = await fetch('/api/user/premium');

        if (!response.ok) {
          throw new Error('Failed to fetch premium status');
        }
        const data = await response.json();
        setPremiumInfo(data.premium);
      } catch (error) {
        console.error('Error fetching premium info:', error);
        setLoadError(true);
      } finally {
        setIsLoading(false);
      }
    };

    fetchPremiumInfo();
  }, [session, retryCount]);

  const handleCancelSubscription = async () => {
    if (!confirm('Are you sure you want to cancel your premium subscription? You will still have access until the end of your current billing period.')) {
      return;
    }

    try {
      setIsCancelling(true);
      const response = await fetch('/api/user/premium', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'cancel' }),
      });

      const data = await response.json();

      if (response.ok) {
        toast.success('Subscription canceled successfully');
        setPremiumInfo(prev => prev ? {
          ...prev,
          cancelAtPeriodEnd: true
        } : null);
      } else {
        throw new Error(data.error || 'Failed to cancel subscription');
      }
    } catch (error) {
      console.error('Error cancelling subscription:', error);
      toast.error('Failed to cancel subscription');
    } finally {
      setIsCancelling(false);
    }
  };

  const handleReactivateSubscription = async () => {
    try {
      setIsReactivating(true);
      const response = await fetch('/api/user/premium', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'reactivate' }),
      });

      const data = await response.json();

      if (response.ok) {
        toast.success('Subscription reactivated successfully');
        setPremiumInfo(prev => prev ? {
          ...prev,
          cancelAtPeriodEnd: false
        } : null);
      } else {
        throw new Error(data.error || 'Failed to reactivate subscription');
      }
    } catch (error) {
      console.error('Error reactivating subscription:', error);
      toast.error('Failed to reactivate subscription');
    } finally {
      setIsReactivating(false);
    }
  };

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

  if (loadError && !premiumInfo) {
    return (
      <div className="p-6 rounded-2xl backdrop-blur-sm bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border border-purple-500/20">
        <div className="flex items-center justify-between gap-2 text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-3" role="alert">
          <span>Could not load your subscription. Check your connection and retry.</span>
          <button onClick={() => setRetryCount((c) => c + 1)} className="shrink-0 underline hover:no-underline">
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!premiumInfo?.isActive) {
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

  return (
    <div className="p-6 rounded-2xl backdrop-blur-sm bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border border-purple-500/20">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-10 h-10 rounded-xl bg-purple-500/20 flex items-center justify-center">
          <Crown className="w-5 h-5 text-purple-600 dark:text-purple-400" aria-hidden="true" />
        </div>
        <div>
          <h3 className="text-xl font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-white">
            Premium Membership
          </h3>
          <p className="text-xs text-purple-700/60 dark:text-purple-300/60">
            {premiumInfo.plan === 'yearly' ? 'Yearly Plan' : premiumInfo.plan === 'monthly' ? 'Monthly Plan' : 'One-time Plan'}
          </p>
        </div>
      </div>

      {/* Status */}
      <div className="mb-6 flex items-center">
        <div className="flex-shrink-0 mr-3">
          {premiumInfo.cancelAtPeriodEnd ? (
            <AlertTriangle className="w-6 h-6 text-yellow-500" />
          ) : (
            <CheckCircle className="w-6 h-6 text-green-500" />
          )}
        </div>
        <div>
          <div className="font-medium text-gray-900 dark:text-white">
            {premiumInfo.cancelAtPeriodEnd
              ? 'Subscription will end soon'
              : 'Active Subscription'}
          </div>
          <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
            {premiumInfo.cancelAtPeriodEnd
              ? `Access until ${premiumInfo.endDate ? format(new Date(premiumInfo.endDate), 'PPP', { locale: enUS }) : 'unknown'}`
              : 'Your premium membership is active'}
          </div>
        </div>
      </div>

      {/* Subscription Details */}
      <div className="space-y-4 mb-6">
        <div className="flex items-start">
          <CreditCard className="w-5 h-5 mr-3 text-purple-600 mt-0.5" />
          <div>
            <div className="font-medium text-gray-900 dark:text-white">Subscription Plan</div>
            <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
              {premiumInfo.plan === 'yearly' ? 'Yearly Premium' : premiumInfo.plan === 'monthly' ? 'Monthly Premium' : 'One-time Premium'}
            </div>
          </div>
        </div>

        <div className="flex items-start">
          <Calendar className="w-5 h-5 mr-3 text-purple-600 mt-0.5" />
          <div>
            <div className="font-medium text-gray-900 dark:text-white">Start Date</div>
            <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
              {premiumInfo.startDate
                ? format(new Date(premiumInfo.startDate), 'PPP', { locale: enUS })
                : 'Unknown'}
            </div>
          </div>
        </div>

        <div className="flex items-start">
          <Calendar className="w-5 h-5 mr-3 text-purple-600 mt-0.5" />
          <div>
            <div className="font-medium text-gray-900 dark:text-white">Next Billing Date</div>
            <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
              {premiumInfo.endDate
                ? format(new Date(premiumInfo.endDate), 'PPP', { locale: enUS })
                : 'Unknown'}
            </div>
          </div>
        </div>
      </div>

      {/* Invoices */}
      {premiumInfo.invoices && premiumInfo.invoices.length > 0 && (
        <div className="mb-6">
          <h4 className="font-medium mb-3 text-gray-900 dark:text-white">Payment History</h4>
          <div className="space-y-2">
            {premiumInfo.invoices.map(invoice => (
              <div key={invoice.id} className="flex items-center justify-between p-3 bg-white/5 rounded-lg">
                <div>
                  <div className="font-medium text-gray-900 dark:text-white">
                    {format(new Date(invoice.created), 'PPP', { locale: enUS })}
                  </div>
                  <div className="text-sm text-purple-700/80 dark:text-purple-300/80">
                    {(invoice.amount / 100).toFixed(2)} {invoice.currency.toUpperCase()}
                  </div>
                </div>
                <div className="flex space-x-2">
                  {invoice.receiptUrl && (
                    <a
                      href={invoice.receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 text-purple-600 hover:text-purple-700 transition-colors"
                      title="Download Receipt"
                    >
                      <Download className="w-5 h-5" />
                    </a>
                  )}
                  {invoice.invoiceUrl && (
                    <a
                      href={invoice.invoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 text-purple-600 hover:text-purple-700 transition-colors"
                      title="View Invoice"
                    >
                      <CreditCard className="w-5 h-5" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Actions (staff have no Stripe subscription to manage) */}
      {session?.user?.role === "premium" && (
      <div className="flex flex-wrap gap-3">
        {premiumInfo.cancelAtPeriodEnd ? (
          <button
            onClick={handleReactivateSubscription}
            disabled={isReactivating}
            className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white font-medium transition-all disabled:opacity-70 disabled:cursor-not-allowed flex items-center"
          >
            {isReactivating ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Reactivating...
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4 mr-2" />
                Reactivate Subscription
              </>
            )}
          </button>
        ) : (
          <button
            onClick={handleCancelSubscription}
            disabled={isCancelling}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium transition-all disabled:opacity-70 disabled:cursor-not-allowed flex items-center"
          >
            {isCancelling ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Cancelling...
              </>
            ) : (
              <>
                <XCircle className="w-4 h-4 mr-2" />
                Cancel Subscription
              </>
            )}
          </button>
        )}

        <Link
          href="/premium"
          className="px-4 py-2 rounded-lg bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 font-medium transition-all"
        >
          Manage Plan
        </Link>
      </div>
      )}
    </div>
  );
}
