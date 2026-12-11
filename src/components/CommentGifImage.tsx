"use client";

import { GifImage } from "@/components/GifImage";

interface CommentGifImageProps {
  src: string;
  alt?: string;
  /** Max display height class is handled internally; override via className. */
  className?: string;
  imgClassName?: string;
  eager?: boolean;
}

/**
 * GIF/image renderer for comments — thin wrapper over the shared GifImage,
 * so comment GIFs respect the same `autoplayGifs`-Setting +
 * `prefers-reduced-motion` as post GIFs (vorher: Setting wurde ignoriert).
 * Externe Kommentar-GIFs haben kein statisches Standbild → bei Autoplay AUS
 * erscheint Click-to-play statt heimlichem Download.
 */
export function CommentGifImage({
  src,
  alt = "GIF",
  className = "",
  imgClassName = "",
  eager = false,
}: CommentGifImageProps) {
  return (
    <GifImage
      src={src}
      alt={alt}
      eager={true}
      className={`rounded-lg border border-gray-200 dark:border-white/10 bg-gray-100 dark:bg-white/5 ${className}`}
      imgClassName={`max-h-80 ${imgClassName}`}
    />
  );
}
