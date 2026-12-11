import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import { getCanonicalPostId } from "@/lib/post-id";
import {
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
} from "@/lib/content-access";
import { rssResponse, rssServerError, rssXml, type RssItem } from "@/lib/rss";
import { absoluteUrl, getBaseUrl } from "@/app/metadata";

export const dynamic = "force-dynamic";

/** Feed cap - same 50 items the blog feed uses. */
const MAX_ITEMS = 50;

/**
 * Newest publicly readable posts.
 *
 * Same rules as the `/posts` list (`src/app/posts/page.tsx`):
 * - only ratings the caller may read (safe + sketchy anonymous, + unsafe with
 *   a session/API key),
 * - no ad posts,
 * - no uploads of private profiles or profiles that hide their uploads.
 * Newest first, capped at MAX_ITEMS.
 */
export async function GET(request: Request) {
  try {
    await dbConnect();

    const access = await resolveContentAccess(request);
    const readable = ratingsQueryFilter(readableRatings(access));

    const hiddenAuthors = await User.find({
      $or: [
        { "privacySettings.isProfilePrivate": true },
        { "privacySettings.showUploads": false },
      ],
    })
      .select("_id")
      .lean()
      .exec();

    const hiddenAuthorIds = hiddenAuthors
      .map((user) => user._id)
      .filter(Boolean);

    const query: Record<string, unknown> = {
      contentRating: readable,
      isAd: { $ne: true },
    };
    if (hiddenAuthorIds.length > 0) {
      query.author = { $nin: hiddenAuthorIds };
    }

    const posts = await Post.find(query)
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

    const items: RssItem[] = posts
      .map((post): RssItem | null => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;

        const title = (post.title || "").trim() || `Post #${postId}`;
        const tags = Array.isArray(post.tags) ? post.tags.filter(Boolean) : [];
        const mediaUrl = absoluteUrl(post.thumbnailUrl || post.imageUrl);

        return {
          title,
          link: `${base}/post/${postId}`,
          description: tags.length ? `${title}\n\nTags: ${tags.join(", ")}` : title,
          pubDate: post.createdAt,
          mediaUrl,
        };
      })
      .filter((item): item is RssItem => item !== null);

    return rssResponse(
      rssXml({
        title: "f0ck.org Posts",
        link: `${base}/posts`,
        selfUrl: `${base}/posts/rss.xml`,
        description: "Newest public posts on f0ck.org",
        items,
      }),
    );
  } catch (error) {
    console.error("Posts RSS feed error:", error);
    return rssServerError();
  }
}
