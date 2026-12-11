'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { PREMIUM_PLANS } from '@/lib/stripe';
import PremiumButton from '@/components/PremiumButton';

interface StripeCheckoutProps {
  selectedPlan: 'monthly' | 'quarterly' | 'halfyearly' | 'yearly';
}

export function StripeCheckout({ selectedPlan }: StripeCheckoutProps) {
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();
  const { data: session } = useSession();

  const handleCheckout = async () => {
    // Anonymous first: sending someone to a generic "checkout failed" toast
    // when the real reason is a missing account helps nobody. Straight to
    // register, back to /premium afterwards.
    if (!session?.user) {
      toast('Create an account to subscribe — it takes a moment.', {
        description: 'You will land right back on this page afterwards.',
      });
      router.push('/register?callbackUrl=/premium');
      return;
    }

    try {
      setIsLoading(true);

      const response = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: selectedPlan }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.error ||
            (response.status === 401
              ? 'Your session expired. Please sign in again.'
              : 'The payment provider did not answer. Please try again in a moment.'),
        );
      }

      if (data.url) {
        window.location.href = data.url;
      } else {
        throw new Error('The payment provider returned no checkout link. Please try again.');
      }
    } catch (error) {
      console.error('Checkout error:', error);
      toast.error(
        error instanceof Error
          ? error.message
          : 'Checkout could not be started. Please try again in a moment.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex justify-center">
      <PremiumButton
        text="Get Premium Now 💎"
        onClick={handleCheckout}
        isLoading={isLoading}
        disabled={isLoading}
      />
    </div>
  );
}
