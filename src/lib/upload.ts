import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import sharp from "sharp";

import { detectIsAnimated, extensionForContentType } from "@/lib/media-utils";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import { Types } from "mongoose";
import crypto from "crypto";
import User from "@/models/User";
import fs from "fs/promises";
import { createWriteStream } from "node:fs";
import { ApplicationError, ErrorType } from "@/lib/error-handling";
import { spawn } from "child_process";
import path from "path";
import { fileTypeFromStream } from "file-type";
import { Readable } from "stream";
import {
  getVideoMetadata,
  transcodeVideo,
  findFfmpegPath,
} from "@/lib/video-utils";
import {
  FREE_VIDEO_MAX_HEIGHT,
  FREE_VIDEO_CRF,
  PREMIUM_VIDEO_CRF,
  viewerKeepsOriginalVideo,
} from "@/lib/premium-limits";
import {
  isEffectivePremium,
  type PremiumAccessUser,
} from "@/lib/premium-entitlement";
import {
  HARD_MAX_UPLOAD_BYTES,
  formatMegabytes,
  maxUploadBytesForTier,
  uploadLimitMessage,
} from "@/lib/upload-limits";
import {
  TAG_MAX_COUNT,
  TAG_MIN_COUNT,
  normalizeTagList,
  splitTagInput,
  tagRejectMessage,
  validateTagStructure,
} from "@/lib/tags";
import {
  mergeAutoTagLabels,
  requestAutoTagsFromBuffer,
} from "@/lib/auto-tag";
import { lookup } from "dns/promises";
import { isIP } from "node:net";
import http from "node:http";
import https from "node:https";
import { computeDHash, hashBands } from "@/lib/image-hash";
import {
  checkUploadHash,
  type DuplicatePostMatch,
} from "@/lib/upload-duplicates";
import {
  computeSpamScore,
  type UploadSpamScore,
  type UploadSpamSignals,
} from "@/lib/upload-spam";
import { isDisposableEmail } from "@/lib/disposable-email";
import { countRecentReportsForUser } from "@/lib/upload-reports";

// ---------------------------------------------------------------------------
// SSRF protection
// ---------------------------------------------------------------------------
//
// Addresses are compared numerically (CIDR), never by string prefix: string
// matching missed 100.64.0.0/10 (CGNAT — this host is reachable over
// Tailscale on 100.x) and any IPv6 form Node does not print the way the
// regex expected. Unparsable input is treated as blocked (fail closed).

/** Blocked ranges, CIDR notation. Documentation only — see the tables below. */
export const BLOCKED_IP_PATTERNS = [
  "0.0.0.0/8", // "this network"
  "10.0.0.0/8", // private class A
  "100.64.0.0/10", // CGNAT (Tailscale!)
  "127.0.0.0/8", // loopback
  "169.254.0.0/16", // link-local (cloud metadata)
  "172.16.0.0/12", // private class B
  "192.168.0.0/16", // private class C
  "192.0.0.0/24", // IETF protocol assignments
  "198.18.0.0/15", // benchmarking
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // reserved
  "::/128", // IPv6 unspecified
  "::1/128", // IPv6 loopback
  "fc00::/7", // IPv6 unique-local
  "fe80::/10", // IPv6 link-local
  "fec0::/10", // IPv6 site-local (deprecated)
  "64:ff9b::/96", // NAT64
  "64:ff9b:1::/48", // NAT64 local
  "2001:db8::/32", // documentation
  "2002::/16", // 6to4
  "ff00::/8", // IPv6 multicast
  "::ffff:0:0/96", // IPv4-mapped IPv6 (checked via the embedded IPv4)
] as const;

interface Cidr4 {
  network: number[];
  bits: number;
}

interface Cidr6 {
  network: number[];
  bits: number;
}

const BLOCKED_IPV4_CIDRS: Cidr4[] = [
  { network: [0, 0, 0, 0], bits: 8 },
  { network: [10, 0, 0, 0], bits: 8 },
  { network: [100, 64, 0, 0], bits: 10 },
  { network: [127, 0, 0, 0], bits: 8 },
  { network: [169, 254, 0, 0], bits: 16 },
  { network: [172, 16, 0, 0], bits: 12 },
  { network: [192, 168, 0, 0], bits: 16 },
  { network: [192, 0, 0, 0], bits: 24 },
  { network: [198, 18, 0, 0], bits: 15 },
  { network: [224, 0, 0, 0], bits: 4 },
  { network: [240, 0, 0, 0], bits: 4 },
];

/** Dotted-quad parser. Returns null for anything that is not strict IPv4. */
function parseIPv4Bytes(value: string): number[] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const byte = Number(part);
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) return null;
    bytes.push(byte);
  }
  return bytes;
}

/**
 * IPv6 parser (8 groups → 16 bytes). Handles `::` compression, a trailing
 * dotted-quad (`::ffff:1.2.3.4`) and zone ids (`fe80::1%eth0`).
 */
function parseIPv6Bytes(value: string): number[] | null {
  const withoutZone = value.split("%")[0];
  if (!withoutZone.includes(":")) return null;

  const halves = withoutZone.split("::");
  if (halves.length > 2) return null;

  const parseGroup = (group: string): number[] | null => {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(group)) {
      const v4 = parseIPv4Bytes(group);
      if (!v4) return null;
      return [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    }
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    return [Number.parseInt(group, 16)];
  };

  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];

  const headGroups: number[] = [];
  for (const group of head) {
    const parsed = parseGroup(group);
    if (!parsed) return null;
    headGroups.push(...parsed);
  }

  const tailGroups: number[] = [];
  for (const group of tail) {
    const parsed = parseGroup(group);
    if (!parsed) return null;
    tailGroups.push(...parsed);
  }

  const explicit = headGroups.length + tailGroups.length;

  if (halves.length === 1) {
    if (explicit !== 8) return null;
  } else if (explicit > 7) {
    // `::` must stand for at least one zero group
    return null;
  }

  const missing = halves.length === 2 ? 8 - explicit : 0;
  const groups = [...headGroups, ...new Array<number>(missing).fill(0), ...tailGroups];
  if (groups.length !== 8) return null;

  const bytes: number[] = [];
  for (const group of groups) {
    bytes.push((group >> 8) & 0xff, group & 0xff);
  }
  return bytes;
}

function matchesPrefix(bytes: number[], network: number[], bits: number): boolean {
  const fullBytes = Math.floor(bits / 8);
  const remainingBits = bits % 8;
  for (let i = 0; i < fullBytes; i++) {
    if (bytes[i] !== network[i]) return false;
  }
  if (remainingBits === 0) return true;
  const mask = (0xff << (8 - remainingBits)) & 0xff;
  return (bytes[fullBytes] & mask) === (network[fullBytes] & mask);
}

const BLOCKED_IPV6_CIDRS: Cidr6[] = [
  { network: parseIPv6Bytes("::")!, bits: 128 },
  { network: parseIPv6Bytes("::1")!, bits: 128 },
  { network: parseIPv6Bytes("fc00::")!, bits: 7 },
  { network: parseIPv6Bytes("fe80::")!, bits: 10 },
  { network: parseIPv6Bytes("fec0::")!, bits: 10 },
  { network: parseIPv6Bytes("64:ff9b::")!, bits: 96 },
  { network: parseIPv6Bytes("64:ff9b:1::")!, bits: 48 },
  { network: parseIPv6Bytes("2001:db8::")!, bits: 32 },
  { network: parseIPv6Bytes("2002::")!, bits: 16 },
  { network: parseIPv6Bytes("ff00::")!, bits: 8 },
];

/**
 * True when an IP literal points at a loopback/private/link-local/CGNAT/
 * otherwise non-public destination. IPv4-mapped IPv6 (`::ffff:a.b.c.d`,
 * which Node prints for dual-stack sockets) is decompressed first so the
 * embedded IPv4 range is what gets checked. Unparsable input → blocked.
 */
export function isBlockedIpAddress(address: string): boolean {
  if (typeof address !== "string") return true;
  const raw = address.trim().replace(/^\[/, "").replace(/\]$/, "").split("%")[0];
  if (!raw) return true;

  const v4 = parseIPv4Bytes(raw);
  if (v4) {
    return BLOCKED_IPV4_CIDRS.some((cidr) =>
      matchesPrefix(v4, cidr.network, cidr.bits),
    );
  }

  const v6 = parseIPv6Bytes(raw);
  if (!v6) return true; // fail closed

  const leadingZero = v6.slice(0, 10).every((byte) => byte === 0);
  const mapped =
    leadingZero && v6[10] === 0xff && v6[11] === 0xff; // ::ffff:a.b.c.d
  const compatible = leadingZero && v6[10] === 0 && v6[11] === 0; // ::a.b.c.d

  if (mapped || compatible) {
    const embedded = v6.slice(12);
    if (
      BLOCKED_IPV4_CIDRS.some((cidr) =>
        matchesPrefix(embedded, cidr.network, cidr.bits),
      )
    ) {
      return true;
    }
  }

  return BLOCKED_IPV6_CIDRS.some((cidr) =>
    matchesPrefix(v6, cidr.network, cidr.bits),
  );
}

/**
 * Überprüft, ob ein Hostname oder eine IP eine interne oder private Adresse ist.
 * Löst Hostnames auf und prüft JEDE gelieferte Adresse — ein Host, der
 * gleichzeitig eine öffentliche und eine interne Adresse liefert, gilt als
 * intern (fail closed).
 */
export async function isInternalOrPrivateIP(
  hostname: string,
): Promise<boolean> {
  let host = String(hostname ?? "").trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (!host) return true;

  if (host === "localhost" || host.endsWith(".localhost")) return true;
  // Numeric/local names that never need DNS but resolve internally on some hosts.
  if (host === "localhost.localdomain" || host === "ip6-localhost") return true;

  // IP literal (no DNS involved)
  if (isIP(host)) return isBlockedIpAddress(host);

  try {
    const addresses = await lookup(host, { all: true });
    if (!addresses.length) return true;
    return addresses.some((entry) => isBlockedIpAddress(entry.address));
  } catch (error) {
    console.error(`DNS lookup failed for ${hostname}:`, error);
    // If we can't resolve it, it might be an invalid or internal-only name
    return true;
  }
}

// ---------------------------------------------------------------------------
// Hardened outbound fetch (used for image URL imports)
// ---------------------------------------------------------------------------

/**
 * Streaming byte cap for a URL import. This is only the DoS bound (the hard
 * per-upload ceiling); the tier-aware limit for the actual content type is
 * enforced right after the download via `maxUploadBytesForTier`, so a GIF is
 * never rejected by a cap that disagrees with the upload path.
 */
/** Idle socket timeout for a URL import. */
export const URL_DOWNLOAD_TIMEOUT_MS = 15_000;
/** Redirect hops we are willing to follow (total requests = hops + 1). */
export const MAX_URL_REDIRECTS = 3;

/**
 * Error thrown by the URL import path. Carries an HTTP status so routes can
 * answer with 413/403 instead of a generic 500.
 */
export class UrlFetchError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "UrlFetchError";
    this.statusCode = statusCode;
  }
}

interface ResolvedTarget {
  address: string;
  family: 4 | 6;
}

/**
 * Resolves a hostname and returns the exact address we are going to connect
 * to. This address is then pinned through the socket `lookup` hook, so a
 * second DNS answer (rebinding) cannot redirect the connection elsewhere.
 */
async function resolvePinnedAddress(hostname: string): Promise<ResolvedTarget> {
  const bare = hostname.replace(/^\[/, "").replace(/\]$/, "");

  const literalVersion = isIP(bare);
  if (literalVersion === 4 || literalVersion === 6) {
    if (isBlockedIpAddress(bare)) {
      throw new UrlFetchError("Internal URLs are not allowed", 403);
    }
    return { address: bare, family: literalVersion };
  }

  let list: Array<{ address: string; family: number }>;
  try {
    list = (await lookup(bare, { all: true })) as Array<{
      address: string;
      family: number;
    }>;
  } catch {
    throw new UrlFetchError("Could not resolve the requested host", 400);
  }

  if (!list.length) {
    throw new UrlFetchError("Could not resolve the requested host", 400);
  }
  if (list.some((entry) => isBlockedIpAddress(entry.address))) {
    throw new UrlFetchError("Internal URLs are not allowed", 403);
  }

  const chosen =
    list.find((entry) => entry.family === 4) ??
    list[0];
  return { address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}

interface SafeHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  finalUrl: string;
  /** Bytes written to the body file (0 when the response had no body). */
  size: number;
}

/**
 * One HTTP GET, pinned to `target.address`, capped and time-limited.
 *
 * A 2xx body is streamed straight to `bodyPath` on disk instead of being
 * collected in memory: a 26-50 MB GIF never sits in the heap as a chunk
 * array plus a concatenated copy. The byte cap is enforced while streaming
 * (Content-Length can lie or be absent).
 */
function requestOnce(
  url: URL,
  target: ResolvedTarget,
  maxBytes: number,
  timeoutMs: number,
  bodyPath: string,
): Promise<SafeHttpResponse> {
  return new Promise<SafeHttpResponse>((resolve, reject) => {
    let settled = false;
    let fileStream: ReturnType<typeof createWriteStream> | null = null;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      // Close the fd before the caller unlinks the partial file.
      if (fileStream) fileStream.destroy();
      fn();
    };

    const client = url.protocol === "https:" ? https : http;
    // `autoSelectFamily` is a real net/http option (Node 20+) but is missing
    // from the older @types/node overload, hence the cast.
    const requestOptions = {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: {
        accept: "image/*,video/*;q=0.9,*/*;q=0.1",
        "accept-encoding": "identity",
        "user-agent": "f0ck-upload-fetcher/1.0",
      },
      // Pin the connection to the address we validated above. Node 20+
      // enables `autoSelectFamily`, which calls the custom lookup with
      // `all: true` and expects an array - returning a single address there
      // made every URL import fail with "Download failed" (502).
      autoSelectFamily: false,
      lookup: (_hostname: string, options: unknown, callback: (...args: unknown[]) => void) => {
        const wantsAll = Boolean(
          options && typeof options === "object" && "all" in options &&
            (options as { all?: boolean }).all,
        );
        if (wantsAll) {
          callback(null, [{ address: target.address, family: target.family }]);
          return;
        }
        callback(null, target.address, target.family);
      },
    } as unknown as https.RequestOptions;

    const request = client.request(
      requestOptions,
      (response) => {
        const status = response.statusCode ?? 0;
        const headers = response.headers;
        const finalUrl = url.toString();

        if (status < 200 || status >= 300) {
          // Redirects and error statuses are handled by the caller; drain and
          // return without reading a body.
          response.resume();
          finish(() => resolve({ status, headers, finalUrl, size: 0 }));
          return;
        }

        const tooLarge = (declared?: number) =>
          new UrlFetchError(
            declared
              ? `File too large: server reports ${formatMegabytes(declared)}, the limit is ${formatMegabytes(maxBytes)}`
              : `File too large: the limit is ${formatMegabytes(maxBytes)}`,
            413,
          );

        const declaredLength = Number.parseInt(
          String(headers["content-length"] ?? ""),
          10,
        );
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
          response.resume();
          finish(() => reject(tooLarge(declaredLength)));
          return;
        }

        const stream = createWriteStream(bodyPath, { flags: "w" });
        fileStream = stream;
        let total = 0;

        stream.on("error", (error) => {
          finish(() =>
            reject(
              new UrlFetchError(
                `Could not store the download: ${error.message}`,
                500,
              ),
            ),
          );
          request.destroy();
        });

        response.on("data", (chunk: Buffer) => {
          total += chunk.length;
          // Hard byte cap: Content-Length can lie or be absent (chunked).
          if (total > maxBytes) {
            finish(() => reject(tooLarge()));
            response.destroy();
            request.destroy();
            return;
          }
          if (!stream.write(chunk)) {
            response.pause();
            stream.once("drain", () => response.resume());
          }
        });

        response.on("aborted", () => {
          finish(() => reject(new UrlFetchError("Download aborted", 502)));
        });
        response.on("error", (error) => {
          finish(() =>
            reject(
              error instanceof UrlFetchError
                ? error
                : new UrlFetchError("Download failed", 502),
            ),
          );
        });
        response.on("end", () => {
          stream.end(() => {
            if (settled) return;
            settled = true;
            clearTimeout(deadline);
            resolve({ status, headers, finalUrl, size: total });
          });
        });
      },
    );

    // Idle timeout + absolute deadline (a slow-drip server must not hang us).
    request.setTimeout(timeoutMs, () => {
      request.destroy(new UrlFetchError("Download timed out", 504));
    });
    const deadline = setTimeout(() => {
      request.destroy(new UrlFetchError("Download timed out", 504));
    }, timeoutMs * 2);
    if (typeof deadline.unref === "function") deadline.unref();

    request.on("error", (error) => {
      finish(() =>
        reject(
          error instanceof UrlFetchError
            ? error
            : new UrlFetchError("Download failed", 502),
        ),
      );
    });
    request.end();
  });
}

/**
 * Fetches a URL, following at most `MAX_URL_REDIRECTS` redirects. Every hop
 * is re-parsed, re-resolved and re-validated (and the connection is pinned to
 * that validated address), so a redirect to 127.0.0.1 or 100.x is refused.
 */
async function fetchUrlSafely(
  initialUrl: string,
  maxBytes: number,
  bodyPath: string,
): Promise<SafeHttpResponse> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_URL_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new UrlFetchError("Invalid URL format", 400);
    }

    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new UrlFetchError("Only http and https URLs are allowed", 400);
    }
    if (parsed.username || parsed.password) {
      throw new UrlFetchError("URLs with embedded credentials are not allowed", 400);
    }

    const target = await resolvePinnedAddress(parsed.hostname);
    const response = await requestOnce(
      parsed,
      target,
      maxBytes,
      URL_DOWNLOAD_TIMEOUT_MS,
      bodyPath,
    );

    const isRedirect = response.status >= 300 && response.status < 400;
    if (!isRedirect) {
      if (response.status < 200 || response.status >= 300) {
        throw new UrlFetchError(
          `Failed to download image: HTTP ${response.status}`,
          502,
        );
      }
      return response;
    }

    const location = response.headers.location;
    if (!location) {
      throw new UrlFetchError("Redirect response without location header", 502);
    }
    if (hop === MAX_URL_REDIRECTS) {
      throw new UrlFetchError("Too many redirects", 400);
    }
    try {
      currentUrl = new URL(location, parsed).toString();
    } catch {
      throw new UrlFetchError("Invalid redirect location", 502);
    }
  }

  throw new UrlFetchError("Too many redirects", 400);
}

/** Extension derived from a (detected) content type — never from user input. */
const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/x-png": ".png",
  "image/apng": ".apng",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
  "image/tiff": ".tiff",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/svg+xml": ".svg",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/x-mov": ".mov",
  "video/avi": ".avi",
  "video/x-msvideo": ".avi",
  "video/mkv": ".mkv",
  "video/x-matroska": ".mkv",
  "video/ogg": ".ogv",
};

export function extensionForUploadContentType(contentType: string): string {
  const base = String(contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return CONTENT_TYPE_EXTENSIONS[base] ?? ".bin";
}

/**
 * Containment check for every file we write. `path.relative` (not a string
 * prefix test) is the only reliable way: `/tmp/a-evil` starts with `/tmp/a`.
 * Throws an ApplicationError instead of returning a boolean so a missed
 * check cannot silently fall through to a write.
 */
export function assertPathWithinBase(
  baseDir: string,
  targetPath: string,
): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedBase, resolvedTarget);

  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    console.error("Refusing path outside base directory:", {
      baseDir: resolvedBase,
      targetPath: resolvedTarget,
    });
    throw new ApplicationError(
      "Invalid file path (outside upload directory)",
      ErrorType.ValidationError,
      400,
    );
  }

  return resolvedTarget;
}

const TEMP_FILE_PREFIX = "temp_";

/**
 * Owner segment used in temp filenames. Both the producer
 * (`downloadImageFromUrl`) and the consumer (`/api/upload`) must derive the
 * same value, otherwise legitimate temp files would look foreign.
 */
export function normalizeTempOwnerSegment(
  ownerId: string | null | undefined,
): string {
  if (!ownerId) return "anon";
  return ownerId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "anon";
}

/**
 * Owner id encoded in a temp filename (`temp_<owner>_<random><ext>`).
 * Anonymous temp files use the literal segment `anon`, which never matches a
 * real user id — so they cannot be consumed by anyone.
 */
export function getTempFileOwnerId(filePathOrName: string): string | null {
  const base = path.basename(String(filePathOrName ?? ""));
  if (!base.startsWith(TEMP_FILE_PREFIX)) return null;
  const rest = base.slice(TEMP_FILE_PREFIX.length);
  const separator = rest.indexOf("_");
  if (separator <= 0) return null;
  return rest.slice(0, separator);
}

// Local definition of ContentRating
export type ContentRating = "safe" | "sketchy" | "unsafe";
export const DEFAULT_CONTENT_RATING: ContentRating = "safe";
export const CONTENT_RATINGS: ContentRating[] = ["safe", "sketchy", "unsafe"];

// Extend UPLOAD_DIRS with baseDir
const UPLOAD_DIRS = {
  base: join(process.cwd(), "public", "uploads"),
  temp: join(process.cwd(), "public", "uploads", "temp"),
  original: join(process.cwd(), "public", "uploads", "original"),
  thumbnails: join(process.cwd(), "public", "uploads", "thumbnails"),
} as const;

// Add constants for content types
const VALID_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/x-png",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/heif",
  "image/heic",
  "image/bmp",
  "image/tiff",
  "image/svg+xml",
  "image/apng",
];
const VALID_VIDEO_TYPES = [
  "video/webm",
  "video/mp4",
  "video/quicktime", // .mov files
  "video/avi",
  "video/x-msvideo",
  "video/mkv",
  "video/x-matroska",
  "video/ogg",
  "video/x-mov", // Alternative MOV MIME type
];
const VALID_CONTENT_TYPES = [...VALID_IMAGE_TYPES, ...VALID_VIDEO_TYPES];

// Premium GIF limits — single source of truth lives in
// `src/lib/premium-limits.ts` (unit-tested, shared with routes + client).

// Helper to sanitize titles/filenames
function sanitizeTitle(title: string): string {
  // Remove file extension if present
  let sanitized = title.replace(/\.[^/.]+$/, "");

  // Replace underscores and hyphens with spaces for better readability
  sanitized = sanitized.replace(/[_-]/g, " ");

  // Remove any potentially dangerous characters or non-printable characters
  // but keep common international characters
  sanitized = sanitized.replace(/[^\p{L}\p{N}\s!?.()-]/gu, "");

  // Collapse multiple spaces
  sanitized = sanitized.replace(/\s+/g, " ").trim();

  // Limit length
  if (sanitized.length > 100) {
    sanitized = sanitized.substring(0, 97) + "...";
  }

  return sanitized || "Untitled Post";
}

// Generate a unique image ID (cryptographically secure randomness)
function generateImageId(): string {
  const prefix = crypto.randomInt(1000, 10000);
  const randomHex = crypto.randomBytes(8).toString("hex");
  return `${prefix}_${randomHex}`;
}

// New unified function:
export async function initializeUploadDirectories() {
  try {
    console.log("Initializing upload directories...");

    // Create all necessary upload directories
    for (const dir of Object.values(UPLOAD_DIRS)) {
      try {
        console.log(`Creating directory: ${dir}`);
        await mkdir(dir, { recursive: true });

        // Check write permissions with a test file
        const testFile = join(dir, ".test-permissions");
        await writeFile(testFile, "test");
        await fs.unlink(testFile);
        console.log(`✅ Directory ${dir} is writable`);
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        throw new Error(
          `Failed to initialize directory ${dir}: ${errorMessage}`,
        );
      }
    }

    // Sweep temp files left behind by aborted URL imports / abandoned
    // sessions (older than 24h, so an in-flight upload can never be hit).
    await cleanupTempFiles();

    console.log("✅ Upload directories initialized successfully");
  } catch (error) {
    console.error("❌ Error initializing upload directories:", error);
    throw error;
  }
}

interface ProcessedUpload {
  id: number;
  filename: string;
  originalPath: string;
  thumbnailUrl: string;
  contentType: string;
  size: number;
  dimensions: {
    width: number;
    height: number;
  };
  tags: string[];
  tagErrors: { tag: string; reason: string }[];
  contentRating: ContentRating;
  uploadDate: Date;
  userId?: string;
  isVideo?: boolean;
  /** 64-bit dHash of the stored media (null when it could not be computed). */
  imageHash?: string | null;
  /**
   * Near-duplicate warning. The upload is NEVER blocked or overwritten for a
   * near-duplicate — the client shows it as a warning instead.
   */
  duplicateOf?: DuplicatePostMatch | null;
  /** 0..100 advisory spam score (see src/lib/upload-spam.ts). */
  spamScore?: number;
  spamReasons?: string[];
}

/**
 * Cleanup function for transcode progress tracking
 */
const transcodeProgresses = new Map<string, number>();

export function getTranscodeProgress(fileId: string): number {
  return transcodeProgresses.get(fileId) || 0;
}

export function clearTranscodeProgress(fileId: string): void {
  transcodeProgresses.delete(fileId);
}

// Function to create video thumbnails with ffmpeg
export async function generateVideoThumbnail(
  videoPath: string,
  outputPath: string,
): Promise<boolean> {
  const ffmpegPath = await findFfmpegPath();

  /**
   * One ffmpeg run. `-ss` sits BEFORE `-i` (input seeking): it is fast and it
   * also works when the requested time is beyond a very short clip, where the
   * old `-ss`-after-`-i` variant produced an empty file and still exited 0.
   */
  const attempt = (seek: string): Promise<boolean> =>
    new Promise((resolve, reject) => {
      const ffmpeg = spawn(ffmpegPath, [
        "-ss",
        seek,
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-vf",
        "scale=400:400:force_original_aspect_ratio=decrease,pad=400:400:(ow-iw)/2:(oh-ih)/2",
        "-y",
        outputPath,
      ]);

      let errorOutput = "";
      ffmpeg.stderr.on("data", (data) => {
        errorOutput += data.toString();
      });
      ffmpeg.on("error", (err) => {
        reject(new Error(`Failed to spawn ffmpeg: ${err.message}`));
      });
      ffmpeg.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`ffmpeg exited with code ${code}: ${errorOutput}`));
          return;
        }
        // A zero-byte file is not a thumbnail (happens when the seek landed
        // past the end of a short video).
        fs.stat(outputPath)
          .then((stats) => resolve(stats.size > 0))
          .catch(() => resolve(false));
      });
    });

  const seeks = ["00:00:01.000", "00:00:00.500", "00:00:00.000"];
  for (const seek of seeks) {
    try {
      const ok = await attempt(seek);
      if (ok) {
        console.log(`Video thumbnail generated successfully at ${outputPath}`);
        return true;
      }
    } catch (error) {
      // Try the next seek position; only the last failure is reported.
      if (seek === seeks[seeks.length - 1]) throw error;
    }
  }
  throw new Error("ffmpeg could not extract a video frame");
}

/**
 * Premium tier of an uploader, driving per-feature enforcement:
 *  - `isPremium`: premium-like role (premium/admin/moderator) or active
 *    subscription — gates the 50MB GIF limit.
 *  - `keepOriginalVideoQuality`: effective flag (opt-OUT for premium-like
 *    roles: ON unless explicitly set to `false`) — gates the
 *    original-resolution video path.
 */
export interface UploaderTier {
  isPremium: boolean;
  keepOriginalVideoQuality: boolean;
}

export async function getUploaderTier(
  userId: string | null,
): Promise<UploaderTier> {
  if (!userId) return { isPremium: false, keepOriginalVideoQuality: false };
  try {
    const user = await User.findById(userId)
      .select("role isPremium premium")
      .lean();
    if (!user) return { isPremium: false, keepOriginalVideoQuality: false };
    // Billing-aware: a lapsed `endDate` revokes the perks even when the role
    // or a stale `premium.isActive` still says premium (see
    // `isEffectivePremium`). Staff keeps access through the same predicate.
    const isPremium = isEffectivePremium(user as PremiumAccessUser);
    return {
      isPremium,
      keepOriginalVideoQuality: viewerKeepsOriginalVideo(
        isPremium,
        user.premium?.keepOriginalVideoQuality,
      ),
    };
  } catch (error) {
    console.warn("⚠️ Error checking premium status:", error instanceof Error ? error.message : "Unknown error");
    return { isPremium: false, keepOriginalVideoQuality: false };
  }
}

/**
 * Check if user has premium status
 */
async function isPremiumUser(userId: string | null): Promise<boolean> {
  return (await getUploaderTier(userId)).isPremium;
}

/**
 * Extract tags from various input types (Blob, string, string[]).
 * Normalization matches every other layer (trim → lowercase → whitespace
 * to "_"). Legacy helper without an error channel — returns the valid
 * subset; new code should use `normalizeTagList` from "@/lib/tags" and
 * surface `rejected` explicitly.
 */
export function extractTags(tagInput: Blob | string | string[] | undefined | null): string[] {
  if (!tagInput) return [];

  // Handle Blob
  if (tagInput instanceof Blob) {
    // This is a client-side only function, Blob handling should be done before calling
    console.warn("Blob passed to extractTags - should be converted to string first");
    return [];
  }

  // Handle string
  if (typeof tagInput === 'string') {
    return normalizeTagList(splitTagInput(tagInput)).tags;
  }

  // Handle array
  if (Array.isArray(tagInput)) {
    return normalizeTagList(tagInput).tags;
  }

  return [];
}


// New validation function
function validateUploadParams(
  file: Buffer,
  originalFilename: string,
  contentType: string,
  contentRating: ContentRating,
  tags: string[],
  userId: string | null,
  isPremium: boolean = false,
  autoTag: boolean = false,
) {
  if (!file || file.length === 0) {
    throw new ApplicationError(
      "Empty file buffer",
      ErrorType.ValidationError,
      400,
    );
  }

  if (!originalFilename || originalFilename.trim() === "") {
    throw new ApplicationError(
      "Invalid filename",
      ErrorType.ValidationError,
      400,
    );
  }

  if (!VALID_CONTENT_TYPES.includes(contentType)) {
    throw new ApplicationError(
      `Invalid content type. Supported types: ${VALID_CONTENT_TYPES.join(", ")}`,
      ErrorType.ValidationError,
      400,
    );
  }

  if (!CONTENT_RATINGS.includes(contentRating)) {
    throw new ApplicationError(
      `Invalid content rating. Must be one of: ${CONTENT_RATINGS.join(", ")}`,
      ErrorType.ValidationError,
      400,
    );
  }

  if (tags.length > TAG_MAX_COUNT) {
    throw new ApplicationError(
      `Too many tags (max ${TAG_MAX_COUNT})`,
      ErrorType.ValidationError,
      400,
    );
  }

  // Min tags apply to every upload (anonymous and authenticated alike -
  // all entry layers enforce the same minimum). Premium auto-tagging is the
  // one exception: it generates the tags itself before the post is created.
  if (!autoTag && tags.length < TAG_MIN_COUNT) {
    throw new ApplicationError(
      `At least ${TAG_MIN_COUNT} tags are required (got ${tags.length})`,
      ErrorType.ValidationError,
      400,
    );
  }

  // Tier-aware size check from the single source of truth
  // (GIF: 10MB free / 50MB premium, everything else: 100MB hard ceiling).
  const maxSize = maxUploadBytesForTier(isPremium, contentType, originalFilename);
  if (file.length > maxSize) {
    throw new ApplicationError(
      uploadLimitMessage(originalFilename, file.length, isPremium, contentType),
      ErrorType.ValidationError,
      413,
    );
  }
}

// New helper function for cleanup
async function cleanupTempFiles(olderThan = 24 * 60 * 60 * 1000) {
  // 24h
  try {
    const tempDir = UPLOAD_DIRS.temp;
    const files = await fs.readdir(tempDir);
    const now = Date.now();

    for (const file of files) {
      const filePath = join(tempDir, file);
      const stats = await fs.stat(filePath);

      if (now - stats.mtimeMs > olderThan) {
        await fs.unlink(filePath).catch(console.error);
      }
    }
  } catch (error) {
    console.error("Error cleaning up temp files:", error);
  }
}

/**
 * Deletes a file, tolerating the Windows race where the fd is still closing
 * right after the write stream was destroyed.
 */
async function removeFileQuietly(filePath: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.unlink(filePath);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

// Function to download an image from URL and create a temp file
export async function downloadImageFromUrl(
  url: string,
  ownerId?: string,
  options?: { isPremium?: boolean },
): Promise<{
  filename: string;
  contentType: string;
  tempFilePath: string;
  previewUrl: string;
  dimensions: { width: number; height: number };
  size: number;
}> {
  const isPremium = options?.isPremium === true;
  let partPath: string | null = null;
  try {
    // Early protocol/SSRF validation (fast, clear error before any request).
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new UrlFetchError("Invalid URL format", 400);
    }
    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      throw new UrlFetchError("Only http and https URLs are allowed", 400);
    }
    if (await isInternalOrPrivateIP(parsedUrl.hostname)) {
      throw new UrlFetchError("Internal URLs are not allowed", 403);
    }

    const ownerSegment = normalizeTempOwnerSegment(ownerId);
    const tempId = crypto.randomBytes(16).toString("hex");
    await mkdir(UPLOAD_DIRS.temp, { recursive: true });
    // `.part` name is never `temp_*`, so it can never be consumed by the
    // upload route even if a path leaked; it is deleted on every failure.
    partPath = assertPathWithinBase(
      UPLOAD_DIRS.temp,
      join(UPLOAD_DIRS.temp, `dl_${ownerSegment}_${tempId}.part`),
    );

    // Every hop is re-validated and the socket is pinned to the validated
    // address (see fetchUrlSafely) — no DNS-rebinding window. The body is
    // streamed to disk; the hard ceiling is only the DoS bound.
    const response = await fetchUrlSafely(
      url,
      HARD_MAX_UPLOAD_BYTES,
      partPath,
    );

    if (response.size <= 0) {
      throw new UrlFetchError("Downloaded file is empty", 400);
    }

    const contentType =
      String(response.headers["content-type"] ?? "image/jpeg")
        .split(";")[0]
        .trim()
        .toLowerCase() || "image/jpeg";

    // Display name only — it never becomes part of a filesystem path.
    let filename = path.basename(
      new URL(response.finalUrl).pathname.replace(/\/+$/, ""),
    );
    filename = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
    if (!filename || /^\.*$/.test(filename)) {
      filename = "downloaded";
    }
    if (!/\.[a-zA-Z0-9]{1,8}$/.test(filename)) {
      filename += extensionForUploadContentType(contentType);
    }

    // Tier-aware limit for the REAL content (GIF 10/50 MB, else 100 MB).
    // Same helper as the multipart and chunked upload paths.
    const maxBytes = maxUploadBytesForTier(isPremium, contentType, filename);
    if (response.size > maxBytes) {
      throw new UrlFetchError(
        uploadLimitMessage(filename, response.size, isPremium, contentType),
        413,
      );
    }

    // Validate/decode before persisting anything (sharp reads the file, so
    // the bytes are not duplicated in memory).
    const metadata = await sharp(partPath, { animated: true })
      .metadata()
      .catch(() => {
        throw new UrlFetchError("Downloaded file is not a supported image", 400);
      });

    // Temp name is fully server-generated: owner segment + random id +
    // extension derived from the detected content type. No client/URL
    // filename ever reaches the filesystem.
    const tempFilename = `temp_${ownerSegment}_${tempId}${extensionForUploadContentType(
      contentType,
    )}`;
    const tempFilePath = assertPathWithinBase(
      UPLOAD_DIRS.temp,
      join(UPLOAD_DIRS.temp, tempFilename),
    );

    await fs.rename(partPath, tempFilePath);
    partPath = null; // renamed: nothing partial left behind

    // Create a web path (URL) for the temporary file
    const publicTempUrl = `/uploads/temp/${tempFilename}`;

    console.log("Saving temporary file to:", tempFilePath);
    console.log("Public URL will be:", publicTempUrl);

    return {
      filename,
      contentType,
      tempFilePath,
      previewUrl: publicTempUrl,
      dimensions: {
        width: metadata.width || 0,
        height: metadata.height || 0,
      },
      size: response.size,
    };
  } catch (error) {
    console.error("Error downloading image:", error);
    throw error;
  } finally {
    // Aborted / rejected downloads never leave a partial file behind.
    if (partPath) await removeFileQuietly(partPath);
  }
}

// Normalize tags from user input. Single shared pipeline (trim → lowercase
// → whitespace to "_"); structural validation happens here via
// normalizeTagList so every layer accepts exactly the same tags.
function normalizeInputTags(tags: string[]): string[] {
  const { tags: normalized, rejected } = normalizeTagList(tags);
  if (rejected.length > 0) {
    const details = rejected
      .map((r) => tagRejectMessage(r.input, r.reason))
      .join(" ");
    throw new ApplicationError(
      `Invalid tags rejected: ${details}`,
      ErrorType.ValidationError,
      400,
    );
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Upload intake heuristics (7.0.0, workstream G)
// ---------------------------------------------------------------------------

/** Files under this size are frequently tracking pixels or junk. */
const TINY_UPLOAD_BYTES = 24 * 1024;
/** Accounts younger than this are a (weak) spam signal. */
const NEW_ACCOUNT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * dHash of what is actually stored: the optimised image bytes, or the first
 * video frame (the same frame the thumbnail uses, so a re-upload of the same
 * video hashes identically).
 *
 * Hashing is best-effort by design: an undecodable file must still upload
 * (the format was already validated) — it just does not participate in
 * duplicate detection. The temporary frame files are always removed.
 */
async function computeProcessedImageHash(
  processedFile: Buffer,
  isVideo: boolean,
  finalContentType: string,
): Promise<string | null> {
  try {
    if (!isVideo) {
      return await computeDHash(processedFile);
    }

    const extension = extensionForUploadContentType(finalContentType);
    const tempSourcePath = assertPathWithinBase(
      UPLOAD_DIRS.temp,
      join(UPLOAD_DIRS.temp, `hashsrc_${crypto.randomBytes(16).toString("hex")}${extension}`),
    );
    const tempFramePath = assertPathWithinBase(
      UPLOAD_DIRS.temp,
      join(UPLOAD_DIRS.temp, `hashframe_${crypto.randomBytes(16).toString("hex")}.jpg`),
    );

    try {
      await mkdir(UPLOAD_DIRS.temp, { recursive: true });
      // ffmpeg cannot seek in a pipe for every container, so the frame is
      // extracted from a server-named temp file (same pattern as transcoding).
      await writeFile(tempSourcePath, processedFile);
      await generateVideoThumbnail(tempSourcePath, tempFramePath);
      const frame = await fs.readFile(tempFramePath);
      return await computeDHash(frame);
    } finally {
      await fs.unlink(tempSourcePath).catch(() => {});
      await fs.unlink(tempFramePath).catch(() => {});
    }
  } catch (error) {
    console.warn(
      "⚠️ Could not compute image hash (upload continues without it):",
      error instanceof Error ? error.message : "Unknown error",
    );
    return null;
  }
}

/** Number of http(s) links in the given text fragments. */
function countLinksIn(...fragments: (string | string[] | null | undefined)[]): number {
  const text = fragments
    .flatMap((fragment) =>
      Array.isArray(fragment) ? fragment : fragment ? [fragment] : [],
    )
    .join(" ");
  const matches = text.match(/https?:\/\//gi);
  return matches ? matches.length : 0;
}

/**
 * Advisory spam score for a freshly accepted upload. Never throws and never
 * deletes anything: a broken lookup or a missing user simply contributes no
 * signals.
 */
async function evaluateUploadSpam(input: {
  userId: string | null;
  title: string;
  tags: string[];
  sourceUrl?: string;
  duplicate: boolean;
  storedBytes: number;
}): Promise<UploadSpamScore> {
  const signals: UploadSpamSignals = {
    duplicate: input.duplicate,
    blocklisted: false, // blocklisted uploads are refused before this point
    linkCount: countLinksIn(input.title, input.tags, input.sourceUrl),
    tinyFile: input.storedBytes > 0 && input.storedBytes < TINY_UPLOAD_BYTES,
    noTags: input.tags.length === 0,
    recentReports: 0,
  };

  if (input.userId) {
    try {
      const user = await User.findById(input.userId)
        .select("email createdAt")
        .lean();
      if (user) {
        signals.disposableEmail = isDisposableEmail(
          (user as { email?: unknown }).email,
        );
        const createdAt = (user as { createdAt?: Date | string })
          .createdAt;
        if (createdAt) {
          const created = new Date(createdAt).getTime();
          signals.newAccount =
            Number.isFinite(created) &&
            Date.now() - created < NEW_ACCOUNT_WINDOW_MS;
        }
      }
    } catch (error) {
      console.warn(
        "⚠️ Could not load uploader for spam signals (non-critical):",
        error instanceof Error ? error.message : "Unknown error",
      );
    }

    // Reports received on this uploader's own posts/comments in the last 30
    // days, bounded and best-effort (see upload-reports.ts).
    try {
      signals.recentReports = await countRecentReportsForUser(input.userId);
    } catch (error) {
      console.warn(
        "⚠️ Could not count recent reports (spam signal skipped):",
        error instanceof Error ? error.message : "Unknown error",
      );
    }
  }

  return computeSpamScore(signals);
}

// Main upload processing function
/**
 * Small preview for the auto-tag sidecar. Images are downscaled to 512px;
 * videos get one frame via the existing ffmpeg thumbnail helper. The temp
 * files are always removed.
 */
async function buildAutoTagPreview(
  file: Buffer,
  isVideo: boolean,
  contentType: string,
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  try {
    if (!isVideo) {
      const buffer = await sharp(file, { animated: false })
        .resize(512, 512, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();
      return { buffer, mimeType: "image/jpeg" };
    }

    const token = `${Date.now()}_${crypto.randomBytes(8).toString("hex")}`;
    const ext = contentType.includes("webm")
      ? "webm"
      : contentType.includes("quicktime")
        ? "mov"
        : "mp4";
    const input = join(UPLOAD_DIRS.temp, `autotag_${token}.${ext}`);
    const output = join(UPLOAD_DIRS.temp, `autotag_${token}.jpg`);
    await writeFile(input, file);
    try {
      await generateVideoThumbnail(input, output);
      return { buffer: await fs.readFile(output), mimeType: "image/jpeg" };
    } finally {
      await fs.unlink(input).catch(() => {});
      await fs.unlink(output).catch(() => {});
    }
  } catch (error) {
    console.warn(
      "Auto-tag preview failed (upload continues):",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

export async function processUpload(
  file: Buffer,
  filename: string,
  contentType: string,
  userId: string | null,
  contentRating: ContentRating = DEFAULT_CONTENT_RATING,
  tags: string[] = [],
  uploadId?: string, // Added to track transcode progress
  sourceUrl?: string, // Original URL for URL imports (spam link signal)
  autoTag: boolean = false, // Premium: generate tags from the media
): Promise<ProcessedUpload> {
  try {
    // Check premium tier (GIF limits + video quality path)
    const tier = await getUploaderTier(userId);
    const isPremium = tier.isPremium;

    if (autoTag && !isPremium) {
      throw new ApplicationError(
        "Auto-tagging is a Premium feature.",
        ErrorType.ValidationError,
        403,
      );
    }

    // Ensure contentRating is correct
    const validContentRating: ContentRating = [
      "safe",
      "sketchy",
      "unsafe",
    ].includes(contentRating)
      ? (contentRating as ContentRating)
      : DEFAULT_CONTENT_RATING;

    const normalizedTags = normalizeInputTags(tags);

    // Validate parameters
    validateUploadParams(
      file,
      filename,
      contentType,
      contentRating,
      normalizedTags,
      userId,
      isPremium,
      autoTag,
    );

    // Check the actual file type using fileTypeFromStream (file-type v22 API)
    const actualType = await fileTypeFromStream(
      Readable.toWeb(Readable.from(file)),
    );
    if (!actualType) {
      throw new ApplicationError(
        `Could not determine file type`,
        ErrorType.ValidationError,
        400,
      );
    }

    // Prüfe ob der erkannte Typ mit dem angegebenen Typ übereinstimmt
    if (actualType.mime !== contentType) {
      console.warn(
        `Mismatched content type: declared=${contentType}, actual=${actualType.mime}`,
      );
      contentType = actualType.mime; // Verwende den tatsächlichen Typ statt dem deklarierten
    }

    // Prüfe ob der Dateityp unterstützt wird
    if (!VALID_CONTENT_TYPES.includes(contentType)) {
      throw new ApplicationError(
        `Unsupported file type: ${contentType}`,
        ErrorType.ValidationError,
        400,
      );
    }

    // Determine file type
    const isVideo = VALID_VIDEO_TYPES.includes(contentType);
    console.log(
      `Processing ${isVideo ? "video" : "image"}: ${filename} (${contentType})`,
    );

    // Generate a unique file ID early for video processing
    const fileId = generateImageId();

    // For videos, we transcode them first
    let processedFile = file;
    let finalContentType = contentType;
    let transcodingFailed = false;

    if (isVideo) {
      // The temp input name is fully server-generated. The client filename
      // must never reach the filesystem: `input_${fileId}_${filename}` with a
      // filename of "../../../x" wrote outside the temp directory.
      const inputExtension = extensionForUploadContentType(contentType);
      const tempInputName = `input_${crypto.randomBytes(16).toString("hex")}${inputExtension}`;
      const tempOutputName = `output_${crypto.randomBytes(16).toString("hex")}.mp4`;
      const tempInputPath = assertPathWithinBase(
        UPLOAD_DIRS.temp,
        join(UPLOAD_DIRS.temp, tempInputName),
      );
      const tempOutputPath = assertPathWithinBase(
        UPLOAD_DIRS.temp,
        join(UPLOAD_DIRS.temp, tempOutputName),
      );

      // Quality tiers: premium uploads with "keep original quality" are
      // transcoded for mp4 compatibility WITHOUT any downscale (original
      // resolution preserved, high-quality CRF). Everything else
      // (free tier + opted-out premium) is transcoded down to 720p.
      const keepOriginal = tier.keepOriginalVideoQuality;
      const qualityLabel = keepOriginal
        ? "premium keep-original"
        : "free tier - 720p";
      const qualityOpts = keepOriginal
        ? { crf: PREMIUM_VIDEO_CRF }
        : { maxHeight: FREE_VIDEO_MAX_HEIGHT, crf: FREE_VIDEO_CRF };
      if (keepOriginal) {
        console.log("Premium user: keeping original video quality");
      }
      try {
        await writeFile(tempInputPath, file);
        console.log(`Starting transcoding for ${filename} (${qualityLabel})`);

        await transcodeVideo(tempInputPath, tempOutputPath, (progress) => {
          if (uploadId) transcodeProgresses.set(uploadId, progress);
        }, qualityOpts);

        // Read the transcoded file back
        processedFile = await fs.readFile(tempOutputPath);
        finalContentType = "video/mp4";
      } catch (transcodeError) {
        console.warn("⚠️ Transcoding failed, using original file:", transcodeError instanceof Error ? transcodeError.message : "Unknown error");
        transcodingFailed = true;
        // Use original file if transcoding fails
        processedFile = file;
        finalContentType = contentType;
      } finally {
        if (uploadId) transcodeProgresses.delete(uploadId);
        // Always remove the temp sources, even on unexpected throws.
        await fs.unlink(tempInputPath).catch(() => {});
        await fs.unlink(tempOutputPath).catch(() => {});
      }
    }

    // Process metadata
    let metadata: any = {};
    let width = 0;
    let height = 0;

    if (!isVideo) {
      // Image processing with Sharp. Animated inputs (GIF/APNG) must be
      // loaded with { animated: true } — sharp's default flattens them to
      // the first frame, which is what killed animated-GIF uploads.
      const image = sharp(processedFile, { animated: true });
      metadata = await image.metadata();

      // Strip EXIF/metadata for security (H-003)
      // Re-process through sharp to remove all metadata
      const cleanImage = sharp(processedFile, { animated: true });

      // Convert to WebP for optimization if it's a common image format
      const needsConversion = ["jpeg", "jpg", "png"].includes(
        metadata.format || "",
      );

      if (needsConversion) {
        console.log(`Optimizing image: converting ${metadata.format} to webp`);
        processedFile = await cleanImage.webp({ quality: 85 }).toBuffer();
        finalContentType = "image/webp";

        // Refresh metadata for the new format
        const newMetadata = await sharp(processedFile).metadata();
        width = newMetadata.width || 0;
        height = newMetadata.height || 0;
        metadata.format = "webp";
      } else {
        // For non-convertible formats (gif, webp, etc.), still re-encode to strip metadata
        // Use the format's own encoder to ensure clean output
        const format = metadata.format || "webp";
        if (format === "webp") {
          processedFile = await cleanImage.webp({ quality: 85 }).toBuffer();
        } else if (format === "png") {
          processedFile = await cleanImage.png({ quality: 85 }).toBuffer();
        } else if (format === "gif") {
          // Re-encoding an animated GIF decodes and re-encodes every frame -
          // the slow, memory-hungry step that aborted large GIF uploads. The
          // animation is the payload: keep animated GIFs byte-for-byte and
          // only run the metadata-stripping encoder for static GIFs.
          const pages = metadata.pages ?? 1;
          if (pages > 1) {
            console.log(
              `Keeping animated GIF as-is (${pages} frames, metadata strip skipped)`,
            );
          } else {
            processedFile = await cleanImage.gif().toBuffer();
          }
        } else {
          processedFile = await cleanImage.toBuffer();
        }
        width = metadata.width || 0;
        height = metadata.height || 0;
      }

      // Animated detection: a single-frame GIF/APNG is still an animated
      // format and must keep its extension + animated render path.
      const isAnimated = detectIsAnimated(metadata.format, metadata.pages);
      if (isAnimated) {
        // Persist the flag on the post's meta so the frontend renders it
        // as <img> instead of a static thumbnail.
        (metadata as Record<string, unknown>).isAnimated = true;
      }
      // (video metadata extraction removed from image branch — see isVideo branch)
      void 0;
    } else {
      // Video metadata extraction
      try {
        const videoMetadata = await getVideoMetadata(processedFile);
        width = videoMetadata.width || width;
        height = videoMetadata.height || height;
        const maxDurationSeconds = 300; // 5 minutes
        if (videoMetadata.durationSeconds > maxDurationSeconds) {
          throw new ApplicationError(
            `Video duration exceeds the maximum limit of ${maxDurationSeconds} seconds`,
            ErrorType.ValidationError,
            400,
          );
        }
        metadata = {
          ...metadata,
          duration: videoMetadata.durationSeconds,
          codec: videoMetadata.codec,
          bitrate: videoMetadata.bitrate,
        };
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        console.warn("⚠️ Could not extract video metadata (using defaults):", error instanceof Error ? error.message : "Unknown error");
        width = width || 1920;
        height = height || 1080;
        metadata = { ...metadata, duration: 0, codec: "unknown", bitrate: 0 };
      }
    }

    // ---------------------------------------------------------------------
    // Perceptual hash + blocklist/near-duplicate gate.
    //
    // Runs before any post, file or user link is created, so a blocklisted
    // upload is refused without leaving a trace. A near-duplicate is NOT
    // refused: it is attached to the result as `duplicateOf` and shown to the
    // uploader as a warning (the server never silently overwrites).
    // ---------------------------------------------------------------------
    const imageHash = await computeProcessedImageHash(
      processedFile,
      isVideo,
      finalContentType,
    );

    let duplicateMatch: DuplicatePostMatch | null = null;
    if (imageHash) {
      try {
        const hashCheck = await checkUploadHash(imageHash);
        if (hashCheck.blocked) {
          console.warn(
            `⛔ Upload refused: hash ${imageHash} matches a blocked entry (${hashCheck.blocked.reason})`,
          );
          throw new ApplicationError(
            "This file matches content that moderators blocked and cannot be published. Please upload a different file.",
            ErrorType.AuthorizationError,
            403,
          );
        }
        duplicateMatch = hashCheck.duplicate;
        if (duplicateMatch) {
          console.log(
            `ℹ️ Near-duplicate of post ${duplicateMatch.postId} (distance ${duplicateMatch.distance})`,
          );
        }
      } catch (error) {
        // A refused upload must stay refused; a broken lookup (DB/index) must
        // not block a legitimate one.
        if (error instanceof ApplicationError) throw error;
        console.warn(
          "⚠️ Duplicate/blocklist check failed (upload continues):",
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    }

    // Auto-tag (Premium): generate labels from the processed media BEFORE the
    // post exists, so the normal tag pipeline persists and counts them. A
    // failed service with too few manual tags aborts here - no half-created
    // post, no orphan files.
    let effectiveTags = normalizedTags;
    if (autoTag) {
      const preview = await buildAutoTagPreview(
        processedFile,
        isVideo,
        finalContentType,
      );
      const suggestions = preview
        ? await requestAutoTagsFromBuffer(preview.buffer, preview.mimeType)
        : null;
      if (suggestions && suggestions.length > 0) {
        effectiveTags = mergeAutoTagLabels(
          normalizedTags,
          suggestions,
          TAG_MAX_COUNT,
        );
      } else if (normalizedTags.length < TAG_MIN_COUNT) {
        throw new ApplicationError(
          "Auto-tagging could not generate tags. Please add at least 3 tags manually or try again.",
          ErrorType.ValidationError,
          502,
        );
      }
    }

    // Process tags. normalizedTags is already structurally validated
    // (normalizeInputTags throws on any invalid entry).
    //
    // Resilience rule: a single tag must NEVER abort the whole upload.
    // Each tag is persisted independently; failures are collected and
    // reported per tag (visible error, never silent), while the upload
    // continues with the remaining tags.
    const processedTags: string[] = [];
    const tagErrors: { tag: string; reason: string }[] = [];
    if (effectiveTags && effectiveTags.length > 0) {
      console.log("🏷️ Processing tags for upload:", normalizedTags);

      // Ensure unique tags
      const uniqueTags = [...new Set(effectiveTags)];

      for (const tagName of uniqueTags) {
        // Defensive re-validation: must never trigger (callers validate),
        // but if it does, record it visibly instead of silently dropping it.
        const check = validateTagStructure(tagName);
        if (!check.ok) {
          tagErrors.push({
            tag: tagName,
            reason: tagRejectMessage(check.input, check.reason),
          });
          continue;
        }

        // Auto-detect tag type from Danbooru-style prefixes (e.g.
        // "char:foo" -> character, "artist:bar" -> artist). Tags without a
        // prefix have no type (null).
        const detectTagType = (name: string): string | null => {
          const lower = name.toLowerCase();
          if (lower.startsWith("char:") || lower.startsWith("character:")) return "character";
          if (lower.startsWith("artist:")) return "artist";
          if (lower.startsWith("copyright:") || lower.startsWith("series:")) return "copyright";
          if (lower.startsWith("meta:") || lower.startsWith("general:")) return "meta";
          return null;
        };

        try {
          console.log("🔄 Processing tag:", tagName);

          // Atomic find-or-create (no find-then-create race window).
          let tag = await Tag.findOneAndUpdate(
            { name: tagName },
            {
              $setOnInsert: {
                name: tagName,
                id: tagName.toLowerCase().replace(/[^a-z0-9_-]/g, "_"),
                type: detectTagType(tagName),
              },
            },
            { upsert: true, new: true, setDefaultsOnInsert: true },
          ).lean();

          if (!tag) {
            // Extremely defensive: case-insensitive recovery (e.g. a
            // legacy "Kiffen" row colliding on the lowercase id index).
            tag = await Tag.findOne({
              name: { $regex: `^${tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
            }).lean();
          }

          if (!tag) {
            throw new Error("tag document missing after upsert");
          }

          processedTags.push(tag.name);

          // Best-effort stats + user linkage: must never fail the upload.
          try {
            await Tag.findByIdAndUpdate(tag._id, {
              $inc: { postsCount: 1, newPostsToday: 1, newPostsThisWeek: 1 },
            });
          } catch (statsError) {
            console.warn("⚠️ Tag stats update failed (non-critical):", tagName, statsError);
          }

          // Add tag to user's tags array if user exists and tag not already there
          if (userId) {
            try {
              await User.findByIdAndUpdate(userId, {
                $addToSet: { tags: tag._id },
              });
            } catch (userTagError) {
              console.warn("⚠️ User tag link failed (non-critical):", tagName, userTagError);
            }
          }
        } catch (error) {
          console.error("❌ Error processing tag:", tagName, error);
          const reason =
            error instanceof Error ? error.message : "Unknown error";
          tagErrors.push({ tag: tagName, reason });
        }
      }

      if (tagErrors.length > 0) {
        console.warn(
          `⚠️ ${tagErrors.length} tag(s) could not be stored (upload continues):`,
          tagErrors,
        );
      }
    }

    // Create post - use create instead of findOneAndUpdate
    let post: any;
    let retryCount = 0;
    const maxRetries = 2;

    const baseTitle = sanitizeTitle(filename);

    // Advisory spam score: computed before the post exists so it is stored in
    // the same write. Never blocks, never deletes — see upload-spam.ts.
    const spam = await evaluateUploadSpam({
      userId,
      title: baseTitle,
      tags: processedTags,
      sourceUrl,
      duplicate: Boolean(duplicateMatch),
      storedBytes: processedFile.length,
    });

    while (retryCount <= maxRetries) {
      try {
        const uniqueTitle =
          retryCount > 0 ? `${baseTitle} (${retryCount + 1})` : baseTitle;

        post = await Post.create({
          title: uniqueTitle,
          author: userId ? new Types.ObjectId(userId) : null,
          contentRating: validContentRating,
          tags: processedTags,
          meta: {
            width: width,
            height: height,
            size: processedFile.length,
            format: isVideo
              ? finalContentType === "video/webm"
                ? "webm"
                : finalContentType === "video/mp4"
                  ? "mp4"
                  : "mov"
              : metadata.format || "unknown",
            isVideo: isVideo,
            isAnimated: !isVideo && detectIsAnimated(metadata.format, metadata.pages),
            duration: isVideo
              ? Math.max(
                  0,
                  Math.round(
                    Number(
                      (metadata as { duration?: unknown }).duration,
                    ) || 0,
                  ),
                )
              : 0,
            imageHash: imageHash,
            imageHashBands: imageHash ? hashBands(imageHash) : [],
            spamScore: spam.score,
            spamReasons: spam.reasons,
          },
        });
        break;
      } catch (createError: any) {
        if (createError.code === 11000 && retryCount < maxRetries) {
          console.log(
            `Duplicate key error on attempt ${retryCount + 1}, retrying with unique title...`,
          );
          retryCount++;
        } else {
          throw createError;
        }
      }
    }

    console.log(
      `Post created/updated with isVideo=${isVideo}, meta:`,
      post.meta,
    );

    // If a user exists, add the post to their uploads
    if (userId) {
      await User.findByIdAndUpdate(userId, {
        $push: { uploads: post._id },
      });
    }

    // Revalidate sitemap after creating post
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/sitemap_uploads.xml");

    // Determine file extension based on content type
    let fileExtension = ".jpg"; // Default for images

    if (isVideo) {
      if (finalContentType === "video/webm") fileExtension = ".webm";
      else if (finalContentType === "video/mp4") fileExtension = ".mp4";
      else if (finalContentType === "video/quicktime") fileExtension = ".mov";
    } else {
      fileExtension = extensionForContentType(finalContentType, metadata.format);
    }

    const finalFilename = `${fileId}${fileExtension}`;
    const thumbnailFilename = `thumb_${fileId}.jpg`; // Thumbnails are always JPG

    // Set paths (server-generated names, containment asserted anyway)
    const originalPath = assertPathWithinBase(
      UPLOAD_DIRS.original,
      join(UPLOAD_DIRS.original, finalFilename),
    );
    const thumbnailPath = assertPathWithinBase(
      UPLOAD_DIRS.thumbnails,
      join(UPLOAD_DIRS.thumbnails, thumbnailFilename),
    );

    // Save the original file
    await writeFile(originalPath, processedFile, { mode: 0o644 });
    console.log(`Original file saved to: ${originalPath}`);

    // Create thumbnail
    if (isVideo) {
      try {
        // For videos: use ffmpeg to create a thumbnail
        console.log(`Generating thumbnail for video: ${thumbnailPath}`);
        await generateVideoThumbnail(originalPath, thumbnailPath);
      } catch (thumbError) {
        console.error("Error generating video thumbnail:", thumbError);
        // Try a fallback with a default video thumbnail
        const fallbackThumbPath = join(
          process.cwd(),
          "public",
          "images",
          "video-placeholder.jpg",
        );
        try {
          const fallbackThumb = await fs.readFile(fallbackThumbPath);
          await fs.writeFile(thumbnailPath, fallbackThumb);
          console.log(`Used fallback thumbnail for ${thumbnailPath}`);
        } catch (fallbackError) {
          console.error("Fallback thumbnail also failed:", fallbackError);
        }
      }
    } else {
      // For images: use sharp as before
      try {
        console.log(`Generating thumbnail for image: ${thumbnailPath}`);
        const image = sharp(processedFile);
        await image
          .resize(400, 400, {
            fit: "cover",
            position: "centre",
          })
          .toFile(thumbnailPath);
        console.log(`Thumbnail successfully saved to ${thumbnailPath}`);
      } catch (thumbError) {
        console.error("Error generating thumbnail:", thumbError);
        // Use alternative method as before
        try {
          const image = sharp(processedFile);
          const thumbBuffer = await image
            .resize(400, 400, {
              fit: "cover",
              position: "centre",
            })
            .toBuffer();
          await fs.writeFile(thumbnailPath, thumbBuffer);
          console.log(
            `Thumbnail saved using alternative method to ${thumbnailPath}`,
          );
        } catch (altError) {
          console.error(
            "Alternative thumbnail creation also failed:",
            altError,
          );
        }
      }
    }

    // Update the post with the file paths
    post.imageUrl = `/uploads/original/${finalFilename}`;
    post.thumbnailUrl = `/uploads/thumbnails/${thumbnailFilename}`;
    await post.save();
    console.log(
      `Saved file paths to database: ${post.imageUrl}, ${post.thumbnailUrl}`,
    );

    // Semantic search index (no-op when CLIP/Qdrant are not configured).
    void import("@/lib/embeddings")
      .then(({ upsertPostVector }) => upsertPostVector(post))
      .catch(() => undefined);

    return {
      id: post.id,
      filename: finalFilename,
      originalPath: post.imageUrl,
      thumbnailUrl: post.thumbnailUrl,
      contentType: finalContentType,
      size: processedFile.length,
      dimensions: {
        width: width,
        height: height,
      },
      tags: post.tags as string[],
      tagErrors,
      contentRating: validContentRating,
      uploadDate: new Date(),
      userId: userId ?? undefined,
      isVideo: isVideo,
      imageHash: imageHash,
      duplicateOf: duplicateMatch,
      spamScore: spam.score,
      spamReasons: spam.reasons,
    };
  } catch (error) {
    // Client errors (validation: GIF size, tags, duration, ...) keep their
    // original status code so routes can return a proper 400 with the
    // tier-aware message instead of a misleading 500.
    if (error instanceof ApplicationError && error.statusCode < 500) {
      throw error;
    }
    throw new ApplicationError(
      `Failed to process upload: ${error instanceof Error ? error.message : "Unknown error"}`,
      ErrorType.ProcessUploadError,
      500,
      error,
    );
  }
}
