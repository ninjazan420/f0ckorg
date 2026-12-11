"use client";

import { useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { ArrowLeft } from "lucide-react";
import { MoneroCheckout } from "../components/MoneroCheckout";
import type { MoneroPlanId } from "@/lib/monero";

export function MoneroPageClient() {
  const { data: session } = useSession();
  const [selectedPlan, setSelectedPlan] = useState<MoneroPlanId>("monthly");

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="container mx-auto px-4 max-w-2xl flex-grow py-8">
        <Link
          href="/premium"
          className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-orange-500 transition-colors mb-6"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          All payment options
        </Link>

        <div className="flex items-center gap-3 mb-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/monero-symbol.png"
            width={40}
            height={40}
            alt=""
            aria-hidden="true"
            className="rounded-full"
          />
          <div>
            <h1 className="text-2xl font-bold font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-zinc-50">
              Pay with Monero
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Card-free, private at the wallet, confirmed by a human.
            </p>
          </div>
        </div>

        {/* Plans, amounts, QR code and the open ticket all live in the
            checkout component; it owns the selected plan for this page.
            The block renders for anonymous visitors too — only the button
            that opens a ticket needs an account. The receive address is
            never part of the anonymous view. */}
        <MoneroCheckout selectedPlan={selectedPlan} onSelectPlan={setSelectedPlan} />

        {!session?.user && (
          <p className="mt-4 text-center text-xs text-gray-600 dark:text-gray-400 leading-relaxed">
            Prices, rate and QR code are public. Opening the ticket — which shows
            the receive address, tracks your transfer and gets your Premium
            activated — needs a free account.{" "}
            <Link
              href="/login?callbackUrl=/premium/monero"
              className="text-orange-600 dark:text-orange-400 underline underline-offset-2 hover:text-orange-500"
            >
              Sign in
            </Link>
            {" · "}
            <Link
              href="/register?callbackUrl=/premium/monero"
              className="text-orange-600 dark:text-orange-400 underline underline-offset-2 hover:text-orange-500"
            >
              Create account
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}

