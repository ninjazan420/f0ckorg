import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { checkCsrf } from "@/lib/csrf";
import { shouldUseSecureCookies } from "@/lib/auth-cookie-policy";
import { getPublicOrigin } from "@/lib/public-url";
import { isFilteredListView } from "@/lib/seo-policy";

// Protected paths that require authentication
const PROTECTED_PATHS = [
  // Admin and moderation
  "/moderation", // Moderation area
  "/admin", // Admin area

  // Account-related paths
  "/settings", // User settings
  "/account", // Account management
  "/profile/edit", // Profile editing
  "/dashboard", // User dashboard
];

// Neue Arrays für rollenbasierte Pfade
const ADMIN_PATHS = ["/admin"];

const MODERATOR_PATHS = ["/moderation"];

export async function proxy(request: NextRequest) {
  // Blockieren von direkten Subrequest-Anfragen nur in Produktion
  // oder mit Ausnahmen für bestimmte Entwicklungsumgebungen
  if (request.headers.get("x-middleware-subrequest")) {
    // Erlaube Subrequests in der Entwicklungsumgebung
    if (process.env.NODE_ENV === "development") {
      console.log("Allowing proxy subrequest in development mode");
      const path = request.nextUrl.pathname;

      // Optional: Prüfe, ob der Pfad für bestimmte kritische Routen ist
      if (path.startsWith("/api/auth") || path.includes("/admin")) {
        console.warn(
          "Blocking sensitive subrequest even in development:",
          path,
        );
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else {
      // In der Produktion alle Subrequests blockieren
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const path = request.nextUrl.pathname;
  const filteredListView = isFilteredListView(
    path,
    request.nextUrl.searchParams,
  );

  // Tag paths are lowercase-only. `/tag/Sommerkadse` answered 200 but
  // canonicalised to `/tag/sommerkadse`, so Search Console saw a separate URL
  // that points elsewhere (duplicate / soft 404 noise). Answer with a permanent
  // redirect to the canonical spelling instead, query string included.
  // Percent-escapes (`%C3%A4`) are ignored so encoded non-ASCII tags that are
  // already lowercase are not redirected.
  const pathWithoutEscapes = path.replace(/%[0-9A-Fa-f]{2}/g, "");
  if (/^\/tag\//.test(path) && /[A-Z]/.test(pathWithoutEscapes)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = path.toLowerCase();
    redirectUrl.search = request.nextUrl.search;
    return NextResponse.redirect(redirectUrl, 301);
  }

  // `/posts?tag=<single>` is a duplicate of the canonical `/tag/<name>` page.
  // Redirect it permanently so filtered-query URLs do not pile up in Search
  // Console as soft 404s / alternate canonicals. Combined filters stay on
  // `/posts` (and are noindex via its metadata).
  if (path === "/posts") {
    const params = request.nextUrl.searchParams;
    const activeKeys = [...new Set(params.keys())].filter(
      (key) =>
        key !== "_rsc" &&
        params.getAll(key).some((value) => value.trim().length > 0),
    );
    const tagValues = params
      .getAll("tag")
      .map((value) => value.trim())
      .filter(Boolean);
    if (activeKeys.length === 1 && activeKeys[0] === "tag" && tagValues.length === 1) {
      const normalizedTag = tagValues[0]
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "_");
      if (normalizedTag) {
        const redirectUrl = request.nextUrl.clone();
        redirectUrl.pathname = `/tag/${encodeURIComponent(normalizedTag)}`;
        redirectUrl.search = "";
        return NextResponse.redirect(redirectUrl, 301);
      }
    }
  }

  // Legacy single-rating parameters on a post URL (from old filter links)
  // are not part of the canonical post page. Strip them permanently while
  // keeping current params such as `?ratings=safe,sketchy`.
  if (/^\/post\/[^/]+\/?$/.test(path)) {
    const params = request.nextUrl.searchParams;
    if (params.has("contentRating") || params.has("rating")) {
      const redirectUrl = request.nextUrl.clone();
      redirectUrl.searchParams.delete("contentRating");
      redirectUrl.searchParams.delete("rating");
      return NextResponse.redirect(redirectUrl, 301);
    }
  }

  // DM attachments live under /public/uploads/messages so existing messages keep
  // working, but they must never be served as static files: Next snapshots the
  // public folder at boot and would hand them out to anyone with the URL. The
  // authenticated reader is /api/attachments/[...path]. Block the static path
  // here, before the filesystem handler sees it.
  if (/^\/uploads\/messages(\/|$)/i.test(path)) {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Forward x-forwarded-proto header for Cloudflare
  const proto = request.headers.get("x-forwarded-proto");

  // Zentraler CSRF-Schutz für alle cookie-authentifizierten API-Mutationen:
  // Origin (Fallback Referer) muss zur eigenen Origin passen, sonst 403.
  // X-API-Key-Requests sind ausgenommen (kein Ambient-Cookie).
  if (path.startsWith("/api/")) {
    const allowedOrigins = [
      process.env.NEXTAUTH_URL,
      process.env.AUTH_URL,
      process.env.NEXT_PUBLIC_BASE_URL,
      process.env.ALLOWED_ORIGIN,
      process.env.NODE_ENV === "production" ? "https://f0ck.org" : null,
      process.env.NODE_ENV === "production" ? "https://www.f0ck.org" : null,
      ...(process.env.ALLOWED_ORIGINS || "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    ];
    const csrf = checkCsrf({
      method: request.method,
      path,
      cookieHeader: request.headers.get("cookie"),
      apiKeyHeader: request.headers.get("x-api-key"),
      originHeader: request.headers.get("origin"),
      refererHeader: request.headers.get("referer"),
      hostHeader: request.headers.get("host"),
      forwardedHostHeader: request.headers.get("x-forwarded-host"),
      forwardedProtoHeader:
        request.headers.get("x-forwarded-proto") ||
        request.nextUrl.protocol.replace(/:$/, ""),
      trustedOrigins: allowedOrigins,
    });
    if (!csrf.allowed) {
      return NextResponse.json(
        { error: "Invalid request origin" },
        { status: 403 },
      );
    }

    const response = NextResponse.next();
    if (proto) {
      response.headers.set("x-forwarded-proto", proto);
    }
    response.headers.set(
      "Access-Control-Allow-Origin",
      process.env.ALLOWED_ORIGIN || "*",
    );
    response.headers.set(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS",
    );
    response.headers.set(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-API-Key, X-CSRF-Token, X-Requested-With",
    );
    return response;
  }

  // Check if this is a protected path
  const isPublicModeration = path === "/moderation/public" || path.startsWith("/moderation/public/");
  const isProtectedPath =
    !isPublicModeration &&
    PROTECTED_PATHS.some((protectedPath) =>
      path.startsWith(protectedPath),
    );

  // Prüfen, ob es ein Admin- oder Moderator-Pfad ist
  const isAdminPath = ADMIN_PATHS.some((adminPath) =>
    path.startsWith(adminPath),
  );

  const isModeratorPath =
    !isPublicModeration &&
    MODERATOR_PATHS.some((modPath) => path.startsWith(modPath));

  // Wenn kein geschützter Pfad, freien Zugriff erlauben
  if (!isProtectedPath && !isAdminPath && !isModeratorPath) {
    const response = NextResponse.next();
    if (filteredListView) {
      response.headers.set("X-Robots-Tag", "noindex, follow");
    }
    return response;
  }

  console.log(`Checking auth for path: ${path}`);

  try {
    const useSecureCookies = shouldUseSecureCookies();
    const token = await getToken({
      req: request,
      secret: process.env.NEXTAUTH_SECRET,
      secureCookie: useSecureCookies,
    });

    // Wenn kein Token vorhanden ist, zur Login-Seite umleiten
    if (!token) {
      console.log(`No auth token, redirecting to login`);
      const loginUrl = new URL("/login", getPublicOrigin());
      loginUrl.searchParams.set("callbackUrl", path);
      return NextResponse.redirect(loginUrl);
    }

    // Rollenprüfung für Admin-Bereiche
    if (isAdminPath && token.role !== "admin") {
      console.log(`User is not an admin, access denied to: ${path}`);
      return NextResponse.redirect(new URL("/", getPublicOrigin()));
    }

    // Rollenprüfung für Moderator-Bereiche
    if (
      isModeratorPath &&
      !["admin", "moderator"].includes(token.role as string)
    ) {
      console.log(
        `User is not a moderator or admin, access denied to: ${path}`,
      );
      return NextResponse.redirect(new URL("/", getPublicOrigin()));
    }

    console.log(`User authenticated, proceeding to: ${path}`);

    // Im Middleware CSRF-Validierung überprüfen
    if (
      path.startsWith("/api/") &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method)
    ) {
      // CSRF-Token aus Header oder Cookie prüfen
      const csrfToken = request.headers.get("x-csrf-token");
      const csrfCookie = request.cookies.get("next-auth.csrf-token");
      const expectedToken = csrfCookie?.value;

      // Nur wenn cookies und header existieren
      if (csrfCookie && !csrfToken) {
        console.warn("CSRF token missing in request headers");
        return NextResponse.json(
          { error: "CSRF token required" },
          { status: 403 },
        );
      }

      if (csrfCookie && csrfToken && !expectedToken?.includes(csrfToken)) {
        console.warn("Invalid CSRF token");
        return NextResponse.json(
          { error: "Invalid CSRF token" },
          { status: 403 },
        );
      }
    }

    // CSP-Header hinzufügen
    const response = NextResponse.next();
    response.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; " +
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.hcaptcha.com https://newassets.hcaptcha.com; " +
        "style-src 'self' 'unsafe-inline' https://assets.hcaptcha.com; " +
        "img-src 'self' data: blob: https:; " +
        "media-src 'self' data: blob: https:; " +
        "connect-src 'self' https: wss: https://api.giphy.com https://media.giphy.com https://api.hcaptcha.com https://newassets.hcaptcha.com; " +
        "frame-src https://*.hcaptcha.com https://newassets.hcaptcha.com; " +
        "worker-src 'self' blob: https://newassets.hcaptcha.com;",
    );

    return response;
  } catch (error) {
    console.error(
      `Error checking auth token: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
    const loginUrl = new URL("/login", getPublicOrigin());
    loginUrl.searchParams.set("callbackUrl", path);
    loginUrl.searchParams.set("error", "AuthCheckError");
    return NextResponse.redirect(loginUrl);
  }
}

// Configure middleware for all protected paths
export const config = {
  matcher: [
    "/", // Root path - cookie handling
    "/posts", // Single-tag filter URL -> canonical /tag/<name> redirect
    "/comments", // Filtered list views -> X-Robots-Tag noindex, follow
    "/users", // Filtered list views -> X-Robots-Tag noindex, follow
    "/tags", // Filtered list views -> X-Robots-Tag noindex, follow
    "/pools", // Filtered list views -> X-Robots-Tag noindex, follow
    "/post/:path*", // Post pages - cookie handling
    "/tag/:path*", // Tag pages - permanent redirect to the lowercase tag path
    "/moderation/:path*",
    "/admin/:path*",
    "/settings/:path*",
    "/account/:path*",
    "/profile/edit/:path*",
    "/dashboard/:path*",
    "/api/:path*",
    "/uploads/:path*",
  ],
};
