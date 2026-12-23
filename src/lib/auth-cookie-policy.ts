/**
 * Cookie security policy shared by auth.ts, proxy.ts and the OAuth link
 * routes.
 *
 * NextAuth derives the `__Secure-` / `__Host-` cookie prefixes and the `Secure`
 * attribute from `NEXTAUTH_URL` (in the old code). A misconfigured internal
 * `NEXTAUTH_URL=http://localhost:3000` therefore silently disabled `Secure`
 * on every auth cookie in production. Production always runs behind TLS
 * (Cloudflare/nginx), so production enforces `Secure` unconditionally; outside
 * production an explicit https URL still opts in for local TLS testing.
 */
export function shouldUseSecureCookies(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.NODE_ENV === "production") return true;
  for (const key of ["NEXTAUTH_URL", "AUTH_URL", "NEXT_PUBLIC_BASE_URL"]) {
    const value = env[key];
    if (typeof value === "string" && value.startsWith("https://")) {
      return true;
    }
  }
  return false;
}
