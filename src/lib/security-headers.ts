/**
 * Security Headers Utility
 * 
 * Provides additional security headers and middleware for API routes.
 * Use these helpers to add consistent security across all API endpoints.
 */

import { NextRequest, NextResponse } from 'next/server';

/**
 * Security headers applied to all API responses
 */
export const API_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
};

/**
 * CORS configuration for API routes
 */
export const CORS_CONFIG = {
  // Honour the configured origin; falls back to the primary site.
  'Access-Control-Allow-Origin':
    process.env.ALLOWED_ORIGIN || process.env.NEXTAUTH_URL || 'https://f0ck.org',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  // X-API-Key is required for API-key authentication on the content routes.
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-API-Key, X-CSRF-Token, X-Requested-With',
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Max-Age': '86400',
};

/**
 * Apply security headers to a response
 */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  
  Object.entries(API_SECURITY_HEADERS).forEach(([key, value]) => {
    headers.set(key, value);
  });
  
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Create a JSON response with security headers
 */
export function secureJsonResponse(
  data: unknown,
  status: number = 200,
  additionalHeaders: Record<string, string> = {}
): NextResponse {
  const response = NextResponse.json(data, { status });
  
  Object.entries(API_SECURITY_HEADERS).forEach(([key, value]) => {
    response.headers.set(key, value);
  });
  
  Object.entries(additionalHeaders).forEach(([key, value]) => {
    response.headers.set(key, value);
  });
  
  return response;
}

/**
 * Create an error response with security headers
 */
export function secureErrorResponse(
  message: string,
  status: number = 400
): NextResponse {
  return secureJsonResponse({ error: message }, status);
}

/**
 * Validate request origin
 */
export function validateOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  
  if (!origin) {
    // Same-origin requests don't have Origin header
    return true;
  }
  
  const allowedOrigins = [
    'https://f0ck.org',
    'https://www.f0ck.org',
    'http://localhost:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001',
  ];
  
  return allowedOrigins.includes(origin.toLowerCase());
}

/**
 * Get client IP from request
 */
export function getClientIp(request: NextRequest): string {
  const forwardedFor = request.headers.get('x-forwarded-for');
  const realIp = request.headers.get('x-real-ip');
  
  if (forwardedFor) {
    return forwardedFor.split(',')[0].trim();
  }
  
  return realIp || 'anonymous';
}

/**
 * Sanitize user input
 */
export function sanitizeInput(input: string, maxLength: number = 1000): string {
  // Remove null bytes
  let sanitized = input.replace(/\0/g, '');
  
  // Trim whitespace
  sanitized = sanitized.trim();
  
  // Limit length
  if (sanitized.length > maxLength) {
    sanitized = sanitized.substring(0, maxLength);
  }
  
  return sanitized;
}

/**
 * Validate MongoDB ObjectId
 */
export function isValidObjectId(id: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(id);
}

/**
 * Validate numeric ID
 */
export function isValidNumericId(id: string): boolean {
  return /^\d+$/.test(id);
}
