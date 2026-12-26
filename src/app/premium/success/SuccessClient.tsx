'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Footer } from "@/components/Footer";
import { invalidatePremiumSettings } from "@/hooks/usePremiumSettings";
import { RandomLogo } from "@/components/RandomLogo";
import Link from 'next/link';
import { Loader2, CheckCircle, Clock, LogIn, Gift } from 'lucide-react';

/** How often / for how long the page asks whether premium is really active. */
const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 15000;

/**
 * `checking`    - polling the account for the effective premium state
 * `active`      - the account really has premium access right now
 * `pending`     - the payment provider has not (yet) activated the account
 * `unauthenticated` - no session, so the status cannot be read
 */
type ActivationState = 'checking' | 'active' | 'pending' | 'unauthenticated' | 'gift';

export default function SuccessClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sessionId = searchParams?.get('session_id');
  const isGift = searchParams?.get('gift') === '1';
  const giftRecipient = searchParams?.get('recipient');

  const [state, setState] = useState<ActivationState>(() =>
    isGift && giftRecipient ? 'gift' : 'checking',
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Paid Premium gift return page: the webhook credits the recipient's
    // account, not this one, so there is no own-account polling to do.
    if (isGift && giftRecipient) {
      setState('gift');
      return;
    }
    // Without a session id there is nothing to show - back to the premium page.
    if (!sessionId) {
      router.push('/premium');
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();

    const poll = async () => {
      try {
        const res = await fetch('/api/user/premium', { cache: 'no-store' });
        if (cancelled) return;
        if (res.status === 401) {
          setState('unauthenticated');
          return;
        }
        if (res.ok) {
          const data = await res.json().catch(() => null);
          // The webhook is asynchronous: only the account's real, effective
          // entitlement may switch this page to "activated".
          if (data?.isPremium === true) {
            invalidatePremiumSettings();
            setState('active');
            return;
          }
        }
      } catch {
        // Network hiccup: keep polling until the timeout.
      }
      if (cancelled) return;
      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        setState('pending');
        return;
      }
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    // Give the webhook a moment before the first poll.
    timer = setTimeout(poll, 1000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, router, attempt, isGift, giftRecipient]);

  const retry = () => {
    setState('checking');
    setAttempt((n) => n + 1);
  };

  const heading =
    state === 'gift'
      ? 'Gift sent! 🎁'
      : state === 'active'
      ? 'Premium Activated! 💎'
      : state === 'pending'
        ? 'Activation still processing'
        : state === 'unauthenticated'
          ? 'Sign in to see your status'
          : 'Activating Premium...';

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <div className="text-center mb-12 space-y-4">
          <h1 className="text-4xl font-[family-name:var(--font-space-grotesk)] text-black dark:text-gray-400">
            {heading}
          </h1>

          <div className="flex justify-center my-8">
            {state === 'checking' && (
              <Loader2 className="w-16 h-16 text-purple-600 animate-spin" />
            )}
            {state === 'active' && (
              <CheckCircle className="w-16 h-16 text-green-500" />
            )}
            {state === 'pending' && (
              <Clock className="w-16 h-16 text-yellow-500" />
            )}
            {state === 'unauthenticated' && (
              <LogIn className="w-16 h-16 text-purple-600" />
            )}
            {state === 'gift' && (
              <Gift className="w-16 h-16 text-purple-600" />
            )}
          </div>

          <div className="max-w-md mx-auto">
            {state === 'checking' && (
              <p className="text-lg text-gray-600 dark:text-gray-400">
                Please wait while we confirm your premium membership...
              </p>
            )}

            {state === 'active' && (
              <>
                <p className="text-lg text-gray-600 dark:text-gray-400 mb-6">
                  Your premium membership is active. You now have access to all premium features.
                </p>
                <div className="space-y-4">
                  <Link
                    href="/account"
                    className="inline-block px-6 py-3 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-medium transition-all"
                  >
                    View Your Account
                  </Link>
                  <div>
                    <Link
                      href="/"
                      className="inline-block px-6 py-3 text-purple-600 hover:text-purple-700 font-medium"
                    >
                      Return to Homepage
                    </Link>
                  </div>
                </div>
              </>
            )}

            {state === 'pending' && (
              <>
                <p className="text-lg text-gray-600 dark:text-gray-400 mb-6">
                  Your premium membership is not active on this account yet. Payments are
                  confirmed asynchronously and can take a minute - nothing is lost, it will
                  appear in your account as soon as the payment provider confirms it. If you
                  paid with Monero, an admin confirms the transfer manually.
                </p>
                <div className="space-y-4">
                  <button
                    onClick={retry}
                    className="inline-block px-6 py-3 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-medium transition-all"
                  >
                    Check again
                  </button>
                  <div>
                    <Link
                      href="/account"
                      className="inline-block px-6 py-3 text-purple-600 hover:text-purple-700 font-medium"
                    >
                      Go to your account
                    </Link>
                  </div>
                </div>
              </>
            )}

            {state === 'gift' && (
              <>
                <p className="text-lg text-gray-600 dark:text-gray-400 mb-6">
                  Payment received! Your Premium gift for{' '}
                  <strong>@{giftRecipient}</strong> is being activated on their
                  account. They will be notified in-app and by email if they
                  have an address on file — you will also receive a receipt
                  email.
                </p>
                <div className="space-y-4">
                  {giftRecipient && (
                    <Link
                      href={`/user/${encodeURIComponent(giftRecipient)}`}
                      className="inline-block px-6 py-3 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-medium transition-all"
                    >
                      View @{giftRecipient}&apos;s profile
                    </Link>
                  )}
                  <div>
                    <Link
                      href="/account"
                      className="inline-block px-6 py-3 text-purple-600 hover:text-purple-700 font-medium"
                    >
                      Go to your account
                    </Link>
                  </div>
                </div>
              </>
            )}

            {state === 'unauthenticated' && (
              <>
                <p className="text-lg text-gray-600 dark:text-gray-400 mb-6">
                  You are not signed in, so your premium status cannot be shown here.
                  Sign in and check your account.
                </p>
                <Link
                  href="/login"
                  className="inline-block px-6 py-3 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-medium transition-all"
                >
                  Sign in
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}
