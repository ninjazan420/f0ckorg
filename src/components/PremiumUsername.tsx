"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import {
  getNicknameAnimClass,
  getNicknameInlineStyle,
  normalizeNicknameStyle,
  type NicknameStyle,
} from "@/lib/premiumStyles";

interface PremiumUsernameProps {
  username: string;
  isPremium?: boolean;
  nicknameStyle?: NicknameStyle | string | null;
  font?: string | null;
  className?: string;
}

/** Subscribe to `prefers-reduced-motion: reduce`. */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export function PremiumUsername({
  username,
  isPremium = false,
  nicknameStyle = null,
  font = null,
  className = "",
}: PremiumUsernameProps) {
  const fontClass = font || "";
  // Never render an empty gradient span (= a solid color block with no
  // text). Fall back to a readable placeholder when the username is
  // empty or whitespace-only.
  const safeUsername = username?.trim() ? username : "Username";

  const prefersReducedMotion = usePrefersReducedMotion();

  // Normalize legacy shapes (JSON strings, delimited gradient values) so
  // every consumer renders the same gradient text — never a block.
  const normalized = normalizeNicknameStyle(nicknameStyle);
  if (!isPremium || !normalized) {
    return <span className={clsx("inline-block", fontClass, className)}>{safeUsername}</span>;
  }

  // Single source of truth: inline style (backgroundImage + backgroundClip:text
  // + -webkit + transparent fill + inline-block) + animation class from
  // premium-effects.css. Effects that ship without a CSS class (glow,
  // softshimmer) carry their keyframe reference in the inline style, so
  // reduced-motion has to be honoured here as well.
  const animClass = getNicknameAnimClass(normalized);
  const baseStyle = getNicknameInlineStyle(normalized);
  const inlineStyle = prefersReducedMotion
    ? { ...baseStyle, animation: undefined }
    : baseStyle;

  return (
    <span
      className={clsx("inline-block", animClass, fontClass, className)}
      style={inlineStyle}
    >
      {safeUsername}
    </span>
  );
}

export type { NicknameStyle };
