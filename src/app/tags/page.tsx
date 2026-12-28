import { TagsPage } from "./components/TagsPage";
import { Metadata } from "next";
import { siteConfig, getBaseUrl, generateCollectionPageJsonLd } from "../metadata";
import { getTagsListJsonLd } from "@/lib/list-jsonld";
import { JsonLdScript } from "@/components/JsonLdScript";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import {
  LEADERBOARD_LIMIT,
  SAFE_TAGGED_POSTS_MATCH,
  buildSizeBuckets,
  computeTagCoverage,
  mapLeaderboardRows,
  normalizeTagType,
  startOfLocalWeek,
  tagPostFacet,
  tagTotalsGroupStage,
  toCount,
  type TagsOverviewData,
  type TagsRecentTag,
  type TopTagEntry,
} from "@/lib/tags-stats";
import { hasSeoQueryParams, type SeoQueryParams } from "@/lib/seo-policy";

export async function generateMetadata({
  searchParams,
}: {
  searchParams?: Promise<SeoQueryParams>;
} = {}): Promise<Metadata> {
  const sp = (await searchParams) ?? {};
  return {
    title: "Browse Tags & Topics",
    description:
      "Explore thousands of tags on the f0ck.org anonymous imageboard: characters, artists, memes, categories and niche topics with real post counts, followers and tag wiki descriptions.",
    keywords: [
      "imageboard tags",
      "browse tags",
      "tag index",
      "anime tags",
      "meme tags",
      "f0ck.org tags",
      "anonymous imageboard",
    ],
    alternates: {
      canonical: `${siteConfig.url}/tags`,
    },
    robots: hasSeoQueryParams(sp)
      ? { index: false, follow: true }
      : { index: true, follow: true },
    icons: {
      icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
    },
  };
}

// ISR: die ItemList im JSON-LD soll nicht seit dem Deploy einfrieren.
export const revalidate = 3600;

const RECENT_TAG_LIMIT = 12;

interface TagsPageData {
  overview: TagsOverviewData;
  leaderboard: TopTagEntry[];
  recent: TagsRecentTag[];
}

const EMPTY_OVERVIEW: TagsOverviewData = {
  totalTags: 0,
  taggedPosts: 0,
  totalPostTagAssignments: 0,
  totalFollowers: 0,
  avgAssignmentsPerTag: 0,
  newTagsThisWeek: 0,
  tagSizeBuckets: buildSizeBuckets([]),
  topTagCoverage: { top10: 0, top50: 0, top100: 0 },
};

/**
 * Everything the /tags page shows above the fold, computed server-side so the
 * HTML contains real numbers and ~120 crawlable `/tag/…` links instead of an
 * empty client-side shell.
 *
 * Two aggregations + one find, all public-only (safe posts), never one query
 * per tag. On a database error the page still renders with honest empty states
 * instead of failing the build/render.
 */
async function getTagsPageData(): Promise<TagsPageData> {
  try {
    await dbConnect();

    const now = new Date();
    const startOfWeek = startOfLocalWeek(now);

    const [postFacets, tagTotalsRows, recentRows] = await Promise.all([
      Post.aggregate([
        { $match: SAFE_TAGGED_POSTS_MATCH },
        {
          $facet: {
            ...tagPostFacet(LEADERBOARD_LIMIT),
            totals: [
              {
                $group: {
                  _id: null,
                  posts: { $sum: 1 },
                  assignments: { $sum: { $size: "$tags" } },
                },
              },
            ],
          },
        },
      ] as any[]),
      Tag.aggregate([tagTotalsGroupStage(startOfWeek)]),
      Tag.find({}, { name: 1, type: 1, postsCount: 1, createdAt: 1 })
        .sort({ createdAt: -1 })
        .limit(RECENT_TAG_LIMIT)
        .lean(),
    ]);

    const facet = (postFacets[0] ?? {}) as Record<
      string,
      Array<Record<string, unknown>>
    >;
    const totalsRow = (facet.totals?.[0] ?? {}) as Record<string, unknown>;
    const tagTotals = (tagTotalsRows[0] ?? {}) as Record<string, unknown>;

    const totalTags = toCount(tagTotals.totalTags);
    const totalPostTagAssignments = toCount(totalsRow.assignments);
    const leaderboard = mapLeaderboardRows(facet.leaderboard ?? []);

    const recent: TagsRecentTag[] = (
      recentRows as Array<Record<string, unknown>>
    )
      .map((row) => ({
        name: typeof row.name === "string" ? row.name : "",
        type: normalizeTagType(row.type),
        postsCount: toCount(row.postsCount),
        createdAt:
          row.createdAt instanceof Date ? row.createdAt.toISOString() : undefined,
      }))
      .filter((tag) => tag.name.length > 0);

    return {
      overview: {
        totalTags,
        taggedPosts: toCount(totalsRow.posts),
        totalPostTagAssignments,
        totalFollowers: toCount(tagTotals.totalFollowers),
        avgAssignmentsPerTag:
          totalTags > 0
            ? Math.round((totalPostTagAssignments / totalTags) * 100) / 100
            : 0,
        newTagsThisWeek: toCount(tagTotals.newTagsThisWeek),
        tagSizeBuckets: buildSizeBuckets(facet.sizeBuckets ?? [], totalTags),
        topTagCoverage: computeTagCoverage(
          leaderboard.map((tag) => tag.postsCount),
        ),
      },
      leaderboard,
      recent,
    };
  } catch (error) {
    console.warn("Tag directory fetch failed for /tags:", error);
    return { overview: EMPTY_OVERVIEW, leaderboard: [], recent: [] };
  }
}

export default async function Tags() {
  const [pageData, listData] = await Promise.all([
    getTagsPageData(),
    getTagsListJsonLd(),
  ]);
  const jsonLd = generateCollectionPageJsonLd({
    name: `Tags | ${siteConfig.name}`,
    description: "Browse and discover content by tags on f0ck.org",
    url: `${getBaseUrl()}/tags`,
    items: listData.items,
    numberOfItems: listData.numberOfItems,
  });

  return (
    <>
      <JsonLdScript id="json-ld-tags" data={jsonLd} />
      <TagsPage
        overview={pageData.overview}
        leaderboard={pageData.leaderboard}
        recent={pageData.recent}
      />
    </>
  );
}
