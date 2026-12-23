"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import type { ContentRating } from "@/app/posts/components/PostsPage";
import { useSettings } from "@/hooks/useSettings";
import {
  CONTENT_FILTER_EVENT,
  CONTENT_FILTER_STORAGE_KEY,
  DEFAULT_CONTENT_FILTER,
  isRatingBlurred,
  isRatingVisible,
  normalizeRatings,
  readContentFilter,
  toggleRating,
  writeContentFilter,
} from "@/lib/content-filter";

/**
 * The site-wide content-rating filter (safe / sketchy / unsafe).
 *
 * One hook for every page: posts, pools, comments, profiles, tags, stats and
 * the lightbox. Changing it in one place changes it everywhere, in this tab and
 * in every other open tab.
 *
 * SSR-safe: the first render always uses the default (safe + sketchy), which is
 * exactly what the server renders, and the stored value is applied right after
 * mount (so no hydration mismatch).
 */
export function useContentRatingFilter() {
  const [ratings, setRatings] = useState<ContentRating[]>(DEFAULT_CONTENT_FILTER);
  const [ready, setReady] = useState(false);
  // The "blur NSFW" behaviour setting is the second half of the rule: the
  // filter decides what is *hidden*, this decides what is *blurred* while it is
  // still on screen. Both are read from the same source everywhere.
  // Anonymous visitors never get to switch the blur off: sketchy/unsafe media
  // stays blurred until they sign in. Only an authenticated viewer with
  // "Blur NSFW content" disabled sees restricted media sharp. While the
  // session status is unknown (SSR / hydration) we fail closed and blur.
  const { status: sessionStatus } = useSession();
  const { settings } = useSettings();
  const authenticated = sessionStatus === "authenticated";
  const blurRestricted = !authenticated || settings.blurNsfw !== false;

  useEffect(() => {
    const sync = () => {
      setRatings(readContentFilter());
      setReady(true);
    };
    sync();

    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<{ ratings?: ContentRating[] }>).detail;
      if (detail?.ratings) {
        const normalized = normalizeRatings(detail.ratings);
        setRatings(normalized.length > 0 ? normalized : DEFAULT_CONTENT_FILTER);
      } else {
        sync();
      }
      setReady(true);
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === CONTENT_FILTER_STORAGE_KEY || event.key === null) sync();
    };

    window.addEventListener(CONTENT_FILTER_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CONTENT_FILTER_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const update = useCallback((next: ContentRating[]) => {
    const normalized = normalizeRatings(next);
    const value = normalized.length > 0 ? normalized : DEFAULT_CONTENT_FILTER;
    setRatings(value);
    setReady(true);
    writeContentFilter(value);
  }, []);

  const toggle = useCallback(
    (rating: ContentRating) => {
      setRatings((current) => {
        const next = toggleRating(current, rating);
        writeContentFilter(next);
        return next;
      });
    },
    [],
  );

  return useMemo(
    () => ({
      ratings,
      ready,
      setRatings: update,
      toggle,
      isVisible: (rating: string | null | undefined) =>
        isRatingVisible(rating, ratings),
      /**
       * Blur is independent of hiding: a rating that is still selected is shown,
       * but restricted media stays blurred while "blur NSFW" is enabled. Safe
       * media is never blurred.
       */
      isBlurred: (rating: string | null | undefined) =>
        blurRestricted &&
        (rating === "sketchy" || rating === "unsafe") &&
        isRatingVisible(rating, ratings),
      /** True when a rating is filtered out entirely (hide, not blur). */
      isHidden: (rating: string | null | undefined) =>
        !isRatingVisible(rating, ratings),
      /** True when every rating is selected - nothing needs a blur. */
      showsAll: ratings.length >= 3,
      blurRestricted,
      authenticated,
    }),
    [ratings, ready, update, toggle, blurRestricted, authenticated],
  );
}
