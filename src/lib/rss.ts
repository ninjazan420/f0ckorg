/**
 * Minimal, dependency-free RSS 2.0 builder.
 *
 * No imports on purpose: route handlers and unit tests both use this module,
 * so it must not pull in Next.js, Mongoose or any other runtime.
 *
 * Output rules:
 * - Every value that lands in the XML goes through `escapeXml` (text nodes and
 *   attributes alike). That also strips the control characters XML 1.0 forbids
 *   and escapes `>`, so a literal `]]>` can never appear in the document - the
 *   output stays CDATA-safe as well.
 * - Dates use `rfc822` in UTC (`+0000`), which is the format RSS 2.0 requires
 *   for `<pubDate>` and `<lastBuildDate>`.
 */

export interface RssItem {
  title: string;
  link: string;
  description: string;
  pubDate: Date | string | number;
  /** Stable item id. Defaults to `link`. */
  guid?: string;
  /** Display name, emitted as `<dc:creator>` (RSS `<author>` wants an email). */
  author?: string;
  /** Thumbnail / media URL, emitted as `<media:content>` and `<enclosure>`. */
  mediaUrl?: string;
  /** MIME type for `mediaUrl`; inferred from the file extension when omitted. */
  mediaType?: string;
}

export interface RssFeedOptions {
  title: string;
  /** Channel URL (the human-readable page the feed belongs to). */
  link: string;
  description: string;
  language?: string;
  /** Feed URL for `<atom:link rel="self">`. Defaults to `link`. */
  selfUrl?: string;
  lastBuildDate?: Date | string | number;
  items: RssItem[];
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Characters XML 1.0 does not allow, even escaped. */
// eslint-disable-next-line no-control-regex -- matching control chars is the point
const XML_INVALID_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

const MEDIA_TYPES: Record<string, string> = {
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  ogg: "audio/ogg",
  png: "image/png",
  wav: "audio/wav",
  webm: "video/webm",
  webp: "image/webp",
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Escapes a value for XML text and attribute contexts and drops characters
 * XML 1.0 cannot represent. `>` is escaped too, so the result is safe inside
 * CDATA as well (no `]]>` can survive).
 */
export function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(XML_INVALID_CHARS, "");
}

/**
 * RFC-822 date in UTC, e.g. `Thu, 29 Feb 2024 05:06:07 +0000`.
 * Invalid input falls back to the Unix epoch so the feed stays valid.
 */
export function rfc822(value: Date | string | number | null | undefined): string {
  const parsed = value instanceof Date ? value : new Date(value ?? Number.NaN);
  const date = Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
  return [
    `${DAY_NAMES[date.getUTCDay()]},`,
    pad2(date.getUTCDate()),
    MONTH_NAMES[date.getUTCMonth()],
    String(date.getUTCFullYear()),
    `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`,
    "+0000",
  ].join(" ");
}

function mediaTypeFor(url: string): string {
  const clean = url.split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  const extension = dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
  return MEDIA_TYPES[extension] ?? "image/jpeg";
}

function renderItem(item: RssItem): string {
  const guid = item.guid ?? item.link;
  const guidIsPermaLink = /^https?:\/\//i.test(guid);

  const lines = [
    "    <item>",
    `      <title>${escapeXml(item.title)}</title>`,
    `      <link>${escapeXml(item.link)}</link>`,
    `      <description>${escapeXml(item.description)}</description>`,
    `      <pubDate>${rfc822(item.pubDate)}</pubDate>`,
    `      <guid isPermaLink="${guidIsPermaLink ? "true" : "false"}">${escapeXml(guid)}</guid>`,
  ];

  if (item.author) {
    lines.push(`      <dc:creator>${escapeXml(item.author)}</dc:creator>`);
  }

  if (item.mediaUrl) {
    const type = item.mediaType ?? mediaTypeFor(item.mediaUrl);
    lines.push(
      `      <media:content url="${escapeXml(item.mediaUrl)}" type="${escapeXml(type)}"/>`,
    );
    lines.push(
      `      <enclosure url="${escapeXml(item.mediaUrl)}" type="${escapeXml(type)}" length="0"/>`,
    );
  }

  lines.push("    </item>");
  return lines.join("\n");
}

/** Builds a complete RSS 2.0 document. */
export function rssXml(feed: RssFeedOptions): string {
  const selfUrl = feed.selfUrl ?? feed.link;
  const items = feed.items.map(renderItem).join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    "  <channel>",
    `    <title>${escapeXml(feed.title)}</title>`,
    `    <link>${escapeXml(feed.link)}</link>`,
    `    <description>${escapeXml(feed.description)}</description>`,
    `    <language>${escapeXml(feed.language ?? "en-us")}</language>`,
    `    <lastBuildDate>${rfc822(feed.lastBuildDate ?? new Date())}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml"/>`,
    ...(items ? [items] : []),
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

/** RSS response with the headers every feed handler must set. */
export function rssResponse(xml: string, status = 200): Response {
  return new Response(xml, {
    status,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=3600" : "no-store",
      // Feeds are alternate representations, not search landing pages. Keep
      // their URLs out of the index even when crawlers discover the link.
      "X-Robots-Tag": "noindex, follow",
    },
  });
}

/** Plain 404 (unknown tag/user, private profile) - never cached. */
export function rssNotFound(message = "Not Found"): Response {
  return new Response(message, {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/** Plain 500 for DB/query failures - never cached. */
export function rssServerError(message = "Internal Server Error"): Response {
  return new Response(message, {
    status: 500,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
