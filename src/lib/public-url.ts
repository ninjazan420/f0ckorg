/**
 * Public origin used for server-generated redirects (e.g. the OAuth account
 * link routes) and for accepting same-site mutation origins.
 *
 * Never derive the public origin from `request.url`/`req.nextUrl.origin`: in
 * the deployment the app listens on an internal address (`localhost:3000`),
 * which leaked `Location: http://localhost:3000/login` to clients. The source
 * of truth is the configured public URL (`NEXTAUTH_URL` / `AUTH_URL` /
 * `NEXT_PUBLIC_BASE_URL`), falling back to the canonical site origin.
 *
 * `localhost` / loopback values are ignored in production so a copied dev
 * `.env` cannot redirect production users to an unreachable internal host.
 */

const PRODUCTION_FALLBACK_ORIGIN = "https://f0ck.org";
const DEVELOPMENT_FALLBACK_ORIGIN = "http://localhost:3000";

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0"
  );
}

function parseOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function getPublicOrigin(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const isProduction = env.NODE_ENV === "production";
  const candidates = [
    env.NEXTAUTH_URL,
    env.AUTH_URL,
    env.NEXT_PUBLIC_BASE_URL,
  ];

  for (const candidate of candidates) {
    const origin = parseOrigin(candidate);
    if (!origin) continue;
    try {
      const { hostname, protocol } = new URL(origin);
      if (isProduction && (isLoopbackHostname(hostname) || protocol !== "https:")) {
        continue;
      }
      return origin;
    } catch {
      // ignore unparsable candidate
    }
  }

  return isProduction
    ? PRODUCTION_FALLBACK_ORIGIN
    : DEVELOPMENT_FALLBACK_ORIGIN;
}

/** Absolute public URL for a path (must start with "/"). */
export function getPublicUrl(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const origin = getPublicOrigin(env);
  if (!path || !path.startsWith("/")) return origin;
  return `${origin}${path}`;
}
