import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import User from "@/models/User";
import { getCanonicalPostId } from "@/lib/post-id";
import { RESTRICTED_RATINGS } from "@/lib/content-access";
import { rssResponse, rssServerError, rssXml, type RssItem } from "@/lib/rss";
import { getBaseUrl } from "@/app/metadata";

export const dynamic = "force-dynamic";

const MAX_ITEMS = 50;
/** Descriptions are bounded so one huge comment cannot bloat the feed. */
const MAX_DESCRIPTION_LENGTH = 2000;

interface CommentRow {
  _id: unknown;
  content?: string;
  createdAt?: Date;
  author?: { username?: string } | null;
  post?: { id?: number; numericId?: number; title?: string } | null;
}

function truncate(value: string): string {
  if (value.length <= MAX_DESCRIPTION_LENGTH) return value;
  return `${value.slice(0, MAX_DESCRIPTION_LENGTH)}...`;
}

/**
 * Newest approved comments on safe posts.
 *
 * Same public rules as `/comments` (`src/app/comments/page.tsx`):
 * - only `status: "approved"`,
 * - authors with a private profile or hidden comments excluded,
 * - the parent post must exist and must not be `sketchy`/`unsafe`
 *   (missing rating = legacy post = safe).
 */
export async function GET() {
  try {
    await dbConnect();

    const hiddenAuthors = await User.find({
      $or: [
        { "privacySettings.isProfilePrivate": true },
        { "privacySettings.showComments": false },
      ],
    })
      .select("_id")
      .lean()
      .exec();

    const match: Record<string, unknown> = { status: "approved" };
    if (hiddenAuthors.length > 0) {
      match.author = { $nin: hiddenAuthors.map((user) => user._id) };
    }

    const restricted = [...RESTRICTED_RATINGS];

    const newest = await Comment.aggregate<{ _id: unknown }>([
      { $match: match },
      {
        $lookup: {
          from: "posts",
          localField: "post",
          foreignField: "_id",
          as: "parentPost",
        },
      },
      // Inner unwind: comments whose post was deleted are skipped - the feed
      // only lists comments that actually sit on a post.
      { $unwind: "$parentPost" },
      { $match: { "parentPost.contentRating": { $not: { $in: restricted } } } },
      { $sort: { createdAt: -1 } },
      { $limit: MAX_ITEMS },
      { $project: { _id: 1 } },
    ]);

    const base = getBaseUrl();
    const feedUrl = `${base}/comments/rss.xml`;

    if (newest.length === 0) {
      return rssResponse(
        rssXml({
          title: "f0ck.org Comments",
          link: `${base}/comments`,
          selfUrl: feedUrl,
          description: "Newest approved comments on f0ck.org",
          items: [],
        }),
      );
    }

    const comments = (await Comment.find({
      _id: { $in: newest.map((comment) => comment._id) },
    })
      .sort({ createdAt: -1 })
      .populate("author", "username")
      .populate({ path: "post", select: "id numericId title" })
      .lean()) as unknown as CommentRow[];

    const items: RssItem[] = comments.map((comment) => {
      const commentId = String(comment._id);
      const postId = getCanonicalPostId(comment.post);
      const postTitle = (comment.post?.title || "").trim();
      const content = (comment.content || "").trim();

      return {
        title: postTitle ? `Comment on ${postTitle}` : "Comment",
        link: postId
          ? `${base}/post/${postId}#comment-${commentId}`
          : `${base}/comments#comment-${commentId}`,
        description: truncate(content),
        pubDate: comment.createdAt ?? new Date(0),
        author: comment.author?.username,
      };
    });

    return rssResponse(
      rssXml({
        title: "f0ck.org Comments",
        link: `${base}/comments`,
        selfUrl: feedUrl,
        description: "Newest approved comments on f0ck.org",
        items,
      }),
    );
  } catch (error) {
    console.error("Comments RSS feed error:", error);
    return rssServerError();
  }
}
