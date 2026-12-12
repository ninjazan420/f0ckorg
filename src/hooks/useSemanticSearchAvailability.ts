"use client";

import { useEffect, useState } from "react";
import {
  cacheSemanticAvailability,
  parseSemanticAvailable,
  readCachedSemanticAvailability,
} from "@/lib/posts-search-ui";

/**
 * "Is semantic (CLIP + Qdrant) search enabled on this deployment?"
 *
 * `GET /api/search?limit=1` answers `semanticAvailable` without needing a text
 * query, so one cheap call per session is enough. The answer is cached in
 * `sessionStorage` and de-duplicated through a module-level promise, so twenty
 * mounted filter bars still cost exactly one request.
 *
 * The UI never depends on the answer being `true`: when the probe fails the
 * semantic toggle simply stays hidden and text search keeps working.
 */

let probePromise: Promise<boolean | null> | null = null;

async function runProbe(): Promise<boolean | null> {
  try {
    const response = await fetch("/api/search?limit=1", {
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const available = parseSemanticAvailable(await response.json());
    if (available !== null) cacheSemanticAvailability(available);
    return available;
  } catch {
    return null;
  }
}

/** Probes once per tab; a failed probe is retried on the next call. */
export async function probeSemanticAvailability(): Promise<boolean | null> {
  if (!probePromise) probePromise = runProbe();
  const value = await probePromise;
  if (value === null) probePromise = null;
  return value;
}

export interface SemanticSearchAvailability {
  /** True only when the deployment actually has the semantic path. */
  available: boolean;
  /** False until the cached value or the probe answered (avoids flicker). */
  checked: boolean;
}

export function useSemanticSearchAvailability(): SemanticSearchAvailability {
  const [state, setState] = useState<SemanticSearchAvailability>({
    available: false,
    checked: false,
  });

  useEffect(() => {
    const cached = readCachedSemanticAvailability();
    if (cached !== null) {
      setState({ available: cached, checked: true });
      return;
    }

    let cancelled = false;
    probeSemanticAvailability().then((value) => {
      if (cancelled) return;
      setState({ available: value === true, checked: true });
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
