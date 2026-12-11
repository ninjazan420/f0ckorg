"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import clsx from "clsx";

import { FRAME_CLASS, FRAME_STYLE, type AvatarFrameType } from "@/lib/premiumStyles";
import { avatarStaticUrl, isAnimatedAvatarUrl } from "@/lib/avatar";

interface PremiumAvatarProps {
  src: string | null;
  alt: string;
  size?: number;
  isPremium?: boolean;
  frame?: AvatarFrameType;
  className?: string;
  priority?: boolean;
  /** Explicit static poster for animated avatars (reduced-motion fallback). */
  staticSrc?: string | null;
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

export function PremiumAvatar({
  src,
  alt,
  size = 64,
  isPremium = false,
  frame = null,
  className = "",
  priority = false,
  staticSrc = null,
}: PremiumAvatarProps) {
  const effectiveFrame = isPremium ? (frame || "glow") : null;
  // Frames added later (aurora, toxic, ember, frost, plasma) carry no CSS
  // class and render through inline styles instead, so a stored frame name
  // always shows its own ring instead of silently falling back to "glow".
  const frameClass = effectiveFrame ? (FRAME_CLASS[effectiveFrame] ?? "") : "";
  const frameStyle = effectiveFrame ? FRAME_STYLE[effectiveFrame] : undefined;
  const borderPad = effectiveFrame ? 3 : 0;
  const outerSize = size + borderPad * 2;

  const resolvedSrc = src || "/images/defaultavatar.png";
  const animated = isAnimatedAvatarUrl(src);
  const prefersReducedMotion = usePrefersReducedMotion();
  // Static poster: explicit prop first, then `_static.jpg` naming convention.
  const poster = staticSrc || avatarStaticUrl(src);
  const displaySrc =
    animated && prefersReducedMotion && poster ? poster : resolvedSrc;

  const img = (
    <Image
      src={displaySrc}
      alt={animated && prefersReducedMotion ? `${alt} (static preview)` : alt}
      fill
      sizes={`${size}px`}
      className="object-cover"
      priority={priority}
      // next/image optimization would flatten GIF animation — bypass it.
      unoptimized={animated}
    />
  );

  if (!isPremium || !effectiveFrame) {
    return (
      <div
        className={clsx(
          "relative rounded-lg overflow-hidden bg-gray-200 dark:bg-gray-800",
          className
        )}
        style={{ width: size, height: size }}
        role="img"
        aria-label={alt}
      >
        {img}
      </div>
    );
  }

  return (
    <div
      className={clsx(
        "relative inline-block rounded-xl border-2 border-transparent",
        frameClass,
        className
      )}
      style={{ width: outerSize, height: outerSize, ...frameStyle }}
      role="img"
      aria-label={alt}
    >
      <div className="relative rounded-lg overflow-hidden bg-gray-200 dark:bg-gray-800 m-[2px]" style={{ width: size, height: size }}>
        {img}
      </div>
    </div>
  );
}
