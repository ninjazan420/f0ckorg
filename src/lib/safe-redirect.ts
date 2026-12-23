/**
 * Safe handling of NextAuth `callbackUrl` / redirect targets.
 *
 * The callback previously used `url.startsWith(baseUrl)`, which accepts
 * `http://f0ck.org@evil.example` because the browser parses everything before
 * `@` as userinfo and navigates to `evil.example`. Parsing both URLs and
 * comparing canonical `.origin` values (and rejecting userinfo) closes that
 * open redirect. Protocol-relative (`//evil.example`) and relative targets are
 * resolved against the trusted base and must stay on the same origin.
 */

function parseBase(baseUrl: string): URL | null {
  try {
    const base = new URL(baseUrl);
    if (base.protocol !== "http:" && base.protocol !== "https:") return null;
    return base;
  } catch {
    return null;
  }
}

/**
 * Resolves a user-controlled redirect target against the trusted base.
 * Returns the absolute URL on the allowed origin, or the base URL itself when
 * the target is missing, malformed, cross-origin or carries userinfo.
 */
export function resolveSafeRedirect(url: string, baseUrl: string): string {
  const base = parseBase(baseUrl);
  if (!base) return "/";

  const raw = typeof url === "string" ? url.trim() : "";
  if (!raw) return base.toString();

  // Reject protocol-relative targets (`//evil.example`) and backslash forms
  // that some URL parsers normalise to a network-path reference.
  if (/^[/\\]{2}/.test(raw)) return base.toString();

  let target: URL;
  try {
    target = raw.startsWith("/") ? new URL(raw, base) : new URL(raw);
  } catch {
    return base.toString();
  }

  // Credentials in the authority are never a legitimate same-origin target.
  if (target.username || target.password) return base.toString();
  if (target.origin !== base.origin) return base.toString();

  return target.toString();
}
