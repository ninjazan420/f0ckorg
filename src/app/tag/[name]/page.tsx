import { cache } from "react";
import { Metadata } from "next";
import { siteConfig } from "../../metadata";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import { getCanonicalPostId } from "@/lib/post-id";
import { getBaseUrl } from "../../metadata";
import {
  generateCollectionPageJsonLd,
  generateDefinedTermJsonLd,
} from "../../metadata";
import { JsonLdScript } from "@/components/JsonLdScript";
import { TagDetail, type TagTopPost } from "./components/TagDetail";
import { TagPostsGrid, type TagPostSummary } from "./components/TagPosts";
import { notFound, permanentRedirect } from "next/navigation";
import { startOfLocalDay, startOfLocalWeek } from "@/lib/tags-stats";
import {
  normalizeTagName,
  decodeTagSegment,
  selectRelatedTags,
} from "@/lib/tag-relations";
import { toTagMetaDescription } from "@/lib/tag-description";
import {
  normalizeContentRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  type ContentRating,
} from "@/lib/content-access";
import type { InitialPost } from "@/app/posts/components/PostsPage";
import { isTagIndexable } from "@/lib/seo-policy";

/** Posts rendered server-side so crawlers (and users) get real content. */
const SSR_POST_LIMIT = 24;

/** Tiles in the "Top posts" strip on the tag page. */
const TOP_POST_LIMIT = 3;

/** Co-occurring tags read before the pure selector trims them to 8. */
const RELATED_TAG_CANDIDATE_LIMIT = 12;

/**
 * Fields the shared post grid (`InitialPostsGrid`) needs to render a tile
 * exactly like `/posts`: link id, thumbnail, rating badge, stats and tags.
 */
const POST_LIST_FIELDS = {
  id: 1,
  numericId: 1,
  title: 1,
  imageUrl: 1,
  thumbnailUrl: 1,
  contentRating: 1,
  "stats.likes": 1,
  "stats.comments": 1,
  "stats.favorites": 1,
  "meta.isVideo": 1,
  "meta.format": 1,
  tags: 1,
};

interface TagPageData {
  id: string;
  name: string;
  description: string;
  type: string | null;
  count: number;
  /** Safe posts only - controls whether the tag page may be indexed. */
  safeCount: number;
  /** True when the caller has a session/API key (vs anonymous crawler). */
  viewerAuthenticated: boolean;
  followersCount: number;
  newPostsToday: number;
  newPostsThisWeek: number;
  samplePostImage: string | null;
  items: { name: string; url: string }[];
  posts: TagPostSummary[];
  /** All-time most liked posts of this tag, for the landing "Top posts" strip. */
  topPosts: TagTopPost[];
  /** Curated `Tag.relatedTags` when set, otherwise the top co-occurring tags. */
  relatedTags: string[];
  /** Same shape `/posts` feeds into the shared grid, so both look identical. */
  initialPosts: InitialPost[];
}

/**
 * Tags that show up most often on the same posts as `tagNames`, bounded to
 * `limit` rows. One aggregation (never one query per tag) and the same rating
 * scope as the post list, so a chip can never lead to an empty tag page.
 */
async function loadCoOccurringTags(
  tagNames: string[],
  ratings: readonly ContentRating[],
  limit: number,
): Promise<Array<{ name: string; count: number }>> {
  if (tagNames.length === 0 || limit <= 0) return [];

  const rows = await Post.aggregate([
    {
      $match: {
        tags: { $in: tagNames },
        contentRating: ratingsQueryFilter(ratings),
      },
    },
    { $unwind: "$tags" },
    // The page tag itself (and its aliases) is not a "related" tag.
    { $match: { tags: { $nin: tagNames } } },
    { $group: { _id: "$tags", count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $limit: limit },
  ]).exec();

  return (rows as Array<{ _id?: unknown; count?: unknown }>)
    .map((row) => ({
      name: typeof row._id === "string" ? row._id : "",
      count: typeof row.count === "number" ? row.count : 0,
    }))
    .filter((row) => row.name.length > 0);
}

/**
 * Fetched once per request (generateMetadata + page share the result) so the
 * SSR content and the metadata never disagree.
 */
const getTagData = cache(async (name: string): Promise<TagPageData | null> => {
  try {
    await dbConnect();

    const normalizedName = normalizeTagName(decodeTagSegment(name));
    if (!normalizedName) {
      return null;
    }

    // Canonical first (name / slug), then alias resolution. Exact matches win
    // so a dirty alias that equals a real tag name can never shadow it.
    let tag = await Tag.findOne({
      $or: [{ name: normalizedName }, { id: normalizedName }],
    });
    if (!tag) {
      tag = await Tag.findOne({ aliases: normalizedName });
    }

    if (!tag) {
      return null;
    }

    // Post filter - only the ratings this viewer may read, resolved through the
    // single policy in src/lib/content-access.ts: session/API key → all,
    // anonymous (crawler or human, age cookie irrelevant) → safe + sketchy
    // because the 18+ dialog is a client-side confirmation, not an access gate.
    // Nobody ever gets a list they cannot open; only "unsafe" is session-only.
    const access = await resolveContentAccess();
    const viewerAuthenticated = access.authenticated;
    const viewerRatings = readableRatings(access);
    // Canonical name + slug + configured aliases: posts that still carry an
    // old spelling stay visible on the canonical page until a merge re-tags them.
    const tagNames = [
      ...new Set([tag.name, tag.id, ...(tag.aliases ?? [])].filter(Boolean)),
    ];
    const publicFilter = {
      tags: { $in: tagNames },
      contentRating: ratingsQueryFilter(viewerRatings),
    };
    const now = new Date();

    // Staff-curated relations win; only an empty list triggers the (bounded)
    // co-occurrence aggregation below.
    const configuredRelated: string[] = Array.isArray(tag.relatedTags)
      ? (tag.relatedTags as unknown[]).filter(
          (name): name is string => typeof name === "string" && name.length > 0,
        )
      : [];

    // One query for the server-rendered list, plus the real public counts.
    // "Today" and "this week" are counted from the posts themselves: the stored
    // Tag.newPostsToday / newPostsThisWeek only move when the cron runs, so a
    // tag that got posts today showed a stale 0.
    const [
      recentPosts,
      publicPostCount,
      safePostCount,
      newPostsToday,
      newPostsThisWeek,
      topPostRows,
      relatedRows,
    ] = await Promise.all([
      Post.find(publicFilter, POST_LIST_FIELDS)
        .sort({ createdAt: -1 })
        .limit(SSR_POST_LIMIT)
        .lean()
        .exec(),
      Post.countDocuments(publicFilter),
      // Safe posts are the only ones search engines may index: a tag with
      // only sketchy/unsafe posts stays noindex even though anonymous
      // visitors can browse the blurred previews.
      Post.countDocuments({
        tags: { $in: tagNames },
        contentRating: "safe",
      }),
      Post.countDocuments({
        ...publicFilter,
        createdAt: { $gte: startOfLocalDay(now) },
      }),
      Post.countDocuments({
        ...publicFilter,
        createdAt: { $gte: startOfLocalWeek(now) },
      }),
      // All-time favourites of this tag: most liked, then most favourited,
      // then newest — deterministic because createdAt breaks the last tie.
      Post.find(publicFilter, POST_LIST_FIELDS)
        .sort({
          "stats.likes": -1,
          "stats.favorites": -1,
          createdAt: -1,
        })
        .limit(TOP_POST_LIMIT)
        .lean()
        .exec(),
      configuredRelated.length > 0
        ? Promise.resolve([] as Array<{ name: string; count: number }>)
        : loadCoOccurringTags(
            tagNames,
            viewerRatings,
            RELATED_TAG_CANDIDATE_LIMIT,
          ),
    ]);

    const posts: TagPostSummary[] = recentPosts
      .map((post) => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;
        const rating = normalizeContentRating(post.contentRating);
        const redactMedia = !viewerAuthenticated && rating !== "safe";
        const previewUrl = `/api/preview/${encodeURIComponent(postId)}`;
        return {
          id: postId,
          title: (post.title || "").trim() || `Post #${postId}`,
          imageUrl: redactMedia ? previewUrl : post.imageUrl || "",
          thumbnailUrl: redactMedia
            ? previewUrl
            : post.thumbnailUrl || post.imageUrl || "",
        };
      })
      .filter((post): post is TagPostSummary => post !== null);

    // First page of SAFE posts for the JSON-LD ItemList: sketchy/unsafe
    // posts are noindex and must not appear in structured data.
    const safeRecentPosts = recentPosts.filter(
      (post) => normalizeContentRating(post.contentRating) === "safe",
    );
    const items = safeRecentPosts.slice(0, 10).map((post) => {
      const postId = getCanonicalPostId(post);
      return {
        name: (post.title || "").trim() || `Post #${postId ?? ""}`,
        url: `${getBaseUrl()}/post/${postId}`,
      };
    });

    // Same tile data the `/posts` grid is built from, so a tag page shows the
    // real posts (links + thumbnails) in the shared markup instead of a header
    // over an empty 200 page.
    const initialPosts: InitialPost[] = recentPosts
      .map((post) => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;

        const rating = normalizeContentRating(post.contentRating);
        const redactMedia = !viewerAuthenticated && rating !== "safe";
        const previewUrl = `/api/preview/${encodeURIComponent(postId)}`;
        return {
          id: postId,
          title: (post.title || "").trim() || `Post #${postId}`,
          thumbnail: redactMedia
            ? previewUrl
            : post.thumbnailUrl || post.imageUrl || "",
          imageUrl: redactMedia ? previewUrl : post.imageUrl || "",
          // Fail-safe normalisation: legacy posts without a rating are public.
          contentRating: rating,
          likes: post.stats?.likes ?? 0,
          comments: post.stats?.comments ?? 0,
          favorites: post.stats?.favorites ?? 0,
          mediaType: post.meta?.isVideo
            ? ("video" as const)
            : post.meta?.format === "gif"
              ? ("gif" as const)
              : ("image" as const),
          tags: Array.isArray(post.tags) ? post.tags.filter(Boolean) : [],
        };
      })
      .filter((post): post is InitialPost => post !== null);

    // OG fallback image: prefer a safe post, never a sketchy/unsafe image.
    const samplePost = safeRecentPosts[0];
    const description =
      typeof tag.description === "string" ? tag.description.trim() : "";

    const topPosts: TagTopPost[] = topPostRows
      .map((post): TagTopPost | null => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;
        const rating = normalizeContentRating(post.contentRating);
        const redactMedia = !viewerAuthenticated && rating !== "safe";
        const previewUrl = `/api/preview/${encodeURIComponent(postId)}`;
        return {
          id: postId,
          title: (post.title || "").trim() || `Post #${postId}`,
          thumbnailUrl: redactMedia
            ? previewUrl
            : post.thumbnailUrl || post.imageUrl || "",
          imageUrl: redactMedia ? previewUrl : post.imageUrl || "",
          contentRating: rating,
          likes: post.stats?.likes ?? 0,
        };
      })
      .filter((post): post is TagTopPost => post !== null);

    return {
      // Slug first: /api/tags/[id] and the moderation endpoints resolve by
      // tag.id / tag.name, not by the Mongo _id.
      id: tag.id || tag._id?.toString() || tag.name,
      name: tag.name,
      description,
      type: tag.type ?? null,
      // Public count (unsafe posts excluded) — always matches the list below.
      count: publicPostCount,
      safeCount: safePostCount,
      viewerAuthenticated,
      followersCount: tag.followersCount ?? 0,
      newPostsToday,
      newPostsThisWeek,
      samplePostImage: samplePost?.imageUrl || samplePost?.thumbnailUrl || null,
      items,
      posts,
      topPosts,
      relatedTags: selectRelatedTags({
        tagName: tag.name,
        preferred: configuredRelated,
        coOccurring: relatedRows,
      }),
      initialPosts,
    };
  } catch (error) {
    console.error("Error fetching tag:", error);
    return null;
  }
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ name: string }>;
}): Promise<Metadata> {
  const resolvedParams = await params;
  const tagData = await getTagData(resolvedParams.name);

  if (!tagData) {
    return {
      title: { absolute: `Tag not found | ${siteConfig.name}` },
      description: `This tag could not be found on ${siteConfig.name}`,
      robots: { index: false, follow: false },
    };
  }

  // Format the tag name for a better title (capitalize first letters)
  const formattedName = tagData.name
    .split("_")
    .map((word: string) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

  // Human title: "<Tag> — <N> posts | f0ck.org". No trailing "Tag"/"Series"
  // type word after the name (that produced titles like "The Tag | 27 posts")
  // and a real singular for one-post tags.
  const count = tagData.count;
  const postWord = count === 1 ? "post" : "posts";
  const title = `${formattedName} — ${count} ${postWord} | ${siteConfig.name}`;

  // Meta descriptions are one line: the curated text is collapsed and capped,
  // the counts are appended so the snippet always states what the page holds.
  const summary = toTagMetaDescription(tagData.description, 120);
  const description = summary
    ? `${summary} | ${count} ${postWord} tagged ${tagData.name} on ${siteConfig.name}`
    : `Browse ${count} ${postWord} tagged ${tagData.name} on ${siteConfig.name} - free anonymous imageboard for images, GIFs and videos.`;

  // A sample post image when the tag has one, otherwise the generated tag card
  // (`/api/tag-image/[name]`, 1200×630) so every tag shares a real preview.
  const imageUrl =
    tagData.samplePostImage ||
    `${process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org"}/api/tag-image/${encodeURIComponent(tagData.name)}`;

  const canonicalUrl = `${process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org"}/tag/${encodeURIComponent(tagData.name)}`;

  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: canonicalUrl,
      types: {
        "application/rss+xml": `${canonicalUrl}/rss.xml`,
      },
    },
    // Only tags with at least one SAFE post are indexable. Sketchy/unsafe-only
    // tags stay noindex,follow (safe content only in search) while small safe
    // tags like `ogerporn` are legitimate discovery pages and stay indexable
    // (same threshold as the tags sitemap below).
    robots: isTagIndexable(tagData.safeCount)
      ? { index: true, follow: true }
      : { index: false, follow: true },
    openGraph: {
      title,
      description,
      type: "website",
      url: canonicalUrl,
      images: [
        {
          url: imageUrl,
          alt: `Posts tagged with ${tagData.name}`,
          width: 1200,
          height: 630,
        },
      ],
      siteName: siteConfig.name,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [imageUrl],
    },
    keywords: [tagData.name, tagData.type, "images", "f0ck", "tags"]
      .filter(Boolean)
      .join(", "),
  };
}

export default async function TagPage({
  params,
}: {
  params: Promise<{ name: string }>;
}) {
  const { name } = await params;
  const tagData = await getTagData(name);

  if (!tagData) {
    notFound();
  }

  // A tag page a visitor cannot read a single post from is a soft 404 for
  // Google (status 200, no content). Return a real 404 instead; for a signed-in
  // viewer the count already includes sketchy/unsafe posts they may read.
  if (tagData.count === 0) {
    notFound();
  }

  // /tag/<alias> (and any non-canonical casing) permanently redirects to the
  // canonical tag URL so search engines only ever index one URL per tag.
  if (normalizeTagName(decodeTagSegment(name)) !== tagData.name) {
    permanentRedirect(`/tag/${encodeURIComponent(tagData.name)}`);
  }

  const displayName = tagData.name.replace(/_/g, " ");
  const formattedName = tagData.name
    .split("_")
    .map((word: string) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

  const tagUrl = `${getBaseUrl()}/tag/${encodeURIComponent(tagData.name)}`;
  const description = tagData.description
    ? `${tagData.description} | ${tagData.count} posts tagged with ${tagData.name}`
    : `${tagData.count} posts tagged with ${tagData.name} on ${siteConfig.name}`;

  // Only the tag's own description - never generated filler text.
  const summary = tagData.description || undefined;

  const jsonLd = generateCollectionPageJsonLd({
    name: `${formattedName} — ${tagData.count} ${
      tagData.count === 1 ? "post" : "posts"
    }`,
    description,
    url: tagUrl,
    items: tagData.items,
    numberOfItems: tagData.count,
    about: generateDefinedTermJsonLd(tagData.name, tagUrl),
  });

  return (
    <>
      <JsonLdScript id="json-ld-tag" data={jsonLd} />
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 pt-4 pb-8">
        <TagDetail
          key={tagData.id}
          tagName={tagData.name}
          topPosts={tagData.topPosts}
          relatedTags={tagData.relatedTags}
          initialTag={{
            id: tagData.id,
            name: tagData.name,
            type: tagData.type,
            postsCount: tagData.count,
            followersCount: tagData.followersCount,
            newPostsToday: tagData.newPostsToday,
            newPostsThisWeek: tagData.newPostsThisWeek,
            description: summary,
          }}
        />

        {/* The tag's posts, grouped in one card (the personal tag blacklist
            filters it after mount). Renders nothing for an empty tag (the
            header above already states the count). */}
        <section
          aria-labelledby="tag-posts-heading"
          className="rounded-2xl border border-zinc-200 bg-white/50 p-4 backdrop-blur-sm sm:p-6 dark:border-zinc-800 dark:bg-zinc-900/50"
        >
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="tag-posts-heading"
              className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
            >
              Posts tagged #{displayName}
            </h2>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {tagData.count.toLocaleString("en-US")}{" "}
              {tagData.count === 1 ? "post" : "posts"}
            </span>
          </div>
          <TagPostsGrid
            posts={tagData.initialPosts}
            viewerAuthenticated={tagData.viewerAuthenticated}
          />
        </section>
      </div>
    </>
  );
}
