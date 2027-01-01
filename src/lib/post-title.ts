/**
 * Pure post title/description helpers shared by metadata, JSON-LD, sitemaps,
 * OpenGraph cards and the visible post heading.
 *
 * Rules:
 * - Real titles are kept (only whitespace is normalized).
 * - Filename-like titles are cleaned into readable phrases
 *   ("pizza_cat.mp4" -> "Pizza cat").
 * - Import artifacts (hash names, URLs, timestamps, "Migrated post 1427",
 *   "IMG_1234") never leak into the heading/metadata; they fall back to a
 *   neutral "Video #id" / "Image #id".
 * - Tags and uploader are NOT composed into the title. They already have their
 *   own place in the post sidebar; repeating them above the media was noise for
 *   visitors and keyword stuffing for search engines.
 */

const MEDIA_EXTENSION_RE =
  /\.(?:jpe?g|png|gif|webp|avif|bmp|tiff?|mp4|m4v|mov|webm|mkv|avi|ogv|apng)$/i;

const ARTIFACT_PREFIX_RE =
  /^(?:migrated\s+post|img|dsc|pxl|vid|video|photo|image|screenshot|screen\s*shot|snapchat|whatsapp\s+image|chatgpt\s+image|telegram\s+(?:cloud\s+document|photo|video)|ssstwitter\.com|snapinsta(?:\.app)?|snapins\.ai|rapidsave\.com|ezgif(?:\.com)?)\b/i;

const URL_RE =
  /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|to|ai|app|tv|me|ly|de)\b)/i;

const DIMENSIONS_RE = /\b\d{2,5}x\d{2,5}\b/i;

const MAX_TITLE_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 160;

function isHashLike(value: string): boolean {
  const compact = value.replace(/[\s_-]+/g, "");
  if (!compact) return false;
  // Hex IDs like "ed8afcf89e49230f" / "95AF836".
  if (/^[a-f0-9]{7,}$/i.test(compact) && /\d/.test(compact)) return true;
  // Random alphanumeric IDs like "0ph80dlpaaeh1" / "qvpvjiv6pvng1".
  const digits = (compact.match(/\d/g) ?? []).length;
  return (
    compact.length >= 10 &&
    digits >= 2 &&
    /^[a-z0-9]+$/i.test(compact) &&
    /[a-z]/i.test(compact)
  );
}

function cleanFilenameStem(stem: string): string {
  let value = stem.trim();
  if (!value) return "";

  if (DIMENSIONS_RE.test(value)) return "";

  // "BallernMitSeppMaier" -> "Ballern Mit Sepp Maier"
  if (/[a-zäöüß][A-Z]/.test(value)) {
    value = value.replace(/([a-zäöüß])([A-Z])/g, "$1 $2");
  }

  value = value.replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
  return value;
}

function titleFallback(params: {
  postId: string | number;
  isVideo?: boolean;
}): string {
  return params.isVideo
    ? `Video #${params.postId}`
    : `Image #${params.postId}`;
}

export function cleanPostTitle(params: {
  title?: string;
  tags?: string[];
  authorName?: string;
  postId: string | number;
  isVideo?: boolean;
}): string {
  const rawTitle = (params.title || "").replace(/\s+/g, " ").trim();
  if (!rawTitle) return titleFallback(params);

  if (
    ARTIFACT_PREFIX_RE.test(rawTitle) ||
    URL_RE.test(rawTitle) ||
    isHashLike(rawTitle) ||
    /^\d+$/.test(rawTitle) ||
    /^\S+\s+\d{6,}$/.test(rawTitle)
  ) {
    return titleFallback(params);
  }

  let candidate = rawTitle;
  let derivedFromFilename = false;

  if (MEDIA_EXTENSION_RE.test(candidate)) {
    candidate = cleanFilenameStem(
      candidate.replace(MEDIA_EXTENSION_RE, ""),
    );
    derivedFromFilename = true;
    if (!candidate) return titleFallback(params);
  } else if (candidate.includes("_")) {
    const compact = candidate.replace(/\s+/g, "");
    if (/[a-z0-9]{20,}/i.test(compact)) return titleFallback(params);
    candidate = cleanFilenameStem(candidate);
    derivedFromFilename = true;
    if (!candidate) return titleFallback(params);
  } else if (DIMENSIONS_RE.test(candidate)) {
    return titleFallback(params);
  }

  if (
    ARTIFACT_PREFIX_RE.test(candidate) ||
    URL_RE.test(candidate) ||
    isHashLike(candidate) ||
    /^\d+$/.test(candidate)
  ) {
    return titleFallback(params);
  }

  if (candidate.length > MAX_TITLE_LENGTH) {
    candidate = `${candidate.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
  }

  if (derivedFromFilename) {
    candidate = candidate.charAt(0).toLocaleUpperCase() + candidate.slice(1);
  }
  return candidate;
}

function clampMetaDescription(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_DESCRIPTION_LENGTH) return collapsed;
  return `${collapsed
    .slice(0, MAX_DESCRIPTION_LENGTH - 1)
    .trimEnd()}…`;
}

/**
 * Compelling, tag-based meta description for a post when the uploader did not
 * write a real description. Kept under the classic ~160 character snippet
 * limit and never repeats the generated title.
 */
export function buildPostDescription(params: {
  description?: string;
  tags?: string[];
  isVideo?: boolean;
}): string {
  const rawDescription = (params.description || "").replace(/\s+/g, " ").trim();
  if (rawDescription) return clampMetaDescription(rawDescription);

  const kind = params.isVideo ? "video" : "image";
  const tags = Array.from(
    new Set(
      (params.tags ?? [])
        .map((tag) => String(tag ?? "").replace(/^#+/, "").trim())
        .filter((tag) => tag.length > 0),
    ),
  );

  const withTags = (list: string[]) =>
    list.length > 0
      ? `See this ${kind} tagged ${list.join(", ")} on f0ck.org - free anonymous imageboard.`
      : `View this ${kind} on f0ck.org - free anonymous imageboard for images, GIFs and videos.`;

  while (tags.length > 0 && withTags(tags).length > MAX_DESCRIPTION_LENGTH) {
    tags.pop();
  }

  return clampMetaDescription(withTags(tags));
}
