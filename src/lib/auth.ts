import { AuthOptions, DefaultSession, Session } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import DiscordProvider from "next-auth/providers/discord";
import GitHubProvider from "next-auth/providers/github";
import dbConnect from "./db/mongodb";
import User from "../models/User";
import bcrypt from "bcryptjs";
import { shouldUseSecureCookies } from "@/lib/auth-cookie-policy";
import { checkLoginRateLimit, clearLoginRateLimit } from "@/lib/login-rate-limit";
import { getPublicOrigin } from "@/lib/public-url";
import { resolveSafeRedirect } from "@/lib/safe-redirect";
import { getServerSession } from "next-auth/next";
import {
  buildBanMessage,
  isBanActive,
  resolveEffectiveRole,
} from "@/lib/moderation";
import { evaluateStaffIdentity, type StaffRole } from "@/lib/staff-guard";

// Extend the built-in session types
declare module "next-auth" {
  interface Session extends DefaultSession {
    user: {
      id: string;
      username?: string;
      role: string;
      avatar?: string | null;
      bio?: string | null;
    } & DefaultSession["user"];
    maxAge?: number;
  }
}

// Extend the built-in JWT types
declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    username: string;
    email?: string | null;
    role: string;
    avatar?: string | null;
    bio?: string | null;
    stayLoggedIn?: boolean;
    exp?: number; // Expiration time of the token
    discordId?: string;
    discordUsername?: string;
    githubId?: string;
    githubUsername?: string;
    // Epoch ms of the last periodic role/ban revalidation against MongoDB.
    lastRevalidated?: number;
    /**
     * `moderation.sessionVersion` the token was issued with. A different value
     * in MongoDB means the account was force-logged-out (or banned) → the token
     * is invalidated by the periodic revalidation.
     */
    sessionVersion?: number;
    /** Wall-clock ms when this login session stops being valid (8 h / 30 d). */
    sessionExpiresAt?: number;
    iat?: number;
  }
}

/** Default session lifetime (8 h) and "stay logged in" lifetime (30 d). */
const SESSION_SHORT_MS = 8 * 60 * 60 * 1000;
const SESSION_LONG_MS = 30 * 24 * 60 * 60 * 1000;

/** Secure cookies/prefixes are enforced in production even if NEXTAUTH_URL is
 * misconfigured to http://localhost. */
const useSecureCookies = shouldUseSecureCookies();

/** Adapts NextAuth's plain header bag to the Headers-like shape getClientIp() takes. */
function toClientIpRequest(req: any): { headers: { get(name: string): string | null } } {
  const headers = req?.headers && typeof req.headers === "object" ? req.headers : {};
  return {
    headers: {
      get(name: string): string | null {
        const lower = name.toLowerCase();
        let value: unknown = headers[lower];
        if (value === undefined) {
          for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === lower) {
              value = headers[key];
              break;
            }
          }
        }
        if (Array.isArray(value)) return value.join(",");
        return typeof value === "string" ? value : null;
      },
    },
  };
}

/** Raised while a banned account tries to sign in through an OAuth provider. */
class BannedAccountError extends Error {}

/** Version of `moderation.sessionVersion` a freshly minted token starts with. */
function moderationSessionVersion(user: any): number {
  const version = user?.moderation?.sessionVersion;
  return typeof version === "number" ? version : 0;
}

/**
 * A temporary ban whose `bannedUntil` has passed is over: restore `role` to
 * "user" so the account is usable again (never premium/moderator). The ban
 * reason, `bannedAt` and the past `bannedUntil` stay on the document and
 * `banNoticePending` is set to true, so /api/user/ban-notice shows the notice
 * exactly once (until the client acknowledges it).
 *
 * Idempotent by construction: the update only matches while `role` is still
 * "banned". After the first write the role is "user", so every later sign-in or
 * revalidation matches zero documents and performs no write. A ban that is
 * applied again sets `role: "banned"` + `banNoticePending: false`, which is a
 * new ban and therefore fires again exactly once.
 *
 * Returns the role this sign-in / session should carry.
 */
async function normalizeExpiredBan(user: any): Promise<string> {
  const effectiveRole = resolveEffectiveRole(user);

  if (user?.role !== "banned" || effectiveRole === "banned") {
    return effectiveRole;
  }

  try {
    // Lifting the ban also queues the "your ban has ended" notice.
    await User.updateOne(
      { _id: user._id, role: "banned" },
      {
        $set: {
          role: effectiveRole,
          "moderation.banNoticePending": true,
        },
      },
    );
    // Keep the in-memory copy coherent for callers that read it afterwards.
    user.role = effectiveRole;
  } catch (error) {
    console.error("[auth] Failed to lift an expired ban:", error);
  }

  return effectiveRole;
}

/** Refuses the sign-in when the account is still locked out. */
function assertNotBanned(user: any): void {
  if (isBanActive(user)) {
    throw new BannedAccountError(buildBanMessage(user));
  }
}

const HCAPTCHA_VERIFY_URL = "https://api.hcaptcha.com/siteverify";

let warnedMissingHcaptchaSecret = false;

export type HcaptchaVerification =
  | { ok: true; skipped: boolean }
  | { ok: false; reason: "missing-token" | "rejected" | "unavailable" };

/**
 * Server-side hCaptcha verification for the credentials provider.
 *
 * Enforcement is keyed on `HCAPTCHA_SECRET`:
 * - secret configured  → FAIL CLOSED: missing/invalid token refuses the login.
 * - secret missing     → pass through (do not lock everyone out) + one warning.
 *
 * `remoteip` is deliberately NOT sent: behind Cloudflare the forwarded client
 * IP never matches the IP hCaptcha saw, which produced `invalid-remoteip` and
 * rejected perfectly valid logins. hCaptcha hostname/binding still applies.
 */
export async function verifyHcaptchaToken(
  token: unknown,
): Promise<HcaptchaVerification> {
  const secret = process.env.HCAPTCHA_SECRET;

  if (!secret) {
    if (!warnedMissingHcaptchaSecret) {
      warnedMissingHcaptchaSecret = true;
      console.warn(
        "[auth] HCAPTCHA_SECRET is not configured — server-side captcha verification for password login is disabled (fail-open). Set HCAPTCHA_SECRET to enforce it.",
      );
    }
    return { ok: true, skipped: true };
  }

  if (typeof token !== "string" || token.trim().length === 0) {
    return { ok: false, reason: "missing-token" };
  }
  if (token.length > 8192) {
    return { ok: false, reason: "rejected" };
  }

  try {
    const form = new URLSearchParams();
    form.append("secret", secret);
    form.append("response", token.trim());

    const res = await fetch(HCAPTCHA_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      cache: "no-store",
    });

    if (!res.ok) {
      console.warn(
        `[auth] hCaptcha siteverify responded with HTTP ${res.status} — rejecting login attempt.`,
      );
      return { ok: false, reason: "unavailable" };
    }

    const result = (await res.json()) as {
      success?: boolean;
      "error-codes"?: string[];
    };

    if (result?.success === true) {
      return { ok: true, skipped: false };
    }

    const codes = Array.isArray(result?.["error-codes"])
      ? result["error-codes"]
      : [];
    console.warn(
      `[auth] hCaptcha verification failed for login attempt: ${codes.join(", ") || "unknown"}`,
    );
    if (codes.includes("invalid-secret")) {
      console.error(
        "[auth] HCAPTCHA_SECRET is invalid — the secret was rotated in the hCaptcha dashboard. Update HCAPTCHA_SECRET in the server .env (sitekey stays the same).",
      );
    }
    return { ok: false, reason: "rejected" };
  } catch (error) {
    console.error("[auth] hCaptcha verification error:", error);
    return { ok: false, reason: "unavailable" };
  }
}

export const authOptions: AuthOptions = {
  providers: [
    DiscordProvider({
      clientId: process.env.AUTH_DISCORD_ID!,
      clientSecret: process.env.AUTH_DISCORD_SECRET!,
    }),
    GitHubProvider({
      clientId: process.env.AUTH_GITHUB_ID || process.env.AUTH_GITHUB_CLIENT_ID || "",
      clientSecret: process.env.AUTH_GITHUB_SECRET || process.env.AUTH_GITHUB_CLIENT_SECRET || "",
    }),
    CredentialsProvider({
      name: "credentials",
      credentials: {
        username: {
          label: "Username",
          type: "text",
          placeholder: "Username",
        },
        password: {
          label: "Password",
          type: "password",
          placeholder: "••••••••",
        },
        stayLoggedIn: {
          label: "Stay logged in",
          type: "checkbox",
        },
        // hCaptcha token from the login widget. `captchaToken` is accepted as
        // an alias for older clients.
        hcaptchaToken: {
          label: "hCaptcha token",
          type: "text",
        },
        captchaToken: {
          label: "hCaptcha token (legacy field name)",
          type: "text",
        },
      },
      async authorize(credentials, req) {
        try {
          // Validate request origin with more flexibility
          const origin = req?.headers?.origin;

          // Enable origin validation with support for localhost
          if (origin) {
            const allowedOrigins = [
              "https://f0ck.org",
              "https://www.f0ck.org",
              "http://localhost:3000",
              "http://localhost:3001",
              "http://127.0.0.1:3000",
              "http://127.0.0.1:3001",
              // Tailscale / local network
              "http://mohican:3000",
              "http://mohican:3001",
              "https://mohican:3000",
              "https://mohican:3001",
            ];
            const extraOrigins = (process.env.ALLOWED_ORIGINS || "")
              .split(",")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean);

            // Normalize origin to lowercase for comparison
            const normalizedOrigin = origin.toLowerCase();

            const isSuffixAllowed =
              /\.ts\.net(:\d+)?$/.test(normalizedOrigin) ||
              /^http:\/\/(100\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(
                normalizedOrigin,
              );

            // Check if request comes from an allowed origin (exact match)
            const isAllowedOrigin =
              allowedOrigins.some(
                (allowed) => normalizedOrigin === allowed.toLowerCase(),
              ) ||
              extraOrigins.includes(normalizedOrigin) ||
              isSuffixAllowed;

            if (!isAllowedOrigin) {
              console.warn(`Login attempt from unauthorized origin: ${origin}`);
              throw new Error("Unauthorized login attempt");
            }
          }

          // Apply rate limiting. Client IP comes from the trusted proxy hops
          // (never the client-supplied first X-Forwarded-For entry) and a
          // second per-account counter blocks header/IP rotation.
          const ipRequest = toClientIpRequest(req);
          const loginLimit = checkLoginRateLimit(
            ipRequest,
            credentials?.username,
          );
          if (loginLimit.limited) {
            throw new Error("Too many attempts. Please try again later");
          }

          if (!credentials?.username || !credentials?.password) {
            throw new Error("Invalid credentials");
          }

          // Validate input length
          if (
            credentials.username.length > 50 ||
            credentials.password.length > 100
          ) {
            throw new Error("Invalid input length");
          }

          // Server-side captcha check. This is the authoritative gate: the
          // browser widget used to be verified only in /api/auth/hcaptcha, so
          // a direct POST to the NextAuth callback URL skipped it entirely.
          const captchaToken =
            credentials.hcaptchaToken || credentials.captchaToken;
          const captcha = await verifyHcaptchaToken(captchaToken);
          if (!captcha.ok) {
            // Generic message: never leak whether the token was missing,
            // rejected or the provider was unreachable.
            throw new Error("Captcha verification failed");
          }

          await dbConnect();

          // Find user and validate password with timing-safe comparison
          const user = await User.findOne({ username: credentials.username });

          if (!user) {
            // Constant time for hash comparison, regardless of whether user exists
            await bcrypt.compare(
              "dummy_password",
              "$2a$10$dummyHashForTimingAttackPrevention",
            );
            throw new Error("Invalid credentials");
          }

          const isValid = await bcrypt.compare(
            credentials.password,
            user.password,
          );
          if (!isValid) {
            throw new Error("Invalid credentials");
          }

          // Banned accounts are refused with the reason and, for temporary
          // bans, the end date. Checked *after* the password so the reason is
          // never exposed to somebody who merely knows the username.
          if (isBanActive(user)) {
            throw new Error(buildBanMessage(user));
          }

          // Expired temporary ban → the account works again; the reason is
          // still surfaced once through /api/user/ban-notice.
          const effectiveRole = await normalizeExpiredBan(user);

          // For admin/mod routes, check if user has required role
          const path = req?.headers?.referer || "";
          if (
            (path.includes("/admin") || path.includes("/moderation")) &&
            (!effectiveRole || !["admin", "moderator"].includes(effectiveRole))
          ) {
            throw new Error("Insufficient permissions");
          }

          // Check if user wants to stay logged in
          const stayLoggedIn = credentials.stayLoggedIn === "true";

          // Successful credentials login clears the failed-attempt counters.
          clearLoginRateLimit(ipRequest, credentials.username);

          return {
            id: user._id.toString(),
            email: user.email,
            username: user.username,
            name: user.name,
            role: effectiveRole,
            avatar: user.avatar || null,
            bio: user.bio || null,
            stayLoggedIn, // Add stayLoggedIn information
            sessionVersion: moderationSessionVersion(user),
          };
        } catch (error: Error | unknown) {
          const errorMessage =
            error instanceof Error ? error.message : "Authentication failed";
          throw new Error(errorMessage);
        }
      },
    }),
  ],
  pages: {
    signIn: "/login",
    error: "/auth/error",
  },
  secret: process.env.NEXTAUTH_SECRET,
  debug: process.env.NODE_ENV === "development",
  events: {
    /**
     * Revoke every outstanding JWT of the signing-out account. stateless
     * NextAuth only cleared the browser cookie; bumping sessionVersion makes
     * any copied/old session token fail revalidation immediately.
     */
    async signOut({ token }) {
      const userId = typeof (token as any)?.id === "string" ? (token as any).id : "";
      if (!userId) return;
      try {
        await dbConnect();
        await User.updateOne(
          { _id: userId },
          { $inc: { "moderation.sessionVersion": 1 } },
        );
      } catch (error) {
        console.error("[auth] Failed to revoke session on sign-out:", error);
      }
    },
  },
  callbacks: {
    async redirect({ url, baseUrl }) {
      // Compare parsed origins (never a string prefix): the old
      // `url.startsWith(baseUrl)` check accepted
      // `http://f0ck.org@evil.example`. In production also ignore an internal
      // localhost base URL coming from a misconfigured environment.
      const trustedBase =
        process.env.NODE_ENV === "production"
          ? getPublicOrigin()
          : baseUrl || getPublicOrigin();
      const target = resolveSafeRedirect(url, trustedBase);
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        return trustedBase;
      }

      // Special treatment for the legacy Discord account-linking flow only.
      // Plain sign-in callbacks to /account (including ?error=... or other
      // query parameters) must keep their destination untouched.
      if (
        parsed.searchParams.get("discord-linked") === "true" ||
        (parsed.searchParams.get("state") || "").startsWith("link-account-")
      ) {
        return `${parsed.origin}/account?discord-linked=true`;
      }

      // Allow same-origin API routes
      if (parsed.pathname.startsWith("/api/")) {
        return parsed.toString();
      }

      // If no callback URL is provided, redirect to home
      if (parsed.pathname === "/login" && !parsed.searchParams.has("callbackUrl")) {
        return parsed.origin;
      }

      return parsed.toString();
    },
    async jwt({ token, user, trigger, session, account }) {
      // Discord OAuth Login Handling
      if (account?.provider === "discord" && account.access_token) {
        try {
          // Fetch Discord user data
          const discordResponse = await fetch(
            "https://discord.com/api/users/@me",
            {
              headers: {
                Authorization: `Bearer ${account.access_token}`,
              },
            },
          );

          if (!discordResponse.ok) {
            console.error("Failed to fetch Discord user data");
            return token;
          }

          const discordUser = await discordResponse.json();

          // Check if this is an account linking attempt (based on state)
          const isLinkingAccount =
            typeof account.state === "string" &&
            account.state.startsWith("link-account-");

          if (isLinkingAccount) {
            // Extract user ID from state
            const userId =
              typeof account.state === "string"
                ? account.state.split("-")[2]
                : undefined;

            if (userId && token.id === userId) {
              // Link Discord to existing account
              const existingUser = await User.findById(userId);

              if (existingUser) {
                // Check if Discord account is already linked to another user
                const discordAlreadyLinked = await User.findOne({
                  discordId: discordUser.id,
                  _id: { $ne: userId },
                });

                if (discordAlreadyLinked) {
                  console.error(
                    "Discord account already linked to another user",
                  );
                  return token;
                }

                existingUser.discordId = discordUser.id;
                existingUser.discordUsername = discordUser.username;

                // Update avatar if none set
                if (!existingUser.avatar && discordUser.avatar) {
                  existingUser.avatar = `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`;
                }

                await existingUser.save();

                // Update token
                token.discordId = existingUser.discordId;
                token.discordUsername = existingUser.discordUsername;
                token.avatar = existingUser.avatar;

                return token;
              }
            }

            console.error("Invalid account linking attempt");
            return token;
          }

          // Normal Discord login (not account linking)
          // Check if user with this Discord ID already exists
          const existingUserWithDiscord = await User.findOne({
            discordId: discordUser.id,
          });

          if (existingUserWithDiscord) {
            // User exists, log them in — unless the account is still banned.
            // Same check as the credentials provider; the reason and end date
            // are surfaced by the login error.
            assertNotBanned(existingUserWithDiscord);
            const role = await normalizeExpiredBan(existingUserWithDiscord);

            token.id = existingUserWithDiscord._id.toString();
            token.username = existingUserWithDiscord.username;
            token.email = existingUserWithDiscord.email;
            token.role = role;
            token.avatar = existingUserWithDiscord.avatar;
            token.bio = existingUserWithDiscord.bio;
            token.discordId = existingUserWithDiscord.discordId;
            token.discordUsername = existingUserWithDiscord.discordUsername;
            token.sessionVersion = moderationSessionVersion(
              existingUserWithDiscord,
            );
            return token;
          }

          // Check if user with Discord email already exists
          const existingUserWithEmail = await User.findOne({
            email: discordUser.email,
          });

          if (existingUserWithEmail) {
            // Never link or sign in a banned account.
            assertNotBanned(existingUserWithEmail);
            const role = await normalizeExpiredBan(existingUserWithEmail);

            // Link Discord account with existing user
            existingUserWithEmail.discordId = discordUser.id;
            existingUserWithEmail.discordUsername = discordUser.username;

            // Update avatar if none set
            if (!existingUserWithEmail.avatar && discordUser.avatar) {
              existingUserWithEmail.avatar = `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`;
            }

            await existingUserWithEmail.save();

            token.id = existingUserWithEmail._id.toString();
            token.username = existingUserWithEmail.username;
            token.email = existingUserWithEmail.email;
            token.role = role;
            token.avatar = existingUserWithEmail.avatar;
            token.bio = existingUserWithEmail.bio;
            token.discordId = existingUserWithEmail.discordId;
            token.discordUsername = existingUserWithEmail.discordUsername;
            token.sessionVersion = moderationSessionVersion(
              existingUserWithEmail,
            );
            return token;
          }

          // Create new user from Discord data
          // Use Discord username directly (Discord names are unique)
          let username = discordUser.username;

          // Check if username is taken
          const existingUsername = await User.findOne({ username });
          if (existingUsername) {
            // Username is taken - check if it's an old account without Discord
            if (!existingUsername.discordId) {
              // Old account without Discord - use Discord ID as suffix
              username = `${discordUser.username}_${discordUser.id.slice(-4)}`;
            } else {
              // Should not happen
              console.error("Username collision with existing Discord user");
              username = `${discordUser.username}_${discordUser.id.slice(-4)}`;
            }
          }

          const newUser = new User({
            username,
            email: discordUser.email,
            discordId: discordUser.id,
            discordUsername: discordUser.username,
            avatar: discordUser.avatar
              ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`
              : null,
            role: "user",
          });

          try {
            await newUser.save();
          } catch (saveError: any) {
            // Handle duplicate key errors specifically
            if (saveError.code === 11000) {
              console.error(
                "Duplicate key error during Discord user creation:",
                saveError.keyValue,
              );
              // Try with a different username
              username = `${discordUser.username}_${discordUser.id.slice(-6)}`;
              newUser.username = username;
              await newUser.save();
            } else {
              throw saveError;
            }
          }

          token.id = newUser._id.toString();
          token.username = newUser.username;
          token.email = newUser.email;
          token.role = newUser.role;
          token.avatar = newUser.avatar;
          token.bio = newUser.bio;
          token.discordId = newUser.discordId;
          token.discordUsername = newUser.discordUsername;
          token.sessionVersion = moderationSessionVersion(newUser);
        } catch (error) {
          // A banned account must actually be refused, not silently dropped
          // back into the (empty) token.
          if (error instanceof BannedAccountError) throw error;
          console.error("Error processing Discord OAuth:", error);
        }
      }
      // GitHub OAuth Login Handling
      else if (account?.provider === "github" && account.access_token) {
        try {
          const githubResponse = await fetch("https://api.github.com/user", {
            headers: {
              Authorization: `Bearer ${account.access_token}`,
              Accept: "application/vnd.github+json",
            },
          });

          if (!githubResponse.ok) {
            console.error("Failed to fetch GitHub user data");
            return token;
          }

          const githubUser = await githubResponse.json();

          // Account-linking flow (state: link-account-<userId>)
          const isLinkingAccount =
            typeof account.state === "string" &&
            account.state.startsWith("link-account-");

          if (isLinkingAccount) {
            const userId =
              typeof account.state === "string"
                ? account.state.split("-")[2]
                : undefined;

            if (userId && token.id === userId) {
              const existingUser = await User.findById(userId);

              if (existingUser) {
                const githubAlreadyLinked = await User.findOne({
                  githubId: String(githubUser.id),
                  _id: { $ne: userId },
                });

                if (githubAlreadyLinked) {
                  console.error(
                    "GitHub account already linked to another user",
                  );
                  return token;
                }

                existingUser.githubId = String(githubUser.id);
                existingUser.githubUsername = githubUser.login;
                if (!existingUser.avatar && githubUser.avatar_url) {
                  existingUser.avatar = githubUser.avatar_url;
                }
                await existingUser.save();

                token.githubId = existingUser.githubId;
                token.githubUsername = existingUser.githubUsername;
                token.avatar = existingUser.avatar;
                return token;
              }
            }

            console.error("Invalid GitHub account linking attempt");
            return token;
          }

          // Regular sign-in: existing GitHub identity wins
          const existingUserWithGithub = await User.findOne({
            githubId: String(githubUser.id),
          });

          if (existingUserWithGithub) {
            // Same ban gate as Discord / credentials.
            assertNotBanned(existingUserWithGithub);
            const role = await normalizeExpiredBan(existingUserWithGithub);

            token.id = existingUserWithGithub._id.toString();
            token.username = existingUserWithGithub.username;
            token.email = existingUserWithGithub.email;
            token.role = role;
            token.avatar = existingUserWithGithub.avatar;
            token.bio = existingUserWithGithub.bio;
            token.githubId = existingUserWithGithub.githubId;
            token.githubUsername = existingUserWithGithub.githubUsername;
            token.sessionVersion = moderationSessionVersion(
              existingUserWithGithub,
            );
            return token;
          }

          // Same email → link GitHub to that account
          const existingUserWithEmail = githubUser.email
            ? await User.findOne({ email: githubUser.email })
            : null;

          if (existingUserWithEmail) {
            // Never link or sign in a banned account.
            assertNotBanned(existingUserWithEmail);
            const role = await normalizeExpiredBan(existingUserWithEmail);

            existingUserWithEmail.githubId = String(githubUser.id);
            existingUserWithEmail.githubUsername = githubUser.login;
            if (!existingUserWithEmail.avatar && githubUser.avatar_url) {
              existingUserWithEmail.avatar = githubUser.avatar_url;
            }
            await existingUserWithEmail.save();

            token.id = existingUserWithEmail._id.toString();
            token.username = existingUserWithEmail.username;
            token.email = existingUserWithEmail.email;
            token.role = role;
            token.avatar = existingUserWithEmail.avatar;
            token.bio = existingUserWithEmail.bio;
            token.githubId = existingUserWithEmail.githubId;
            token.githubUsername = existingUserWithEmail.githubUsername;
            token.sessionVersion = moderationSessionVersion(
              existingUserWithEmail,
            );
            return token;
          }

          // Brand-new user from GitHub
          let username = githubUser.login;
          const existingUsername = await User.findOne({ username });
          if (existingUsername) {
            username = `${githubUser.login}_${String(githubUser.id).slice(-4)}`;
          }

          const newUser = new User({
            username,
            email: githubUser.email || `${githubUser.login}@users.noreply.github.com`,
            githubId: String(githubUser.id),
            githubUsername: githubUser.login,
            avatar: githubUser.avatar_url || null,
            role: "user",
          });

          try {
            await newUser.save();
          } catch (saveError: any) {
            if (saveError.code === 11000) {
              username = `${githubUser.login}_${String(githubUser.id).slice(-6)}`;
              newUser.username = username;
              await newUser.save();
            } else {
              throw saveError;
            }
          }

          token.id = newUser._id.toString();
          token.username = newUser.username;
          token.email = newUser.email;
          token.role = newUser.role;
          token.avatar = newUser.avatar;
          token.bio = newUser.bio;
          token.githubId = newUser.githubId;
          token.githubUsername = newUser.githubUsername;
          token.sessionVersion = moderationSessionVersion(newUser);
        } catch (error) {
          if (error instanceof BannedAccountError) throw error;
          console.error("Error processing GitHub OAuth:", error);
        }
      }
      // If a new user is logged in (Credentials)
      else if (user) {
        token.id = user.id;
        token.username = user.username;
        token.email = user.email || null;
        token.role = user.role;
        token.avatar = user.avatar || null;
        token.bio = user.bio || null;
        token.sessionVersion =
          typeof (user as any).sessionVersion === "number"
            ? (user as any).sessionVersion
            : 0;

        // Store information about whether the user wants to stay logged in
        if (user.stayLoggedIn !== undefined) {
          token.stayLoggedIn = user.stayLoggedIn;
        }
      }

      // Session lifetime: 8 h by default, 30 days with "stay logged in".
      // Enforced server-side on every session read (token exp from NextAuth
      // stays at the 30-day cookie ceiling and is not per-login configurable).
      if ((user || account) && token.id) {
        const stayLoggedIn = token.stayLoggedIn === true;
        token.sessionExpiresAt =
          Date.now() + (stayLoggedIn ? SESSION_LONG_MS : SESSION_SHORT_MS);
      }

      // ---------------------------------------------------------------------
      // Per-request role/ban/version revalidation.
      // Identity and role are refreshed from MongoDB on every session read so
      // demotions, bans, role changes and logout (sessionVersion bump) take
      // effect immediately instead of after a refresh interval. Fail-closed
      // for deleted/banned accounts; a transient DB error keeps the token and
      // retries on the next request (staff gates still re-check the DB).
      // Skipped on sign-in (authorize/OAuth already came from the DB) and on
      // trigger === "update" (that path reads the DB itself).
      // ---------------------------------------------------------------------
      if (token.id && !user && !account && trigger !== "update") {
        const now = Date.now();
        const issuedAt =
          typeof token.iat === "number" ? token.iat * 1000 : now;
        if (typeof token.sessionExpiresAt !== "number") {
          token.sessionExpiresAt =
            issuedAt + (token.stayLoggedIn ? SESSION_LONG_MS : SESSION_SHORT_MS);
        }
        if (now >= token.sessionExpiresAt) {
          return {
            ...token,
            id: "",
            username: "",
            role: "banned",
            exp: 0,
          };
        }

        token.lastRevalidated = now;
        try {
          await dbConnect();
          const freshUser = (await User.findById(token.id)
            .select("username role discordUsername moderation")
            .lean()) as any;

          const dbSessionVersion =
            typeof freshUser?.moderation?.sessionVersion === "number"
              ? freshUser.moderation.sessionVersion
              : 0;
          const tokenSessionVersion =
            typeof token.sessionVersion === "number"
              ? token.sessionVersion
              : 0;

          // Deleted or still banned (permanent or `bannedUntil` in the
          // future) → invalidate the session.
          if (!freshUser || isBanActive(freshUser)) {
            return {
              ...token,
              id: "",
              username: "",
              role: "banned",
              exp: 0,
            };
          }

          // The ban is over but the account was never normalised (the ban
          // expired while this session was still live). Normalise it exactly
          // like a sign-in would: role → "user", reason/date kept,
          // `banNoticePending: true` so the banner shows once.
          const effectiveRole = await normalizeExpiredBan(freshUser);

          // Force-logout / logout / role change: the token predates the
          // current sessionVersion.
          if (dbSessionVersion !== tokenSessionVersion) {
            return {
              ...token,
              id: "",
              username: "",
              role: "banned",
              exp: 0,
            };
          }

          token.username = freshUser.username;
          token.role = effectiveRole;
          if (freshUser.discordUsername !== undefined) {
            token.discordUsername = freshUser.discordUsername;
          }
        } catch (error) {
          // Never sign somebody out because MongoDB blipped. Keep the token
          // and retry on the next request.
          console.error(
            "[auth] Per-request session revalidation failed:",
            error,
          );
        }
      }

      // Handle session updates (when updateSession is called)
      // Security: never trust privileged identity fields from client-driven updates.
      if (trigger === "update" && session) {
        // Always rehydrate identity fields from database to avoid stale session state.
        if (token.id) {
          try {
            await dbConnect();
            const latestUser = await User.findById(token.id).select(
              "username email role avatar bio discordId discordUsername moderation",
            );
            if (latestUser) {
              // Banned (permanent or still running) → invalidate the session.
              if (isBanActive(latestUser as any)) {
                throw new Error("Account has been banned");
              }
              // Ban already over → normalise once (role "user", notice
              // pending) exactly like the sign-in path.
              const effectiveRole = await normalizeExpiredBan(latestUser);
              // Force-logout: the token predates the current sessionVersion.
              const dbSessionVersion =
                typeof (latestUser as any).moderation?.sessionVersion ===
                "number"
                  ? (latestUser as any).moderation.sessionVersion
                  : 0;
              const tokenSessionVersion =
                typeof token.sessionVersion === "number"
                  ? token.sessionVersion
                  : 0;
              if (dbSessionVersion !== tokenSessionVersion) {
                throw new Error("Session has been invalidated");
              }
              if (
                typeof token.sessionExpiresAt === "number" &&
                Date.now() >= token.sessionExpiresAt
              ) {
                throw new Error("Session has expired");
              }
              token.username = latestUser.username;
              token.email = latestUser.email || null;
              token.role = effectiveRole;
              token.avatar = latestUser.avatar || null;
              token.bio = latestUser.bio || null;
              token.discordId = latestUser.discordId;
              token.discordUsername = latestUser.discordUsername;
            }
          } catch (error) {
            console.error(
              "Failed to refresh session fields from database:",
              error,
            );
            // If user is banned or force-logged-out, clear the token to
            // force logout.
            if (
              error instanceof Error &&
              (error.message.includes("banned") ||
                error.message.includes("invalidated") ||
                error.message.includes("expired"))
            ) {
              return {
                ...token,
                id: "",
                username: "",
                role: "banned",
                exp: 0,
              };
            }
          }
        }

        // Update token with safe client-provided profile fields only
        if (session.user) {
          if (session.user.avatar !== undefined) {
            token.avatar = session.user.avatar;
          }
          if (session.user.bio !== undefined) {
            token.bio = session.user.bio;
          }
          if (session.user.name !== undefined) {
            token.name = session.user.name;
          }
        }
      }

      return token;
    },
    async session({ session, token }) {
      // Invalidated / logged-out / banned tokens produce no session at all, so
      // every `if (!session)` route gate treats them as unauthenticated.
      if (!token || !token.id || token.role === "banned") {
        return null as unknown as Session;
      }
      const expiryMs =
        typeof token.sessionExpiresAt === "number"
          ? token.sessionExpiresAt
          : null;
      if (expiryMs !== null && expiryMs <= Date.now()) {
        return null as unknown as Session;
      }
      if (session.user) {
        session.user.id = token.id;
        session.user.username = token.username;
        session.user.email = token.email || undefined;
        session.user.role = token.role;
        session.user.avatar = token.avatar || null;
        session.user.bio = token.bio || null;
        (session.user as any).discordId = token.discordId;
        (session.user as any).discordUsername = token.discordUsername;
        (session.user as any).githubId = token.githubId;
        (session.user as any).githubUsername = token.githubUsername;

        // Align the advertised session lifetime with the enforced token
        // lifetime (8 h default, 30 days with "stay logged in").
        if (expiryMs !== null) {
          session.expires = new Date(expiryMs).toISOString();
          session.maxAge = Math.max(
            0,
            Math.floor((expiryMs - Date.now()) / 1000),
          );
        } else if (token.stayLoggedIn) {
          session.maxAge = 30 * 24 * 60 * 60;
        } else {
          session.maxAge = 8 * 60 * 60;
        }
      }
      return session;
    },
  },
  session: {
    strategy: "jwt",
    // Set max age to 30 days as default
    // Actual duration adjusted in callbacks based on stayLoggedIn
    maxAge: 30 * 24 * 60 * 60, // 30 days in seconds
    updateAge: 24 * 60 * 60, // re-issue sliding session at most once per day
  },
  jwt: {
    // Set max age to 30 days as default
    // Actual duration adjusted in callbacks based on stayLoggedIn
    maxAge: 30 * 24 * 60 * 60, // 30 days in seconds
  },
  cookies: {
    sessionToken: {
      name: useSecureCookies
        ? "__Secure-next-auth.session-token"
        : "next-auth.session-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: useSecureCookies,
        // Use NEXTAUTH_COOKIE_DOMAIN if set, otherwise no domain (works everywhere)
        domain: process.env.NEXTAUTH_COOKIE_DOMAIN || undefined,
      },
    },
    callbackUrl: {
      name: useSecureCookies
        ? "__Secure-next-auth.callback-url"
        : "next-auth.callback-url",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: useSecureCookies,
        domain: process.env.NEXTAUTH_COOKIE_DOMAIN || undefined,
      },
    },
    csrfToken: {
      name: useSecureCookies
        ? "__Host-next-auth.csrf-token"
        : "next-auth.csrf-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: useSecureCookies,
        // No domain for CSRF token - __Host- prefix requires no domain
      },
    },
  },
};

export interface FreshStaffUser {
  id: string;
  username: string;
  role: "admin" | "moderator";
}

export type FreshStaffResult =
  | { ok: true; user: FreshStaffUser; session: Session }
  | { ok: false; status: 401 | 403 | 503; error: string };

/**
 * Single staff gate used by every `/api/moderation/**` and `/api/admin/**`
 * route (and `withModeratorAuth`). Loads the account from MongoDB on every
 * call and checks the *current* role and ban state instead of trusting the
 * role claim baked into the session JWT, so a demotion or ban takes effect
 * immediately for already open sessions. Fails closed on DB errors.
 */
export async function requireStaff(
  allowedRoles: readonly StaffRole[] = ["admin", "moderator"],
): Promise<FreshStaffResult> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  try {
    await dbConnect();
    const freshUser = (await User.findById(session.user.id)
      .select("username role moderation")
      .lean()) as any;

    const decision = evaluateStaffIdentity(freshUser, allowedRoles);
    if (!decision.ok) {
      return {
        ok: false,
        status: decision.status,
        error: decision.status === 401 ? "Unauthorized" : "Forbidden",
      };
    }

    return {
      ok: true,
      user: {
        id: String(freshUser._id),
        username: String(freshUser.username || ""),
        role: decision.role,
      },
      session,
    };
  } catch (error) {
    console.error("[auth] Fresh staff check failed:", error);
    return { ok: false, status: 503, error: "Service unavailable" };
  }
}

export const withModeratorAuth = async (
  handler: (req: Request) => Promise<Response>,
) => {
  return async (req: Request) => {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return new Response(auth.error, { status: auth.status });
    }
    return handler(req);
  };
};
