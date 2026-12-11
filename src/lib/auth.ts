import { AuthOptions, DefaultSession } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import DiscordProvider from "next-auth/providers/discord";
import GitHubProvider from "next-auth/providers/github";
import dbConnect from "./db/mongodb";
import User from "../models/User";
import bcrypt from "bcryptjs";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { getServerSession } from "next-auth/next";
import {
  buildBanMessage,
  isBanActive,
  resolveEffectiveRole,
} from "@/lib/moderation";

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
  }
}

/** Minimum gap between two database revalidations of one session token. */
const JWT_REVALIDATE_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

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

          // Apply rate limiting
          const forwardedForRaw = req?.headers?.["x-forwarded-for"];
          const realIpRaw = req?.headers?.["x-real-ip"];
          const forwardedFor = Array.isArray(forwardedForRaw)
            ? forwardedForRaw[0]
            : forwardedForRaw;
          const realIp = Array.isArray(realIpRaw) ? realIpRaw[0] : realIpRaw;
          const ip =
            forwardedFor?.split(",")[0]?.trim() || realIp || "anonymous";
          const rateLimitKey = `login_${ip}_${credentials?.username || "unknown"}`;
          const rateLimitResult = rateLimitLegacy(rateLimitKey, 5, 60);
          if (rateLimitResult) {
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
  callbacks: {
    async redirect({ url, baseUrl }) {
      // Special treatment for Discord account linking
      if (url.includes("discord-linked=true") || url.includes("/account")) {
        return `${baseUrl}/account?discord-linked=true`;
      }

      // Treatment for Discord OAuth State (account linking)
      if (url.includes("state=link-account-")) {
        return `${baseUrl}/account?discord-linked=true`;
      }

      // Allow API routes
      if (url.startsWith("/api/")) {
        return url;
      }

      // If no callback URL is provided, redirect to home
      if (url.includes("/login") && !url.includes("callbackUrl")) {
        return baseUrl;
      }

      // For relative URLs, add the base URL
      if (url.startsWith("/")) {
        return `${baseUrl}${url}`;
      }

      // For absolute URLs, check if they belong to the same domain
      return url.startsWith(baseUrl) ? url : baseUrl;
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

      // ---------------------------------------------------------------------
      // Periodic role/ban revalidation.
      // Identity fields used to be refreshed only on trigger === "update", so a
      // banned or demoted user kept full access for up to 30 days. Re-read the
      // small identity slice from MongoDB at most once per
      // JWT_REVALIDATE_INTERVAL_MS; every other request is a pure token read.
      // Skipped on sign-in (authorize/OAuth already came from the DB) and on
      // trigger === "update" (that path reads the DB itself).
      // ---------------------------------------------------------------------
      if (token.id && !user && !account && trigger !== "update") {
        const now = Date.now();
        const lastValidated =
          typeof token.lastRevalidated === "number" ? token.lastRevalidated : 0;

        if (!lastValidated) {
          // Token minted before this field existed (pre-deploy session) or the
          // first callback after sign-in: start the clock, defer the first DB
          // read to the next interval.
          token.lastRevalidated = now;
        } else if (now - lastValidated >= JWT_REVALIDATE_INTERVAL_MS) {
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
            // future) → invalidate exactly like the existing banned handling on
            // trigger === "update": no id, role banned.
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
            // `banNoticePending: true` so the banner shows once. The helper is
            // a no-op unless `role` is still "banned", so this can only fire
            // once per expired ban.
            const effectiveRole = await normalizeExpiredBan(freshUser);

            // Force-logout / ban: the token predates the current
            // sessionVersion. Checked after the normalisation above so the
            // account state is correct either way.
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
            // and retry on the next interval.
            console.error(
              "[auth] Periodic session revalidation failed:",
              error,
            );
          }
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
                error.message.includes("invalidated"))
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
      if (token && session.user) {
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

        // Set session expiration time based on stayLoggedIn option
        if (token.stayLoggedIn) {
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
      name:
        process.env.NEXTAUTH_URL?.startsWith("https://")
          ? "__Secure-next-auth.session-token"
          : "next-auth.session-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NEXTAUTH_URL?.startsWith("https://") ?? false,
        // Use NEXTAUTH_COOKIE_DOMAIN if set, otherwise no domain (works everywhere)
        domain: process.env.NEXTAUTH_COOKIE_DOMAIN || undefined,
      },
    },
    callbackUrl: {
      name:
        process.env.NEXTAUTH_URL?.startsWith("https://")
          ? "__Secure-next-auth.callback-url"
          : "next-auth.callback-url",
      options: {
        sameSite: "lax",
        path: "/",
        secure: process.env.NEXTAUTH_URL?.startsWith("https://") ?? false,
        domain: process.env.NEXTAUTH_COOKIE_DOMAIN || undefined,
      },
    },
    csrfToken: {
      name:
        process.env.NEXTAUTH_URL?.startsWith("https://")
          ? "__Host-next-auth.csrf-token"
          : "next-auth.csrf-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NEXTAUTH_URL?.startsWith("https://") ?? false,
        // No domain for CSRF token - __Host- prefix requires no domain
      },
    },
  },
};

export const withModeratorAuth = async (
  handler: (req: Request) => Promise<Response>,
) => {
  return async (req: Request) => {
    const session = await getServerSession(authOptions);

    if (!session) {
      return new Response("Unauthorized", { status: 401 });
    }

    if (!session.user || !["admin", "moderator"].includes(session.user.role)) {
      return new Response("Forbidden", { status: 403 });
    }

    return handler(req);
  };
};
