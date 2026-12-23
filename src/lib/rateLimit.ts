import { NextResponse, NextRequest } from "next/server";
import {
  getClientIp,
  MAX_RATE_LIMIT_KEY_LENGTH,
  MAX_TRACKED_RATE_LIMIT_KEYS,
} from "@/lib/client-ip";

/**
 * Process-local in-memory rate limiting.
 *
 * IMPORTANT: counters live in the memory of a single Node process. That matches
 * the current single-instance deployment, but if the app is ever scaled
 * horizontally every instance keeps its own counters and the effective limit is
 * multiplied by the instance count. Back these counters with a shared store
 * (Redis/Upstash) before scaling out. No dependency is added here on purpose.
 */

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

// A Map preserves insertion order, which gives us a cheap LRU-ish eviction
// order without any extra bookkeeping.
const store = new Map<string, RateLimitEntry>();

/** Expired-entry sweeps are throttled so the hot path stays O(1)-ish. */
const CLEANUP_INTERVAL_MS = 1000;
let lastCleanupAt = 0;

/**
 * Caller-supplied keys (e.g. `login_1.2.3.4_alice`) are used verbatim because
 * they may already contain an identifier; we only bound their length. Keys
 * derived from request headers go through `getClientIp()` instead.
 */
function normalizeKey(key: string): string {
  const raw = typeof key === "string" ? key : String(key ?? "");
  const value = raw.length > 0 ? raw : "default";
  return value.length > MAX_RATE_LIMIT_KEY_LENGTH
    ? value.slice(0, MAX_RATE_LIMIT_KEY_LENGTH)
    : value;
}

/** Drop the oldest inserted entries until there is room for one more key. */
function makeRoom(): void {
  while (store.size >= MAX_TRACKED_RATE_LIMIT_KEYS) {
    const oldest = store.keys().next();
    if (oldest.done) return;
    store.delete(oldest.value);
  }
}

function cleanupExpired(now: number): void {
  if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
  lastCleanupAt = now;

  for (const [key, entry] of store) {
    if (entry.resetTime < now) {
      store.delete(key);
    }
  }
}

/** Record one hit for `rawKey` inside the window and return the current entry. */
function hit(rawKey: string, windowMs: number): RateLimitEntry {
  const key = normalizeKey(rawKey);
  const now = Date.now();

  cleanupExpired(now);

  let entry = store.get(key);
  if (entry) {
    // Re-insert so recently used keys sit at the end of the eviction order.
    store.delete(key);
    store.set(key, entry);
  }

  if (!entry || entry.resetTime < now) {
    entry = {
      count: 0,
      resetTime: now + windowMs,
    };
    makeRoom();
    store.set(key, entry);
  }

  entry.count += 1;
  return entry;
}

/** Drops one or more counters (e.g. after a successful login). */
export function resetRateLimitKeys(keys: readonly string[]): void {
  for (const key of keys) {
    if (typeof key === "string" && key.length > 0) {
      store.delete(normalizeKey(key));
    }
  }
}

// Legacy function for backward compatibility
export function rateLimitLegacy(
  key: string = "default",
  limit: number = 5,
  timeWindowInSeconds: number = 60,
) {
  const entry = hit(key, timeWindowInSeconds * 1000);
  const isRateLimited = entry.count > limit;

  if (isRateLimited) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      { status: 429 },
    );
  }

  return null;
}

// New async function for email routes
interface RateLimitOptions {
  request: NextRequest;
  limit: number;
  window: number; // in milliseconds
  message?: string;
}

interface RateLimitResult {
  success: boolean;
  message?: string;
}

export async function rateLimit(
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  const {
    request,
    limit,
    window,
    message = "Too many requests. Please try again later.",
  } = options;

  // Spoof-resistant client identity: validated IP literal or "unknown".
  const ip = getClientIp(request);

  const entry = hit(`rate_limit_${ip}`, window);
  const isRateLimited = entry.count > limit;

  return {
    success: !isRateLimited,
    message: isRateLimited ? message : undefined,
  };
}
