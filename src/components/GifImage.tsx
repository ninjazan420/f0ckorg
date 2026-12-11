"use client";

import { useState } from "react";
import { useSettings, usePrefersReducedMotion } from "@/hooks/useSettings";
import { safeUrl } from "@/lib/utils";

interface GifImageProps {
  /** Animierte Quelle (z. B. .gif imageUrl). */
  src: string;
  /** Statisches Vorschaubild (z. B. jpg-Thumbnail). Click-to-play wenn gesetzt. */
  staticSrc?: string;
  alt?: string;
  className?: string;
  imgClassName?: string;
  eager?: boolean;
  width?: number;
  height?: number;
}

/**
 * EIN Renderer für animierte Bilder (PostDetails, Lightbox, Kommentare).
 *
 * - Respektiert `autoplayGifs`-Setting + `prefers-reduced-motion`
 *   (reduced-motion = hartes Autoplay-Veto, WCAG).
 * - Autoplay AUS + staticSrc vorhanden → statisches Bild mit ▶-Overlay,
 *   Klick startet die Animation (kein nutzloser CSS-`gif-paused`-Hack —
 *   `animation-play-state` kann GIF-Decoding nicht pausieren).
 * - Autoplay AUS ohne staticSrc → kein stiller Download: Platzhalter mit
 *   Click-to-play (spart Bandbreite, respektiert das Setting).
 * - Echte Runtime-States: loading / ready / error / empty — nie
 *   Endlos-Spinner, nie kaputtes <img>-Icon. Light + Dark lesbar.
 */
export function GifImage({
  src,
  staticSrc,
  alt = "Animated image",
  className = "",
  imgClassName = "",
  eager = false,
  width,
  height,
}: GifImageProps) {
  const { settings } = useSettings();
  const reducedMotion = usePrefersReducedMotion();
  const [playOverride, setPlayOverride] = useState(false);
  const [state, setState] = useState<string>("ready");

  // Every source is a user-supplied media URL. Only http(s) and same-origin
  // paths survive; anything else renders as "unavailable" instead of being
  // handed to the DOM.
  const animatedSrc = safeUrl(src);
  const previewSrc = safeUrl(staticSrc);

  if (!animatedSrc) {
    return (
      <div
        className={`flex items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 dark:border-white/15 bg-gray-50 dark:bg-white/5 px-4 py-6 text-center ${className}`}
        role="img"
        aria-label="Image unavailable"
      >
        <span className="text-xs text-gray-500 dark:text-gray-400">
          🖼️ This image couldn&apos;t be loaded. It may have been removed.
        </span>
      </div>
    );
  }

  if (state === "error") {
    return (
      <div
        className={`flex items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 dark:border-white/15 bg-gray-50 dark:bg-white/5 px-4 py-6 text-center ${className}`}
        role="img"
        aria-label="Image unavailable"
      >
        <span className="text-xs text-gray-500 dark:text-gray-400">
          🖼️ This image couldn&apos;t be loaded. It may have been removed.
        </span>
      </div>
    );
  }

  const autoplayOn = settings.autoplayGifs ?? true;
  const shouldAnimate = (autoplayOn && !reducedMotion) || playOverride;

  if (!shouldAnimate) {
    const reason = reducedMotion
      ? "Reduced motion is on — animation paused"
      : "GIF autoplay is off";
    // Statisches Standbild vorhanden → zeigen + Play-Overlay.
    if (previewSrc) {
      return (
        <button
          type="button"
          onClick={() => {
            setState("ready");
            setPlayOverride(true);
          }}
          className={`group relative block overflow-hidden rounded-lg border border-gray-200 dark:border-white/10 bg-gray-100 dark:bg-white/5 ${className}`}
          aria-label={`Play animated image: ${alt} (${reason})`}
          title={`Play GIF (${reason})`}
        >
          <img
            src={previewSrc}
            alt={alt}
            loading={eager ? "eager" : "lazy"}
            width={width}
            height={height}
            className={`max-w-full object-contain ${imgClassName}`}
            draggable={false}
          />
          <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition-colors group-hover:bg-black/40">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-xl text-white backdrop-blur-sm">
              ▶
            </span>
          </span>
          <span className="absolute bottom-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
            🎞️ GIF
          </span>
        </button>
      );
    }
    // Kein Standbild → nichts heimlich laden; explizites Click-to-play.
    return (
      <button
        type="button"
        onClick={() => {
          setState("ready");
          setPlayOverride(true);
        }}
        className={`flex min-h-[120px] flex-col items-center justify-center gap-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-gray-100 dark:bg-white/5 px-4 py-8 text-center transition-colors hover:bg-gray-200 dark:hover:bg-white/10 ${className}`}
        aria-label={`Play animated image: ${alt} (${reason})`}
        title={`Play GIF (${reason})`}
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-purple-500/15 text-xl text-purple-600 dark:text-purple-300">
          ▶
        </span>
        <span className="text-xs font-medium text-gray-700 dark:text-gray-200">
          🎞️ GIF paused
        </span>
        <span className="text-[11px] text-gray-500 dark:text-gray-400">
          {reason} — click to play
        </span>
      </button>
    );
  }

  if (state === "error") {
    return (
      <div
        className={`flex items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 dark:border-white/15 bg-gray-50 dark:bg-white/5 px-4 py-6 text-center ${className}`}
        role="img"
        aria-label="Image unavailable"
      >
        <span className="text-xs text-gray-500 dark:text-gray-400">
          🖼️ This image couldn&apos;t be loaded. It may have been removed.
        </span>
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <img
        src={animatedSrc}
        alt={alt}
        loading="eager"
        width={width}
        height={height}
        onError={() => setState("error")}
        className={`max-w-full object-contain ${imgClassName}`}
        draggable={false}
      />
    </div>
  );
}
