'use client';

import React from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';

interface PremiumButtonProps {
  text?: string;
  isLoading?: boolean;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
}

const ButtonContent: React.FC<{ isLoading: boolean; text: string }> = ({ isLoading, text }) => (
  <>
    {isLoading ? (
      <>
        <Loader2 className="w-5 h-5 mr-2 animate-spin" />
        Processing...
      </>
    ) : (
      text
    )}
  </>
);

const PremiumButton: React.FC<PremiumButtonProps> = ({
  text = 'Buy Premium',
  isLoading = false,
  onClick,
  href,
  disabled = false
}) => {
  const baseClasses = `
    relative inline-flex items-center justify-center
    px-8 py-3.5 text-base font-bold uppercase tracking-wider
    text-white rounded-xl cursor-pointer
    bg-gradient-to-r from-purple-600 via-pink-500 to-purple-600
    shadow-[0_4px_15px_rgba(168,85,247,0.4),0_0_30px_rgba(168,85,247,0.15)]
    transition-all duration-300 ease-out
    overflow-hidden min-w-[200px] w-full
    hover:translate-y-[-2px] hover:scale-[1.02]
    hover:shadow-[0_8px_25px_rgba(168,85,247,0.5),0_0_50px_rgba(168,85,247,0.2)]
    active:translate-y-[-1px] active:scale-[0.98]
    disabled:opacity-60 disabled:cursor-not-allowed disabled:translate-y-0 disabled:scale-100
  `;

  const shineClasses = `
    before:content-[''] before:absolute before:top-0 before:left-[-100%]
    before:w-full before:h-full
    before:bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.3),transparent)]
    before:transition-[left] before:duration-500 before:ease-in-out
    hover:before:left-[100%]
  `;

  const innerClasses = "";

  const contentClasses = "[&>*]:relative [&>*]:z-10";

  const allClasses = `${baseClasses} ${shineClasses} ${innerClasses} ${contentClasses}`;

  if (href) {
    return (
      <Link href={href} className={allClasses}>
        <ButtonContent isLoading={isLoading} text={text} />
      </Link>
    );
  }

  return (
    <button
      className={allClasses}
      onClick={onClick}
      disabled={disabled || isLoading}
    >
      <ButtonContent isLoading={isLoading} text={text} />
    </button>
  );
};

export default PremiumButton;
