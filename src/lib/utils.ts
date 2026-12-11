import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Utility helper for conditional className composition.
 * Combines clsx and tailwind-merge to resolve Tailwind class conflicts.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Defence-in-depth URL guard for user-supplied links and media sources.
 *
 * Accepts absolute http(s) URLs and same-origin absolute paths. Everything
 * else is rejected: protocol-relative URLs (`//evil`), `javascript:`,
 * `data:`, `vbscript:` and any other scheme. The returned value is
 * additionally percent-encoded for HTML attribute characters, so it can be
 * used as an href/src without any chance of breaking out of the attribute.
 */
const URL_ATTRIBUTE_ESCAPES: Record<string, string> = {
  "<": "%3C",
  ">": "%3E",
  '"': "%22",
  "'": "%27",
};

function escapeUrlAttribute(value: string): string {
  return value.replace(/[<>"']/g, (ch) => URL_ATTRIBUTE_ESCAPES[ch]);
}

export function safeUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("//")) return null;
  // Same-origin path ("/uploads/x.jpg"). Never a scheme-relative URL.
  if (trimmed.startsWith("/")) return escapeUrlAttribute(trimmed);
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? escapeUrlAttribute(parsed.href)
      : null;
  } catch {
    return null;
  }
}

/** True when a URL belongs to giphy.com or one of its subdomains. */
export function isGiphyUrl(value: string | null | undefined): boolean {
  const safe = safeUrl(value);
  if (!safe) return false;
  try {
    const host = new URL(safe, "https://f0ck.org").hostname.toLowerCase();
    return host === "giphy.com" || host.endsWith(".giphy.com");
  } catch {
    return false;
  }
}

export function getRandomLogo(logos: string[]): string {
  if (logos.length === 0) return "/logos/1.png";
  const randomIndex = Math.floor(Math.random() * logos.length);
  return logos[randomIndex];
}

/**
 * Adds a cache-busting parameter to an image URL
 * @param url The image URL to add cache busting to
 * @param forceRefresh Whether to force a new timestamp even if the URL already has cache busting
 * @returns URL with cache busting parameter
 */
export function getImageUrlWithCacheBuster(
  url: string | null | undefined,
  forceRefresh: boolean = false,
): string {
  if (!url) return "/images/defaultavatar.png";
  if (url.includes("defaultavatar.png")) return url;
  if (!forceRefresh) return url;

  let cleanUrl = url.replace(/[?&](v|t)=[^&]+/g, "");
  cleanUrl = cleanUrl.replace(/[?&]$/, "");
  cleanUrl = cleanUrl.replace(/\?&/g, "?");
  cleanUrl = cleanUrl.replace(/&&/g, "&");

  const hasQuery = cleanUrl.includes("?");
  return `${cleanUrl}${hasQuery ? "&" : "?"}v=${Date.now()}`;
}

type LogContext = Record<string, any>;

export enum LogLevel {
  DEBUG,
  INFO,
  WARN,
  ERROR,
}

export function safeLog(
  level: LogLevel,
  message: string,
  context?: LogContext,
) {
  try {
    // Sanitize potentially sensitive data in context
    const safeCopy = context ? JSON.parse(JSON.stringify(context)) : undefined;

    if (safeCopy) {
      const sensitiveKeys = ["password", "token", "secret", "key", "csrf"];

      function sanitizeObject(obj: Record<string, any>) {
        for (const key in obj) {
          if (typeof obj[key] === "object" && obj[key] !== null) {
            sanitizeObject(obj[key]);
          } else if (sensitiveKeys.some((k) => key.toLowerCase().includes(k))) {
            obj[key] = "***REDACTED***";
          }
        }
      }

      sanitizeObject(safeCopy);
    }

    const entry = {
      level: LogLevel[level],
      timestamp: new Date().toISOString(),
      message,
      ...(safeCopy && { context: safeCopy }),
    };

    switch (level) {
      case LogLevel.DEBUG:
        console.debug(JSON.stringify(entry));
        break;
      case LogLevel.INFO:
        console.log(JSON.stringify(entry));
        break;
      case LogLevel.WARN:
        console.warn(JSON.stringify(entry));
        break;
      case LogLevel.ERROR:
        console.error(JSON.stringify(entry));
        break;
    }
  } catch (err) {
    // Fallback if structured logging fails.
    console.error(`Logging error: ${err}. Original message: ${message}`);
  }
}
