'use client';

import { ReactNode } from 'react';

interface PremiumCardProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
}

export default function PremiumCard({
  children,
  title = 'Upgrade to Premium',
  subtitle = 'Unlock all premium features and benefits',
}: PremiumCardProps) {
  return (
    <div className="w-full rounded-2xl bg-gradient-to-br from-gray-900 via-gray-900 to-purple-950/40 border border-purple-500/20 p-6 shadow-lg shadow-purple-500/5">
      <div className="flex flex-col gap-4">
        {title && (
          <h2 className="text-xl font-bold text-white text-center font-[family-name:var(--font-space-grotesk)]">
            {title}
          </h2>
        )}
        {subtitle && (
          <p className="text-sm text-purple-300/80 text-center">
            {subtitle}
          </p>
        )}
        <div className="flex flex-col gap-4">
          {children}
        </div>
      </div>
    </div>
  );
}
