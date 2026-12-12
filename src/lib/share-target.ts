/**
 * Web Share Target helpers (7.0.0, workstream G).
 *
 * Pure functions only — `/upload/share` parses the OS share payload with
 * these, so the whole decision surface (which URL was shared, which tags a
 * share can honestly claim) is unit-testable without a request.
 *
 * A share target never gets a tag form, but f0ck requires at least
 * `TAG_MIN_COUNT` tags per post. Instead of inventing topical tags, a share
 * is tagged with what the payload actually proves: the words the sharing app
 * handed over (title/text/file name) plus the media kind and container
 * ("shared" + "image"/"video" + "jpg"/"mp4"/...). Any word that fails the
 * shared tag rules is dropped — the server never sees an invalid tag.
 */

import {
  TAG_MAX_COUNT,
  TAG_MIN_COUNT,
  splitTagInput,
  validateNewTag,
} from "@/lib/tags";

/** Anything longer is treated as junk (browsers cap share payloads anyway). */
const SHARE_URL_MAX_LENGTH = 2048;

/** Extension → MIME map for shares where the OS leaves `File.type` empty. */
const EXTENSION_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  ogv: "video/ogg",
  avi: "video/x-msvideo",
};

/** MIME → container tag. Container tags are ordinary format tags. */
const MIME_FORMAT_TAG: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/png": "png",
  "image/apng": "apng",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-mov": "mov",
  "video/x-matroska": "mkv",
  "video/mkv": "mkv",
  "video/ogg": "ogv",
  "video/avi": "avi",
  "video/x-msvideo": "avi",
};

export function asShareText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Accepts only absolute http(s) URLs, normalized by the URL parser. */
export function normalizeShareUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > SHARE_URL_MAX_LENGTH) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return parsed.toString();
}

function firstHttpUrlIn(value: string): string | null {
  // Trim trailing punctuation that commonly follows a shared link.
  const match = value.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  return normalizeShareUrl(match[0].replace(/[),.;!?]+$/, ""));
}

/**
 * The link a share is about: the explicit `url` param first, then the first
 * http(s) URL found in `text`/`title` (Android often only fills `text`).
 */
export function pickSharedUrl(fields: {
  url?: unknown;
  text?: unknown;
  title?: unknown;
}): string | null {
  const direct = normalizeShareUrl(asShareText(fields.url));
  if (direct) return direct;
  for (const candidate of [asShareText(fields.text), asShareText(fields.title)]) {
    const found = firstHttpUrlIn(candidate);
    if (found) return found;
  }
  return null;
}

/** Removes URLs so a link never turns into a bogus tag candidate. */
function stripUrls(value: string): string {
  return value.replace(/https?:\/\/[^\s<>"']+/gi, " ");
}

/** MIME type of a shared file, falling back to its extension. */
export function inferShareMimeType(
  mimeType: unknown,
  fileName: unknown,
): string {
  const declared = asShareText(mimeType).trim().toLowerCase();
  if (declared.includes("/")) return declared;
  const name = asShareText(fileName).trim().toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return EXTENSION_MIME[name.slice(dot + 1)] ?? "";
}

/** "image" / "video" — the media kind a share can prove. */
export function shareKindTag(mimeType: string): string | null {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  return null;
}

/** Container tag ("jpg", "mp4", ...) derived from the MIME type. */
export function shareFormatTag(mimeType: string): string | null {
  const mime = mimeType.trim().toLowerCase();
  const known = MIME_FORMAT_TAG[mime];
  if (known) return known;
  // Only media subtypes are container tags; "application/pdf" is not a share
  // target input at all.
  if (!mime.startsWith("image/") && !mime.startsWith("video/")) return null;
  const subtype = mime.split("/")[1];
  if (!subtype) return null;
  const candidate = validateNewTag(subtype.replace(/^x-/, "").replace(/\+.*$/, ""));
  return candidate.ok ? candidate.tag : null;
}

export interface ShareTagInput {
  title?: unknown;
  text?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
}

/**
 * Tags for a share with no tag input. Ordered: words the sharing app sent,
 * then the facts the route always knows ("shared", kind, container). Always
 * structurally valid, deduped, capped at `TAG_MAX_COUNT`.
 */
export function buildShareTags(input: ShareTagInput): string[] {
  const tags: string[] = [];

  const push = (value: string | null | undefined) => {
    if (!value || tags.length >= TAG_MAX_COUNT) return;
    const candidate = validateNewTag(value);
    if (!candidate.ok) return;
    if (!tags.includes(candidate.tag)) tags.push(candidate.tag);
  };

  const sharedText = [input.title, input.text, input.fileName]
    .map(asShareText)
    .map(stripUrls)
    .filter((value) => value.trim().length > 0)
    .flatMap(splitTagInput);

  for (const word of sharedText) push(word);

  push("shared");
  const mime = inferShareMimeType(input.mimeType, input.fileName);
  if (mime) {
    push(shareKindTag(mime));
    push(shareFormatTag(mime));
  }

  return tags.slice(0, TAG_MAX_COUNT);
}

/** Whether the server-side tag policy (min count) is satisfied. */
export function isShareTagListSufficient(tags: string[]): boolean {
  return tags.length >= TAG_MIN_COUNT;
}
