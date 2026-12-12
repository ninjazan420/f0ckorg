import { notFound, redirect } from "next/navigation";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import { getCanonicalPostId, isObjectIdString } from "@/lib/post-id";
import { canReadRating, resolveContentAccess } from "@/lib/content-access";
import { commentAnchorFragment } from "@/lib/comment-permalink";

/**
 * Canonical single-comment permalink — `/comment/<id>`.
 *
 * Server-side only, no client JS: the comment is resolved against the same
 * public rules as `GET /api/comments`, then the request is redirected to
 * `/post/<canonicalPostId>#comment-<id>` (the anchor the post page already
 * renders and highlights). A comment whose post is gone falls back to the
 * comments list, `/comments#comment-<id>`.
 *
 * Unknown, non-public (pending/rejected) or forbidden comments — hidden
 * author, unreadable parent rating, malformed id — answer 404 instead of
 * leaking their existence.
 */
export const dynamic = "force-dynamic";

/** Mirror of the API defaults (`GET /api/comments`). */
const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showComments: true,
};

interface CommentPermalinkDoc {
  _id: unknown;
  status?: string | null;
  author?: {
    _id?: unknown;
    privacySettings?: {
      isProfilePrivate?: boolean;
      showComments?: boolean;
    } | null;
  } | null;
  post?: {
    id?: number | string | null;
    numericId?: number | string | null;
    contentRating?: string | null;
  } | null;
}

interface CommentPermalinkTarget {
  /** Canonical public post id, or null when the post is gone/unlinkable. */
  postId: string | null;
  commentId: string;
}

/**
 * Resolves a comment id to its redirect target, or null when the comment must
 * not be linked (missing, moderated away, hidden author, unreadable parent).
 */
async function resolveCommentPermalink(
  rawId: string,
): Promise<CommentPermalinkTarget | null> {
  const commentId = typeof rawId === "string" ? rawId.trim() : "";
  if (!isObjectIdString(commentId)) return null;

  try {
    await dbConnect();

    const found = await Comment.findById(commentId)
      .populate("author", "username privacySettings")
      .populate("post", "_id id numericId contentRating")
      .lean();

    if (!found) return null;
    const comment = found as unknown as CommentPermalinkDoc;

    const access = await resolveContentAccess();
    const isStaff =
      !!access.role && ["admin", "moderator"].includes(access.role);

    // Moderation state: pending/rejected comments have no public URL.
    if (!isStaff && comment.status !== "approved") return null;

    // Author privacy: same filter the comment API applies to listings.
    const authorId = comment.author?._id ? String(comment.author._id) : null;
    const isOwn = !!authorId && authorId === access.userId;
    if (!isStaff && !isOwn && comment.author) {
      const privacy = {
        ...DEFAULT_PRIVACY_SETTINGS,
        ...(comment.author.privacySettings || {}),
      };
      if (privacy.isProfilePrivate || !privacy.showComments) return null;
    }

    // Parent post rating gate. A comment on a post the caller may not read is
    // not addressable; unrated/deleted parents stay linkable (safe default).
    if (
      !isStaff &&
      comment.post &&
      !canReadRating(access, comment.post.contentRating)
    ) {
      return null;
    }

    return {
      postId: comment.post ? getCanonicalPostId(comment.post) : null,
      commentId,
    };
  } catch (error) {
    console.error("Error resolving the comment permalink:", error);
    return null;
  }
}

export default async function CommentPermalinkPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const target = await resolveCommentPermalink(id);

  if (!target) notFound();

  const fragment = commentAnchorFragment(target.commentId);

  // Post context first (same anchor the post page renders); the comments list
  // is the fallback when the parent post no longer exists.
  redirect(
    target.postId
      ? `/post/${target.postId}${fragment}`
      : `/comments${fragment}`,
  );
}
