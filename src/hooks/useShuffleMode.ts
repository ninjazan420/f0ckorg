"use client";

import { useCallback, useEffect, useState } from "react";
import { createShuffleSeed, parseShuffleSeed } from "@/lib/shuffle";

const SHUFFLE_STORAGE_KEY = "f0ck_shuffle_mode";
const SHUFFLE_EVENT = "f0ck:shuffle-change";

interface StoredShuffle {
  on: boolean;
  seed: number;
}

function readStored(): StoredShuffle | null {
  try {
    const raw = window.localStorage.getItem(SHUFFLE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredShuffle>;
    if (typeof parsed.on !== "boolean") return null;
    const seed = parseShuffleSeed(parsed.seed);
    return { on: parsed.on, seed: seed ?? createShuffleSeed() };
  } catch {
    return null;
  }
}

/**
 * Site-wide shuffle mode. Shared between the /posts listing and the post
 * pager (top arrows + lightbox), synced across tabs, persisted in
 * localStorage. `ready` is false until the stored value has been read, so the
 * first client render can match the server HTML.
 */
export function useShuffleMode() {
  const [shuffle, setShuffle] = useState(false);
  const [seed, setSeed] = useState<number>(1);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = readStored();
    if (stored) {
      setShuffle(stored.on);
      setSeed(stored.seed);
    }
    setReady(true);

    const onStorage = (event: StorageEvent) => {
      if (event.key !== SHUFFLE_STORAGE_KEY) return;
      const next = readStored();
      if (!next) {
        setShuffle(false);
        return;
      }
      setShuffle(next.on);
      setSeed(next.seed);
    };
    const onLocal = (event: Event) => {
      const detail = (event as CustomEvent<StoredShuffle>).detail;
      if (!detail) return;
      setShuffle(detail.on);
      setSeed(detail.seed);
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener(SHUFFLE_EVENT, onLocal);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SHUFFLE_EVENT, onLocal);
    };
  }, []);

  const persist = useCallback((next: StoredShuffle) => {
    try {
      window.localStorage.setItem(SHUFFLE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Private mode / quota: the in-memory state still works for this tab.
    }
    window.dispatchEvent(new CustomEvent<StoredShuffle>(SHUFFLE_EVENT, { detail: next }));
  }, []);

  const enable = useCallback(() => {
    const next = { on: true, seed: createShuffleSeed() };
    setShuffle(true);
    setSeed(next.seed);
    persist(next);
  }, [persist]);

  const disable = useCallback(() => {
    const next = { on: false, seed };
    setShuffle(false);
    persist(next);
  }, [persist, seed]);

  const toggle = useCallback(() => {
    if (shuffle) disable();
    else enable();
  }, [shuffle, disable, enable]);

  return { shuffle, ready, seed, toggle, enable, disable };
}
