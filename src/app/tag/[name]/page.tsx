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
import { TagDetail } from "./components/TagDetail";
import { TagPostsGrid, type TagPostSummary } from "./components/TagPosts";
import { notFound, permanentRedirect } from "next/navigation";
import { startOfLocalDay, startOfLocalWeek } from "@/lib/tags-stats";
import { normalizeTagName, decodeTagSegment } from "@/lib/tag-relations";
import {
  normalizeContentRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
} from "@/lib/content-access";
import type { InitialPost } from "@/app/posts/components/PostsPage";

/** Posts rendered server-side so crawlers (and users) get real content. */
const SSR_POST_LIMIT = 24;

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
  followersCount: number;
  newPostsToday: number;
  newPostsThisWeek: number;
  samplePostImage: string | null;
  items: { name: string; url: string }[];
  posts: TagPostSummary[];
  /** Same shape `/posts` feeds into the shared grid, so both look identical. */
  initialPosts: InitialPost[];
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
    // Canonical name + slug + configured aliases: posts that still carry an
    // old spelling stay visible on the canonical page until a merge re-tags them.
    const tagNames = [
      ...new Set([tag.name, tag.id, ...(tag.aliases ?? [])].filter(Boolean)),
    ];
    const publicFilter = {
      tags: { $in: tagNames },
      contentRating: ratingsQueryFilter(readableRatings(access)),
    };
    const now = new Date();

    // One query for the server-rendered list, plus the real public counts.
    // "Today" and "this week" are counted from the posts themselves: the stored
    // Tag.newPostsToday / newPostsThisWeek only move when the cron runs, so a
    // tag that got posts today showed a stale 0.
    const [recentPosts, publicPostCount, newPostsToday, newPostsThisWeek] =
      await Promise.all([
        Post.find(publicFilter, POST_LIST_FIELDS)
          .sort({ createdAt: -1 })
          .limit(SSR_POST_LIMIT)
          .lean()
          .exec(),
        Post.countDocuments(publicFilter),
        Post.countDocuments({
          ...publicFilter,
          createdAt: { $gte: startOfLocalDay(now) },
        }),
        Post.countDocuments({
          ...publicFilter,
          createdAt: { $gte: startOfLocalWeek(now) },
        }),
      ]);

    const posts: TagPostSummary[] = recentPosts
      .map((post) => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;
        return {
          id: postId,
          title: (post.title || "").trim() || `Post #${postId}`,
          imageUrl: post.imageUrl || "",
          thumbnailUrl: post.thumbnailUrl || "",
        };
      })
      .filter((post): post is TagPostSummary => post !== null);

    // First page of posts for the JSON-LD ItemList (same public content).
    const items = posts.slice(0, 10).map((post) => ({
      name: post.title,
      url: `${getBaseUrl()}/post/${post.id}`,
    }));

    // Same tile data the `/posts` grid is built from, so a tag page shows the
    // real posts (links + thumbnails) in the shared markup instead of a header
    // over an empty 200 page.
    const initialPosts: InitialPost[] = recentPosts
      .map((post) => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;

        return {
          id: postId,
          title: (post.title || "").trim() || `Post #${postId}`,
          thumbnail: post.thumbnailUrl || post.imageUrl || "",
          imageUrl: post.imageUrl || "",
          // Fail-safe normalisation: legacy posts without a rating are public.
          contentRating: normalizeContentRating(post.contentRating),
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

    const samplePost = recentPosts[0];
    const rawDescription = (tag as unknown as { description?: unknown })
      .description;

    return {
      // Slug first: /api/tags/[id] and the moderation endpoints resolve by
      // tag.id / tag.name, not by the Mongo _id.
      id: tag.id || tag._id?.toString() || tag.name,
      name: tag.name,
      description: typeof rawDescription === "string" ? rawDescription : "",
      type: tag.type ?? null,
      // Public count (unsafe posts excluded) — always matches the list below.
      count: publicPostCount,
      followersCount: tag.followersCount ?? 0,
      newPostsToday,
      newPostsThisWeek,
      samplePostImage: samplePost?.imageUrl || samplePost?.thumbnailUrl || null,
      items,
      posts,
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

  // Create a title based on tag type
  let typeDescription = "";
  switch (tagData.type) {
    case "character":
      typeDescription = "Character";
      break;
    case "copyright":
      typeDescription = "Series";
      break;
    case "artist":
      typeDescription = "Artist";
      break;
    case "meta":
      typeDescription = "Meta tag";
      break;
    default:
      typeDescription = "Tag";
  }

  const title = `${formattedName} ${typeDescription} | ${tagData.count} posts | ${siteConfig.name}`;

  // Create a description based on available information
  const description = tagData.description
    ? `${tagData.description} | ${tagData.count} posts tagged with ${tagData.name}`
    : `Browse ${tagData.count} posts tagged with ${tagData.name} on ${siteConfig.name}`;

  // Select a preview image - either a sample image or a fallback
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
    // A tag with zero readable posts has nothing an anonymous crawler can read;
    // keeping it indexable produced thin/empty pages in Search Console.
    robots:
      tagData.count > 0
        ? { index: true, follow: true }
        : { index: false, follow: true },
    openGraph: {
      title,
      description,
      type: "website",
      url: canonicalUrl,
      images: tagData.samplePostImage
        ? [
            {
              url: imageUrl,
              alt: `Posts tagged with ${tagData.name}`,
              width: 1200,
              height: 630,
            },
          ]
        : undefined,
      siteName: siteConfig.name,
    },
    twitter: {
      card: tagData.samplePostImage ? "summary_large_image" : "summary",
      title,
      description,
      images: tagData.samplePostImage ? [imageUrl] : undefined,
    },
    keywords: `${tagData.name}, ${tagData.type}, images, f0ck, tags`,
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
    name: `${formattedName} - Tag`,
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

        {/* The tag's posts, in the exact grid `/posts` uses (wrapped so the
            personal tag blacklist filters it after mount). Renders nothing
            for an empty tag (the header above already states the count). */}
        <TagPostsGrid posts={tagData.initialPosts} />
      </div>
    </>
  );
}
