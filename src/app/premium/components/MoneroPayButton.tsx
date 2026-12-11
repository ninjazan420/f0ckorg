'use client';

import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';

/**
 * Sends the user to the Monero checkout page.
 *
 * Anonymous users go to REGISTER first — a payment ticket is bound to an
 * account, so there is nothing to buy without one. Sending them into a
 * checkout that then fails would only produce a confusing error.
 */
export function MoneroPayButton() {
  const router = useRouter();
  const { data: session } = useSession();

  const handleClick = () => {
    if (!session?.user) {
      toast('Create an account to pay with Monero — it takes a moment.', {
        description: 'You will land right back on this page afterwards.',
      });
      router.push('/register?callbackUrl=/premium/monero');
      return;
    }
    router.push('/premium/monero');
  };

  return (
    <button
      onClick={handleClick}
      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/25 hover:from-orange-600 hover:to-amber-600 transition-all"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/monero-symbol.png"
        width={18}
        height={18}
        alt=""
        aria-hidden="true"
        className="rounded-full"
      />
      Pay with Monero
    </button>
  );
}
