const PLACEHOLDER_PATTERNS = [
  /^your[-_]/i,
  /^change[-_]?me/i,
  /^dummy/i,
  /^example/i,
  /^placeholder/i,
  /^test[-_]?(key|value|verification)/i,
  /^x{4,}$/i,
  /^0{4,}$/,
];

/**
 * Returns true only when a verification code looks like a real token
 * (Google Search Console / Bing Webmaster Tools), not a .env.example
 * placeholder. Keeps broken meta tags off the site.
 */
export function isRealVerificationCode(
  value: string | undefined | null,
): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < 8) return false;
  return !PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}
