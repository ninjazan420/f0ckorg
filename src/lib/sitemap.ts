import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import Pool from "@/models/Pool";
import User from "@/models/User";
import Comment from "@/models/Comment";
import Blog from "@/models/Blog";
import { siteConfig } from "@/app/metadata";
import mongoose from "mongoose";
import { getCanonicalPostId } from "@/lib/post-id";
import { cleanPostTitle } from "@/lib/post-title";
import { isTagIndexable } from "@/lib/seo-policy";

const MAX_SITEMAP_URLS = 50000;

/** Google image sitemap extension namespace. */
const IMAGE_SITEMAP_NS = "http://www.google.com/schemas/sitemap-image/1.1";
/** Google video sitemap extension namespace. */
const VIDEO_SITEMAP_NS = "http://www.google.com/schemas/sitemap-video/1.1";

/** Upper bounds so image:title / image:caption stay usable for Google. */
const MAX_IMAGE_TITLE_LENGTH = 200;
const MAX_IMAGE_CAPTION_LENGTH = 200;
const MAX_IMAGE_CAPTION_TAGS = 8;

/** Google video sitemap title/description limits. */
const MAX_VIDEO_TITLE_LENGTH = 100;
const MAX_VIDEO_DESCRIPTION_LENGTH = 500;
const MAX_VIDEO_DESCRIPTION_TAGS = 8;

export interface SitemapImage {
  loc: string;
  title?: string;
  caption?: string;
}

export interface SitemapVideo {
  contentLoc: string;
  thumbnailLoc: string;
  title: string;
  description: string;
  /** Duration in whole seconds (1..28800), omitted when unknown. */
  duration?: number;
  /** W3C / ISO-8601 publication date. */
  publicationDate?: string;
}

export interface SitemapEntry {
  loc: string;
  lastmod?: string;
  changefreq?:
    | "always"
    | "hourly"
    | "daily"
    | "weekly"
    | "monthly"
    | "yearly"
    | "never";
  priority?: number;
  /**
   * Optional image sitemap extension (Google Images discovery).
   * Only emitted when at least one entry actually carries images, so all
   * existing non-image sitemaps stay plain `<urlset>` documents.
   */
  images?: SitemapImage[];
  /**
   * Optional Google Video sitemap extension (`<video:video>`).
   * Only emitted for safe video posts; unknown sizes/durations are omitted.
   */
  videos?: SitemapVideo[];
}

export interface SitemapIndexEntry {
  loc: string;
  lastmod?: string;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return "";
  return d.toISOString().split("T")[0];
}

function formatDateSafe(date: unknown): string {
  if (!date) return "";
  return formatDate(date as Date | string);
}

function formatIsoDateSafe(date: unknown): string | undefined {
  if (!date) return undefined;
  const parsed = date instanceof Date ? date : new Date(date as string | number);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined;
}

/** Macht relative Medienpfade (z. B. `/uploads/...`) zu absoluten URLs. */
function absoluteUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const raw = rawUrl.trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("//")) return `https:${raw}`;

  const base = siteConfig.url.replace(/\/+$/, "");
  return `${base}${raw.startsWith("/") ? "" : "/"}${raw}`;
}

function truncateText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

export function buildSitemapXml(entries: SitemapEntry[]): string {
  const limited = entries.slice(0, MAX_SITEMAP_URLS);

  // Bilder/Videos vorab normalisieren (leere Pflichtwerte sind ungültig und
  // werden verworfen). Die has*-Flags steuern die Namespaces am Root-Element.
  const prepared = limited.map((entry) => ({
    entry,
    images: (entry.images ?? []).filter((image) => !!image?.loc),
    videos: (entry.videos ?? []).filter(
      (video) =>
        !!video?.contentLoc &&
        !!video?.thumbnailLoc &&
        !!video?.title &&
        !!video?.description,
    ),
  }));
  const hasImages = prepared.some(({ images }) => images.length > 0);
  const hasVideos = prepared.some(({ videos }) => videos.length > 0);

  const urls = prepared
    .map(({ entry, images, videos }) => {
      const imageXml = images
        .map((image) => {
          const parts = [`      <image:loc>${escapeXml(image.loc)}</image:loc>`];
          if (image.title) {
            parts.push(`      <image:title>${escapeXml(image.title)}</image:title>`);
          }
          if (image.caption) {
            parts.push(
              `      <image:caption>${escapeXml(image.caption)}</image:caption>`,
            );
          }
          return `    <image:image>\n${parts.join("\n")}\n    </image:image>`;
        })
        .join("\n");
      const videoXml = videos
        .map((video) => {
          const parts = [
            `      <video:thumbnail_loc>${escapeXml(video.thumbnailLoc)}</video:thumbnail_loc>`,
            `      <video:title>${escapeXml(video.title)}</video:title>`,
            `      <video:description>${escapeXml(video.description)}</video:description>`,
            `      <video:content_loc>${escapeXml(video.contentLoc)}</video:content_loc>`,
          ];
          if (
            typeof video.duration === "number" &&
            Number.isFinite(video.duration) &&
            video.duration > 0
          ) {
            parts.push(
              `      <video:duration>${Math.min(28800, Math.max(1, Math.round(video.duration)))}</video:duration>`,
            );
          }
          if (video.publicationDate) {
            parts.push(
              `      <video:publication_date>${escapeXml(video.publicationDate)}</video:publication_date>`,
            );
          }
          return `    <video:video>\n${parts.join("\n")}\n    </video:video>`;
        })
        .join("\n");
      const extensions = [imageXml, videoXml].filter(Boolean).join("\n");

      return `  <url>
    <loc>${escapeXml(entry.loc)}</loc>${entry.lastmod ? `\n    <lastmod>${entry.lastmod}</lastmod>` : ""}${entry.changefreq ? `\n    <changefreq>${entry.changefreq}</changefreq>` : ""}${entry.priority !== undefined ? `\n    <priority>${entry.priority.toFixed(1)}</priority>` : ""}${extensions ? `\n${extensions}` : ""}
  </url>`;
    })
    .join("\n");

  const namespaces = [
    'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    ...(hasImages ? [`xmlns:image="${IMAGE_SITEMAP_NS}"`] : []),
    ...(hasVideos ? [`xmlns:video="${VIDEO_SITEMAP_NS}"`] : []),
  ].join(" ");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset ${namespaces}>
${urls}
</urlset>`;
}

export function buildSitemapIndexXml(entries: SitemapIndexEntry[]): string {
  const sitemaps = entries
    .map(
      (entry) => `  <sitemap>
    <loc>${escapeXml(entry.loc)}</loc>${entry.lastmod ? `\n    <lastmod>${entry.lastmod}</lastmod>` : ""}
  </sitemap>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemaps}
</sitemapindex>`;
}

export async function getStaticPageEntries(): Promise<SitemapEntry[]> {
  const baseUrl = siteConfig.url;
  const now = formatDate(new Date());

  return [
    { loc: `${baseUrl}/`, changefreq: "always", priority: 1.0, lastmod: now },
    { loc: `${baseUrl}/posts`, changefreq: "always", priority: 0.9, lastmod: now },
    { loc: `${baseUrl}/tags`, changefreq: "daily", priority: 0.8, lastmod: now },
    { loc: `${baseUrl}/users`, changefreq: "weekly", priority: 0.5, lastmod: now },
    { loc: `${baseUrl}/pools`, changefreq: "weekly", priority: 0.5, lastmod: now },
    { loc: `${baseUrl}/comments`, changefreq: "daily", priority: 0.4, lastmod: now },
    { loc: `${baseUrl}/f0ck`, changefreq: "weekly", priority: 0.6, lastmod: now },
    { loc: `${baseUrl}/f0ck/values`, changefreq: "monthly", priority: 0.3, lastmod: now },
    { loc: `${baseUrl}/f0ck/community`, changefreq: "monthly", priority: 0.3, lastmod: now },
    { loc: `${baseUrl}/f0ck/history`, changefreq: "monthly", priority: 0.3, lastmod: now },
    { loc: `${baseUrl}/f0ck/blog`, changefreq: "weekly", priority: 0.5, lastmod: now },
    { loc: `${baseUrl}/f0ck/changelog`, changefreq: "weekly", priority: 0.3, lastmod: now },
    { loc: `${baseUrl}/f0ck/api`, changefreq: "monthly", priority: 0.3, lastmod: now },
    { loc: `${baseUrl}/f0ck/manifest`, changefreq: "yearly", priority: 0.2, lastmod: now },
    { loc: `${baseUrl}/rules`, changefreq: "monthly", priority: 0.4, lastmod: now },
    { loc: `${baseUrl}/terms`, changefreq: "yearly", priority: 0.2, lastmod: now },
    { loc: `${baseUrl}/help`, changefreq: "monthly", priority: 0.3, lastmod: now },
    { loc: `${baseUrl}/premium`, changefreq: "weekly", priority: 0.4, lastmod: now },
    { loc: `${baseUrl}/moderation/public`, changefreq: "daily", priority: 0.5, lastmod: now },
  ];
}

/**
 * Baut genau ein `<image:image>` pro Post.
 * - `imageUrl` bevorzugt, sonst `thumbnailUrl`
 * - relative Pfade werden gegen `siteConfig.url` absolut gemacht
 * - Videos (`meta.isVideo === true`) werden übersprungen: Googles Image-Sitemap
 *   ist für Bilder gedacht, ein Video-Sitemap wird hier bewusst nicht erfunden.
 */
function buildPostImages(post: {
  title?: unknown;
  description?: unknown;
  tags?: unknown;
  imageUrl?: unknown;
  thumbnailUrl?: unknown;
  meta?: { isVideo?: unknown } | null;
}): SitemapImage[] | undefined {
  if (post.meta?.isVideo === true) return undefined;

  const loc = absoluteUrl(post.imageUrl) ?? absoluteUrl(post.thumbnailUrl);
  if (!loc) return undefined;

  const image: SitemapImage = { loc };

  const title = truncateText(post.title, MAX_IMAGE_TITLE_LENGTH);
  if (title) image.title = title;

  const descriptionCaption = truncateText(
    post.description,
    MAX_IMAGE_CAPTION_LENGTH,
  );
  const tagCaption =
    Array.isArray(post.tags) && post.tags.length > 0
      ? truncateText(
          post.tags
            .slice(0, MAX_IMAGE_CAPTION_TAGS)
            .map((tag) => String(tag ?? "").trim())
            .filter(Boolean)
            .join(", "),
          MAX_IMAGE_CAPTION_LENGTH,
        )
      : "";
  const caption = descriptionCaption || tagCaption;
  if (caption) image.caption = caption;

  return [image];
}

/**
 * Baut den Google-Video-Sitemap-Eintrag (`<video:video>`) für einen sicheren
 * Video-Post. `thumbnail_loc`, `title`, `description` und `content_loc` sind
 * Pflicht; Dauer und Publikationsdatum werden nur mit echten Werten gesetzt.
 */
function buildPostVideos(
  post: {
    id?: unknown;
    numericId?: unknown;
    title?: unknown;
    description?: unknown;
    tags?: unknown;
    imageUrl?: unknown;
    thumbnailUrl?: unknown;
    uploaderName?: unknown;
    createdAt?: unknown;
    meta?: { isVideo?: unknown; duration?: unknown } | null;
  },
  postId: string,
): SitemapVideo[] | undefined {
  if (post.meta?.isVideo !== true) return undefined;

  const contentLoc = absoluteUrl(post.imageUrl);
  const thumbnailLoc =
    absoluteUrl(post.thumbnailUrl) ?? absoluteUrl(post.imageUrl);
  if (!contentLoc || !thumbnailLoc) return undefined;

  const tags = Array.isArray(post.tags)
    ? post.tags.map((tag) => String(tag ?? "").trim()).filter(Boolean)
    : [];
  const uploaderName =
    typeof post.uploaderName === "string" && post.uploaderName.trim()
      ? post.uploaderName.trim()
      : undefined;
  const title =
    truncateText(
      cleanPostTitle({
        title: typeof post.title === "string" ? post.title : undefined,
        tags,
        authorName: uploaderName,
        postId,
        isVideo: true,
      }),
      MAX_VIDEO_TITLE_LENGTH,
    ) || `Video #${postId}`;
  const tagSummary = truncateText(
    tags.slice(0, MAX_VIDEO_DESCRIPTION_TAGS).join(", "),
    MAX_VIDEO_DESCRIPTION_LENGTH,
  );
  const description = truncateText(
    typeof post.description === "string" && post.description.trim()
      ? post.description.trim()
      : tagSummary || title,
    MAX_VIDEO_DESCRIPTION_LENGTH,
  );
  const rawDuration =
    typeof post.meta?.duration === "number" &&
    Number.isFinite(post.meta.duration) &&
    post.meta.duration > 0
      ? Math.round(post.meta.duration)
      : undefined;
  const publicationDate = formatIsoDateSafe(post.createdAt);

  return [
    {
      contentLoc,
      thumbnailLoc,
      title,
      description,
      ...(rawDuration ? { duration: rawDuration } : {}),
      ...(publicationDate ? { publicationDate } : {}),
    },
  ];
}

export async function getPostsSitemapEntries(): Promise<SitemapEntry[]> {
  const baseUrl = siteConfig.url;
  const entries: SitemapEntry[] = [];

  try {
    await dbConnect();

    const posts = await Post.find(
      // Sitemaps may only advertise pages anonymous crawlers can actually read.
      // Read policy (src/lib/content-access.ts) makes "safe" and "sketchy"
      // public, so both belong here; "unsafe" stays behind a session and would
      // produce "soft 404 / sign-in wall" signals in Search Console.
      { contentRating: { $in: ["safe"] } },
      {
        id: 1,
        numericId: 1,
        updatedAt: 1,
        createdAt: 1,
        title: 1,
        description: 1,
        tags: 1,
        imageUrl: 1,
        thumbnailUrl: 1,
        uploaderName: 1,
        "meta.isVideo": 1,
        "meta.duration": 1,
      },
    )
      .sort({ id: 1 })
      .lean()
      .exec();

    for (const post of posts) {
      // Kanonisch: URL = post.id (Helper: id-first, nie _id in URL)
      const postId = getCanonicalPostId(post);
      if (!postId) continue;
      const images = buildPostImages(post);
      const videos = buildPostVideos(post, postId);
      entries.push({
        loc: `${baseUrl}/post/${postId}`,
        lastmod: formatDateSafe(post.updatedAt) || formatDateSafe(post.createdAt),
        changefreq: "weekly",
        priority: 0.7,
        ...(images ? { images } : {}),
        ...(videos ? { videos } : {}),
      });
    }
  } catch (error) {
    console.warn("Posts sitemap generation error:", error);
  }

  return entries;
}

export async function getTagsSitemapEntries(): Promise<SitemapEntry[]> {
  const baseUrl = siteConfig.url;
  const entries: SitemapEntry[] = [];

  try {
    await dbConnect();

    // Only tags that actually have a publicly readable post may be advertised.
    // "safe" and "sketchy" are both public (src/lib/content-access.ts), so a
    // tag whose posts are all sketchy now renders a real page for a crawler;
    // only "unsafe"-only tags stay out (they would be thin/soft-404 pages).
    // Alias names are never advertised: /tag/<alias> permanently redirects to
    // the canonical tag, so submitting both would be a duplicate-URL signal.
    const [safeTagCounts, aliasRows] = await Promise.all([
      Post.aggregate([
        { $match: { contentRating: { $in: ["safe"] } } },
        { $unwind: "$tags" },
        {
          $project: {
            name: {
              $cond: [{ $eq: [{ $type: "$tags" }, "string"] }, "$tags", "$tags.name"],
            },
          },
        },
        { $match: { name: { $type: "string", $ne: "" } } },
        { $group: { _id: "$name", posts: { $sum: 1 } } },
      ]),
      Tag.find(
        { aliases: { $exists: true, $ne: [] } },
        { aliases: 1 },
      ).lean(),
    ]);

    const aliasNames = new Set<string>();
    for (const row of aliasRows) {
      for (const alias of (row as { aliases?: unknown[] }).aliases ?? []) {
        if (typeof alias === "string" && alias.trim()) {
          aliasNames.add(alias.trim());
        }
      }
    }

    const names = safeTagCounts
      .filter((row: { posts?: unknown }) => isTagIndexable(Number(row.posts)))
      .map((row: { _id: string }) => String(row._id))
      .filter((n: string) => n.length > 0 && !aliasNames.has(n));

    const tags = await Tag.find(
      { name: { $in: names } },
      { name: 1, updatedAt: 1, createdAt: 1 },
    )
      .sort({ postsCount: -1 })
      .lean()
      .exec();

    for (const tag of tags) {
      if (!tag.name || aliasNames.has(tag.name)) continue;
      entries.push({
        loc: `${baseUrl}/tag/${encodeURIComponent(tag.name)}`,
        lastmod: formatDateSafe(tag.updatedAt) || formatDateSafe(tag.createdAt),
        changefreq: "daily",
        priority: 0.6,
      });
    }
  } catch (error) {
    console.warn("Tags sitemap generation error:", error);
  }

  return entries;
}

export async function getUsersSitemapEntries(): Promise<SitemapEntry[]> {
  const baseUrl = siteConfig.url;
  const entries: SitemapEntry[] = [];

  try {
    await dbConnect();

    const users = await User.find(
      {
        "privacySettings.isProfilePrivate": { $ne: true },
        // Must match the profile page canonical logic (/user/[username] sets
        // noindex when allowSearchIndexing is false) - keep the sitemap and
        // the page in sync so we never submit noindex URLs.
        "privacySettings.allowSearchIndexing": { $ne: false },
        role: { $ne: "banned" },
      },
      {
        username: 1,
        bio: 1,
        role: 1,
        privacySettings: 1,
        uploads: 1,
        updatedAt: 1,
        createdAt: 1,
      },
    )
      .sort({ updatedAt: -1 })
      .lean()
      .exec();

    if (users.length === 0) return entries;

    const allUploadRefs = users.flatMap((user) =>
      Array.isArray(user.uploads) ? user.uploads : [],
    );

    const [safeAuthors, safeUploadDocs, commentRows] = await Promise.all([
      Post.distinct("author", { contentRating: "safe", author: { $ne: null } }),
      allUploadRefs.length > 0
        ? Post.find(
            { _id: { $in: allUploadRefs }, contentRating: "safe" },
            { _id: 1 },
          )
            .lean()
            .exec()
        : Promise.resolve([]),
      Comment.aggregate<{ _id: unknown; count: number }>([
        { $match: { status: "approved", author: { $ne: null } } },
        { $group: { _id: "$author", count: { $sum: 1 } } },
      ]),
    ]);

    const safeAuthorIds = new Set(
      safeAuthors
        .map((id: unknown) => (id == null ? "" : String(id)))
        .filter(Boolean),
    );
    const safeUploadIds = new Set(
      safeUploadDocs
        .map((post) => (post?._id == null ? "" : String(post._id)))
        .filter(Boolean),
    );
    const commentCountByAuthor = new Map<string, number>();
    for (const row of commentRows) {
      if (row?._id != null) {
        commentCountByAuthor.set(String(row._id), Number(row.count) || 0);
      }
    }

    for (const user of users) {
      if (!user.username) continue;

      // Mirrors hasIndexableContent() on /user/[username]: private profiles,
      // search-index opt-outs, banned accounts and empty shells are noindex on
      // the page and therefore must not be advertised here.
      const privacy = (user.privacySettings ?? {}) as {
        isProfilePrivate?: boolean;
        allowSearchIndexing?: boolean;
        showUploads?: boolean;
        showBio?: boolean;
        showComments?: boolean;
      };
      if (
        privacy.isProfilePrivate === true ||
        privacy.allowSearchIndexing === false ||
        user.role === "banned"
      ) {
        continue;
      }
      const hasSafeUpload =
        privacy.showUploads !== false &&
        (safeAuthorIds.has(String(user._id)) ||
          (Array.isArray(user.uploads) &&
            user.uploads.some((id) =>
              safeUploadIds.has(id == null ? "" : String(id)),
            )));
      const hasVisibleBio =
        privacy.showBio !== false &&
        typeof user.bio === "string" &&
        user.bio.trim().length > 0;
      const hasVisibleComments =
        privacy.showComments !== false &&
        (commentCountByAuthor.get(String(user._id)) || 0) > 0;

      if (!hasSafeUpload && !hasVisibleBio && !hasVisibleComments) continue;

      entries.push({
        loc: `${baseUrl}/user/${encodeURIComponent(user.username)}`,
        lastmod: formatDateSafe(user.updatedAt) || formatDateSafe(user.createdAt),
        changefreq: "weekly",
        priority: 0.5,
      });
    }
  } catch (error) {
    console.warn("Users sitemap generation error:", error);
  }

  return entries;
}

export async function getPoolsSitemapEntries(): Promise<SitemapEntry[]> {
  const baseUrl = siteConfig.url;
  const entries: SitemapEntry[] = [];

  try {
    await dbConnect();

    const pools = await Pool.find(
      { isPublic: true },
      { _id: 1, updatedAt: 1, createdAt: 1 },
    )
      .sort({ updatedAt: -1 })
      .lean()
      .exec();

    for (const pool of pools) {
      const poolId = pool._id?.toString();
      if (!poolId) continue;
      entries.push({
        loc: `${baseUrl}/pool/${poolId}`,
        lastmod: formatDateSafe(pool.updatedAt) || formatDateSafe(pool.createdAt),
        changefreq: "weekly",
        priority: 0.5,
      });
    }
  } catch (error) {
    console.warn("Pools sitemap generation error:", error);
  }

  return entries;
}

export async function getCommentsSitemapEntries(): Promise<SitemapEntry[]> {
  const baseUrl = siteConfig.url;
  const entries: SitemapEntry[] = [];

  try {
    await dbConnect();

    const comments = await Comment.find(
      { status: "approved" },
      { _id: 1, post: 1, updatedAt: 1, createdAt: 1 },
    )
      .sort({ updatedAt: -1 })
      .lean()
      .exec();

    const postIds = [
      ...new Set(
        comments
          .map((c) => c.post?.toString())
          .filter((id): id is string => id != null),
      ),
    ];

    const posts = await Post.find(
      // Same rule as the uploads sitemap: only posts an anonymous crawler can
      // read ("safe" + "sketchy") may be linked from the comment sitemap.
      {
        _id: { $in: postIds.map((id) => new mongoose.Types.ObjectId(id)) },
        contentRating: { $in: ["safe"] },
      },
      { _id: 1, numericId: 1, id: 1 },
    ).lean();

    const postIdMap = new Map<string, string>();
    for (const p of posts) {
      const canonical = getCanonicalPostId(p);
      if (canonical) postIdMap.set(p._id.toString(), canonical);
    }

    // One entry per POST, never per comment: `/post/12#comment-abc` is not a
    // separate URL for Google (fragments are ignored), so those entries only
    // produced "soft 404 / duplicate" noise. The newest comment per post
    // provides the lastmod.
    const latestByPost = new Map<string, { lastmod?: string }>();
    for (const comment of comments) {
      const postId = comment.post?.toString();
      if (!postId) continue;
      const lastmod =
        formatDateSafe(comment.updatedAt) || formatDateSafe(comment.createdAt);
      const existing = latestByPost.get(postId);
      if (!existing || (lastmod && lastmod > (existing.lastmod ?? ""))) {
        latestByPost.set(postId, { lastmod });
      }
    }

    for (const [postId, meta] of latestByPost) {
      const numericPostId = postIdMap.get(postId);
      if (!numericPostId) continue;
      entries.push({
        loc: `${baseUrl}/post/${numericPostId}`,
        lastmod: meta.lastmod,
        changefreq: "daily",
        priority: 0.3,
      });
    }
  } catch (error) {
    console.warn("Comments sitemap generation error:", error);
  }

  return entries;
}

export async function getBlogSitemapEntries(): Promise<SitemapEntry[]> {
  const baseUrl = siteConfig.url;
  const entries: SitemapEntry[] = [];

  try {
    await dbConnect();

    const posts = await Blog.find(
      { published: true },
      { slug: 1, updatedAt: 1, createdAt: 1 },
    )
      .sort({ updatedAt: -1 })
      .lean()
      .exec();

    for (const post of posts) {
      if (!post.slug) continue;
      entries.push({
        loc: `${baseUrl}/f0ck/blog/${encodeURIComponent(post.slug)}`,
        lastmod: formatDateSafe(post.updatedAt) || formatDateSafe(post.createdAt),
        changefreq: "weekly",
        priority: 0.6,
      });
    }
  } catch (error) {
    console.warn("Blog sitemap generation error:", error);
  }

  return entries;
}

export async function getIndexSitemapEntries(): Promise<SitemapIndexEntry[]> {
  const baseUrl = siteConfig.url;

  const [posts, aliasRows, pools, comments, blogs, userEntries] =
    await Promise.all([
      Post.countDocuments({ contentRating: { $in: ["safe"] } }),
      Tag.find({ aliases: { $exists: true, $ne: [] } }, { aliases: 1 }).lean(),
      Pool.countDocuments({ isPublic: true }),
      Comment.countDocuments({ status: "approved" }),
      Blog.countDocuments({ published: true }),
      getUsersSitemapEntries(),
    ]);
  const users = userEntries.length;

  // Alias names are redirects, not canonical tag pages - never count them.
  const aliasNames = new Set<string>();
  for (const row of aliasRows) {
    for (const alias of (row as { aliases?: unknown[] }).aliases ?? []) {
      if (typeof alias === "string" && alias.trim()) aliasNames.add(alias.trim());
    }
  }
  const tags = await Tag.countDocuments({
    name: { $nin: [...aliasNames] },
  });

  const now = formatDate(new Date());
  const entries: SitemapIndexEntry[] = [];

  entries.push({ loc: `${baseUrl}/sitemap_static.xml`, lastmod: now });

  if (posts > 0) entries.push({ loc: `${baseUrl}/sitemap_uploads.xml`, lastmod: now });
  if (tags > 0) entries.push({ loc: `${baseUrl}/sitemap_tags.xml`, lastmod: now });
  if (users > 0) entries.push({ loc: `${baseUrl}/sitemap_users.xml`, lastmod: now });
  if (pools > 0) entries.push({ loc: `${baseUrl}/sitemap_pools.xml`, lastmod: now });
  if (comments > 0) entries.push({ loc: `${baseUrl}/sitemap_comments.xml`, lastmod: now });
  if (blogs > 0) entries.push({ loc: `${baseUrl}/sitemap_blogs.xml`, lastmod: now });

  return entries;
}
