import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import Post from "@/models/Post";
import { getCanonicalPostId } from "@/lib/post-id";
import {
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
} from "@/lib/content-access";
import { toObjectIdList, userPostScopeMatch } from "@/lib/user-uploads";
import { rssNotFound, rssResponse, rssServerError, rssXml, type RssItem } from "@/lib/rss";
import { absoluteUrl, getBaseUrl } from "@/app/metadata";

export const dynamic = "force-dynamic";

const MAX_ITEMS = 50;

/**
 * A user's newest public uploads.
 *
 * Privacy flags (same semantics as `src/app/user/[username]/page.tsx`):
 * - `isProfilePrivate` → 404, the profile does not exist for the public,
 * - `showUploads: false` → an empty (but valid) feed,
 * - `allowSearchIndexing` is a crawler hint, not an access gate, so it does not
 *   hide the feed (the profile page is still served with `noindex`).
 *
 * Upload scope is the canonical one from `src/lib/user-uploads.ts`
 * (`author` OR `user.uploads` refs), and only ratings the caller may read are
 * included.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    const { username } = await params;
    await dbConnect();

    const safeUsername = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const user = await User.findOne({
      username: { $regex: new RegExp(`^${safeUsername}$`, "i") },
    })
      .select("username privacySettings uploads")
      .lean();

    if (!user) return rssNotFound("User not found");
    if (user.privacySettings?.isProfilePrivate === true) {
      return rssNotFound("Profile is private");
    }

    const base = getBaseUrl();
    const profileUrl = `${base}/user/${encodeURIComponent(user.username)}`;

    let items: RssItem[] = [];

    if (user.privacySettings?.showUploads !== false) {
      const access = await resolveContentAccess(request);
      const postScope = userPostScopeMatch(
        String(user._id),
        toObjectIdList(user.uploads),
      );

      const posts = await Post.find({
        ...postScope,
        contentRating: ratingsQueryFilter(readableRatings(access)),
        isAd: { $ne: true },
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

      items = posts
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
            author: user.username,
            mediaUrl: absoluteUrl(post.thumbnailUrl || post.imageUrl),
          };
        })
        .filter((item): item is RssItem => item !== null);
    }

    return rssResponse(
      rssXml({
        title: `${user.username} uploads | f0ck.org`,
        link: profileUrl,
        selfUrl: `${profileUrl}/rss.xml`,
        description: `Public uploads by ${user.username} on f0ck.org`,
        items,
      }),
    );
  } catch (error) {
    console.error("User RSS feed error:", error);
    return rssServerError();
  }
}
