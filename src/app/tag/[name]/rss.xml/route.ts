import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import { getCanonicalPostId } from "@/lib/post-id";
import {
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
} from "@/lib/content-access";
import { rssNotFound, rssResponse, rssServerError, rssXml, type RssItem } from "@/lib/rss";
import { absoluteUrl, getBaseUrl } from "@/app/metadata";
import { decodeTagSegment } from "@/lib/tag-relations";

export const dynamic = "force-dynamic";

const MAX_ITEMS = 50;

/**
 * Newest posts of one tag - the same public filter the tag page uses
 * (`src/app/tag/[name]/page.tsx`): posts carrying `tag.name` or `tag.id`, and
 * only ratings the caller may read. Unknown tags answer 404.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  try {
    const { name } = await params;
    // Path segments arrive percent-encoded for non-ASCII names.
    const tagName = decodeTagSegment(name);
    await dbConnect();

    const tag = await Tag.findOne({ $or: [{ name: tagName }, { id: tagName }] }).lean();
    if (!tag) return rssNotFound("Tag not found");

    const access = await resolveContentAccess(request);
    const posts = await Post.find({
      tags: { $in: [tag.name, tag.id] },
      contentRating: ratingsQueryFilter(readableRatings(access)),
    })
      .select({
        id: 1,
        numericId: 1,
        title: 1,
        tags: 1,
        thumbnailUrl: 1,
        imageUrl: 1,
        createdAt: 1,
        _id: 0,
      })
      .sort({ createdAt: -1 })
      .limit(MAX_ITEMS)
      .lean()
      .exec();

    const base = getBaseUrl();
    const tagUrl = `${base}/tag/${encodeURIComponent(tag.name)}`;

    const items: RssItem[] = posts
      .map((post): RssItem | null => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;

        const title = (post.title || "").trim() || `Post #${postId}`;
        const tags = Array.isArray(post.tags) ? post.tags.filter(Boolean) : [];

        return {
          title,
          link: `${base}/post/${postId}`,
          description: tags.length ? `${title}\n\nTags: ${tags.join(", ")}` : title,
          pubDate: post.createdAt,
          mediaUrl: absoluteUrl(post.thumbnailUrl || post.imageUrl),
        };
      })
      .filter((item): item is RssItem => item !== null);

    return rssResponse(
      rssXml({
        title: `${tag.name} posts | f0ck.org`,
        link: tagUrl,
        selfUrl: `${tagUrl}/rss.xml`,
        description: `Newest posts tagged ${tag.name} on f0ck.org`,
        items,
      }),
    );
  } catch (error) {
    console.error("Tag RSS feed error:", error);
    return rssServerError();
  }
}
