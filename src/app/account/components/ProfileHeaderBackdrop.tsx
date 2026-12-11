"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";

import {
  getHeaderImageStyle,
  getHeaderOverlayStyle,
  type ProfileTheme,
} from "@/lib/premiumStyles";

interface ProfileHeaderBackdropProps {
  theme: ProfileTheme;
  /** Extra classes for the layer (the card radius is already applied). */
  className?: string;
  /** Lets the parent drop its "image present" styling when the file 404s. */
  onError?: () => void;
  /** Above-the-fold usage (real profile) loads the image immediately. */
  eager?: boolean;
}

/**
 * Decorative header image + overlay for the profile header card.
 *
 * Used by BOTH the real profile (`UserProfile`) and the account editor
 * preview so the two can never drift apart.
 *
 * - absolutely positioned inside the card (`inset-0`), so it is never behind
 *   the page and can never shift layout;
 * - `aria-hidden` with an empty `alt` — purely decorative, not in the text
 *   flow;
 * - a broken / missing image renders nothing at all, which leaves the card
 *   with exactly the look it had before premium headers existed;
 * - the overlay is a black → transparent gradient by default so header text
 *   stays readable in light and dark mode.
 */
export function ProfileHeaderBackdrop({
  theme,
  className = "",
  onError,
  eager = false,
}: ProfileHeaderBackdropProps) {
  const url = theme.headerUrl;
  const [broken, setBroken] = useState(false);

  // A new URL gets a new chance to load.
  useEffect(() => {
    setBroken(false);
  }, [url]);

  if (!url || broken) return null;

  const overlayStyle = getHeaderOverlayStyle(theme);

  return (
    <div
      aria-hidden="true"
      data-profile-header-backdrop=""
      className={clsx(
        "pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-2xl select-none",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- local upload, position/blur come from the theme */}
      <img
        src={url}
        alt=""
        aria-hidden="true"
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        onError={() => {
          setBroken(true);
          onError?.();
        }}
        className="absolute inset-0 h-full w-full object-cover"
        style={getHeaderImageStyle(theme)}
      />
      {overlayStyle ? (
        <div className="absolute inset-0" style={overlayStyle} />
      ) : null}
    </div>
  );
}
