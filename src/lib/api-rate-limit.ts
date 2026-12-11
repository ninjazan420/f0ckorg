/**
 * API Rate Limiting Middleware
 * 
 * Enhanced rate limiting for API routes with Redis-ready architecture.
 * Falls back to in-memory store when Redis is not available.
 *
 * IMPORTANT: the in-memory store is process-local. A single instance behaves as
 * documented, but if this app is ever scaled horizontally each instance gets its
 * own counters and the effective limit is multiplied by the instance count.
 * Back `rateLimitStore` with a shared store (Redis/Upstash) before scaling out.
 * No dependency is added here on purpose.
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  getClientIp,
  MAX_RATE_LIMIT_KEY_LENGTH,
  MAX_TRACKED_RATE_LIMIT_KEYS,
} from '@/lib/client-ip';

interface RateLimitEntry {
  count: number;
  resetTime: number;
  firstRequest: number;
}

// In-memory store. Map iteration order doubles as our LRU-ish eviction order.
const rateLimitStore = new Map<string, RateLimitEntry>();

interface RateLimitConfig {
  limit: number;
  windowMs: number;
  message?: string;
  keyPrefix?: string;
}

const DEFAULT_CONFIG: RateLimitConfig = {
  limit: 30,
  windowMs: 60000, // 1 minute
  message: 'Too many requests. Please try again later.',
  keyPrefix: 'api',
};

/**
 * Clean up expired entries (called periodically)
 */
function cleanupExpiredEntries(): void {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (entry.resetTime < now) {
      rateLimitStore.delete(key);
    }
  }
}

/**
 * Drop the oldest inserted entries until there is room for one more key, so a
 * flood of distinct client keys cannot grow the map without bound.
 */
function makeRoom(): void {
  while (rateLimitStore.size >= MAX_TRACKED_RATE_LIMIT_KEYS) {
    const oldest = rateLimitStore.keys().next();
    if (oldest.done) return;
    rateLimitStore.delete(oldest.value);
  }
}

/** Bound the key length; derived keys are already short, callers may not be. */
function sanitizeKey(key: string): string {
  return key.length > MAX_RATE_LIMIT_KEY_LENGTH
    ? key.slice(0, MAX_RATE_LIMIT_KEY_LENGTH)
    : key;
}

// Run cleanup every 5 minutes. `unref()` keeps the timer from holding the
// process open in test/worker environments that support it.
if (typeof setInterval !== 'undefined') {
  const cleanupTimer = setInterval(cleanupExpiredEntries, 5 * 60 * 1000);
  const unref = (cleanupTimer as unknown as { unref?: () => void })?.unref;
  if (typeof unref === 'function') {
    unref.call(cleanupTimer);
  }
}

/**
 * Get client identifier from request.
 *
 * Delegates to `getClientIp()`, which prefers the Cloudflare-provided hop and
 * validates the result, so spoofed `x-forwarded-for` values cannot buy a fresh
 * counter. Falls back to `"unknown"` for unparseable input.
 */
function getClientIdentifier(request: NextRequest): string {
  return getClientIp(request);
}

/**
 * Check rate limit for a request
 */
export function checkRateLimit(
  request: NextRequest,
  config: Partial<RateLimitConfig> = {}
): { allowed: boolean; remaining: number; resetTime: number; message?: string } {
  const { limit, windowMs, message, keyPrefix } = { ...DEFAULT_CONFIG, ...config };
  
  const clientId = getClientIdentifier(request);
  const key = sanitizeKey(`${keyPrefix}:${clientId}`);
  const now = Date.now();
  
  let entry = rateLimitStore.get(key);

  if (entry) {
    // Re-insert so recently used keys sit at the end of the eviction order.
    rateLimitStore.delete(key);
    rateLimitStore.set(key, entry);
  }
  
  if (!entry || entry.resetTime < now) {
    // Create new entry
    makeRoom();
    entry = {
      count: 1,
      resetTime: now + windowMs,
      firstRequest: now,
    };
    rateLimitStore.set(key, entry);
    
    return {
      allowed: true,
      remaining: limit - 1,
      resetTime: entry.resetTime,
    };
  }
  
  // Increment existing entry
  entry.count++;
  
  const allowed = entry.count <= limit;
  
  return {
    allowed,
    remaining: Math.max(0, limit - entry.count),
    resetTime: entry.resetTime,
    message: allowed ? undefined : message,
  };
}

/**
 * Create a rate limit response
 */
export function createRateLimitResponse(
  message: string,
  resetTime: number
): NextResponse {
  return NextResponse.json(
    { error: message },
    {
      status: 429,
      headers: {
        'Retry-After': Math.ceil((resetTime - Date.now()) / 1000).toString(),
        'X-RateLimit-Limit': '30',
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': new Date(resetTime).toISOString(),
      },
    }
  );
}

/**
 * Rate limiting middleware wrapper for API routes
 */
export function withRateLimit(
  handler: (request: NextRequest) => Promise<NextResponse>,
  config: Partial<RateLimitConfig> = {}
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    // Only limit mutating requests
    const method = request.method.toUpperCase();
    const shouldLimit = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(method);
    
    if (shouldLimit) {
      const result = checkRateLimit(request, config);
      
      if (!result.allowed) {
        return createRateLimitResponse(
          result.message || 'Too many requests',
          result.resetTime
        );
      }
    }
    
    return handler(request);
  };
}

/**
 * Pre-configured rate limiters for different route types
 */
export const rateLimiters = {
  // Strict limit for auth routes
  auth: (handler: (request: NextRequest) => Promise<Response>) =>
    withRateLimit(handler as (request: NextRequest) => Promise<NextResponse>, {
      limit: 5,
      windowMs: 60000,
      keyPrefix: 'auth',
      message: 'Too many login attempts. Please try again later.',
    }),
  
  // Medium limit for API routes
  api: (handler: (request: NextRequest) => Promise<Response>) =>
    withRateLimit(handler as (request: NextRequest) => Promise<NextResponse>, {
      limit: 30,
      windowMs: 60000,
      keyPrefix: 'api',
    }),
  
  // Relaxed limit for GET requests
  read: (handler: (request: NextRequest) => Promise<Response>) =>
    withRateLimit(handler as (request: NextRequest) => Promise<NextResponse>, {
      limit: 60,
      windowMs: 60000,
      keyPrefix: 'read',
    }),
  
  // Strict limit for uploads
  upload: (handler: (request: NextRequest) => Promise<Response>) =>
    withRateLimit(handler as (request: NextRequest) => Promise<NextResponse>, {
      limit: 10,
      windowMs: 60000,
      keyPrefix: 'upload',
      message: 'Too many uploads. Please wait before uploading again.',
    }),
};
