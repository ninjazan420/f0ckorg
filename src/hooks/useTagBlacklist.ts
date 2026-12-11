"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import {
  HIDDEN_TAGS_EVENT,
  HIDDEN_TAGS_STORAGE_KEY,
  isHidden as isTagHidden,
  normalizeBlacklist,
  parseStored,
} from "@/lib/tag-blacklist";

/**
 * Personal tag blacklist ("mute list").
 *
 * Source hierarchy:
 *  1. localStorage (`f0ck_hidden_tags`) - instantly available, works for
 *     anonymous visitors and as an offline cache.
 *  2. The account (`/api/user/content-filters`) - canonical for signed-in
 *     users, pulled once on mount and mirrored back to localStorage.
 *
 * Every add/remove writes both places (account only when signed in) and
 * broadcasts `f0ck:hidden-tags-changed` for other hook instances in the same
 * tab; the native `storage` event keeps other tabs in agreement.
 */
export function useTagBlacklist() {
  const { data: session } = useSession();
  const isSignedIn = !!session?.user;

  // localStorage first: no account request has to finish before filtering.
  const [hiddenTags, setHiddenTags] = useState<string[]>(readStoredHiddenTags);
  // Latest value for stable callbacks (add/remove never close over stale state).
  const hiddenTagsRef = useRef(hiddenTags);
  // A local edit made while the account request is in flight must win.
  const locallyMutatedRef = useRef(false);

  const apply = useCallback((next: string[]) => {
    const normalized = normalizeBlacklist(next);
    hiddenTagsRef.current = normalized;
    setHiddenTags(normalized);
  }, []);

  const persist = useCallback(
    (next: string[], syncAccount: boolean) => {
      locallyMutatedRef.current = true;
      apply(next);
      writeStoredHiddenTags(next);
      broadcastHiddenTags();
      if (!syncAccount) return;
      fetch("/api/user/content-filters", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hiddenTags: next }),
      }).catch(() => {
        /* anonymous/offline: localStorage keeps the list */
      });
    },
    [apply],
  );

  // Same tab (custom event) + other tabs (storage event).
  useEffect(() => {
    const syncFromStorage = () => {
      const stored = readStoredHiddenTags();
      hiddenTagsRef.current = stored;
      setHiddenTags(stored);
    };
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener(HIDDEN_TAGS_EVENT, syncFromStorage);
    return () => {
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener(HIDDEN_TAGS_EVENT, syncFromStorage);
    };
  }, []);

  // Pull the account list once the session is known. It is canonical for
  // signed-in users; localStorage stays the mirror/cache.
  useEffect(() => {
    if (!isSignedIn) return;
    // A new account session starts clean: only edits made while THIS sync is
    // in flight may win over its response.
    locallyMutatedRef.current = false;
    let cancelled = false;

    fetch("/api/user/content-filters", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || locallyMutatedRef.current) return;
        const tags = normalizeBlacklist(data?.hiddenTags);
        apply(tags);
        writeStoredHiddenTags(tags);
      })
      .catch(() => {
        /* offline: localStorage stays the source */
      });

    return () => {
      cancelled = true;
    };
  }, [isSignedIn, apply]);

  const add = useCallback(
    (tag: string) => {
      const value = typeof tag === "string" ? tag.trim() : "";
      if (!value) return;
      persist([...hiddenTagsRef.current, value], isSignedIn);
    },
    [isSignedIn, persist],
  );

  const remove = useCallback(
    (tag: string) => {
      const value = typeof tag === "string" ? tag.trim().toLowerCase() : "";
      if (!value) return;
      persist(
        hiddenTagsRef.current.filter((entry) => entry !== value),
        isSignedIn,
      );
    },
    [isSignedIn, persist],
  );

  const isHidden = useCallback(
    (tags: unknown) => isTagHidden(tags, hiddenTags),
    [hiddenTags],
  );

  return { hiddenTags, add, remove, isHidden };
}

function readStoredHiddenTags(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return parseStored(window.localStorage.getItem(HIDDEN_TAGS_STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeStoredHiddenTags(tags: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      HIDDEN_TAGS_STORAGE_KEY,
      JSON.stringify(tags),
    );
  } catch {
    /* storage is best-effort (private mode, quota) */
  }
}

function broadcastHiddenTags() {
  try {
    window.dispatchEvent(new Event(HIDDEN_TAGS_EVENT));
  } catch {
    /* noop */
  }
}
