/**
 * Canonical comment permalink helpers.
 *
 * A comment can be addressed in three places, and every link builder in the
 * app has to agree on the same shapes:
 *
 *   1. `/comment/<id>`           — canonical permalink, resolved by the
 *                                  server route and redirected to the post.
 *   2. `/post/<postId>#comment-<id>` — the in-context anchor used by the post
 *                                  page, notifications, push and RSS.
 *   3. `/comments?comment=<id>`  — the comments list, which pins the comment
 *                                  above the normal, paginated list.
 *
 * Every value that ends up in a URL is validated here first: ids are dropped
 * instead of escaped, so a poisoned value degrades to the safe fallback
 * (`/comments`) rather than producing an external or malformed link.
 */

/** Route segment charset: Mongo ObjectIds (hex), numeric ids, ad tokens. */
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Fallback when neither a comment nor a post id is usable. */
export const COMMENTS_LIST_PATH = "/comments";

/**
 * Normalizes a comment id for use in a path segment or an anchor.
 * Returns null for anything that is not a plain, URL-safe id.
 */
export function normalizeCommentId(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!SEGMENT_PATTERN.test(trimmed)) return null;
  if (trimmed === "." || trimmed === "..") return null;
  return trimmed;
}

/**
 * Normalizes a post route id. Accepts the numeric `id`, the legacy
 * `numericId`, a Mongo ObjectId or an opaque ad token — all of them are safe
 * path segments; everything else is rejected.
 */
export function normalizePermalinkPostId(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!SEGMENT_PATTERN.test(trimmed)) return null;
  if (trimmed === "." || trimmed === "..") return null;
  return trimmed;
}

/** The DOM id of a rendered comment (`#comment-<id>` without the `#`). */
export function commentAnchorId(commentId: unknown): string | null {
  const id = normalizeCommentId(commentId);
  return id ? `comment-${id}` : "";
}

/** The `#comment-<id>` fragment, or an empty string without a usable id. */
export function commentAnchorFragment(commentId: unknown): string {
  const anchor = commentAnchorId(commentId);
  return anchor ? `#${anchor}` : "";
}

/**
 * `/comment/<id>` — the canonical single-comment route. The page itself is
 * server-side only: it resolves the comment and redirects to the post anchor.
 */
export function commentRoutePath(commentId: unknown): string | null {
  const id = normalizeCommentId(commentId);
  return id ? `/comment/${id}` : null;
}

/**
 * `/post/<postId>#comment-<commentId>` — the comment in its post context.
 * Returns null when the post id is missing or unusable.
 */
export function postCommentPath(input: {
  postId?: unknown;
  commentId?: unknown;
}): string | null {
  const postId = normalizePermalinkPostId(input.postId);
  if (!postId) return null;
  return `/post/${postId}${commentAnchorFragment(input.commentId)}`;
}

/**
 * The shareable comment permalink.
 *
 * Order: canonical `/comment/<id>` → post anchor → comments list. The post
 * anchor is only reached when the comment id is unusable, which keeps a link
 * to a deleted/legacy comment pointing at something valid.
 */
export function buildCommentPermalink(input: {
  postId?: unknown;
  commentId?: unknown;
}): string {
  return (
    commentRoutePath(input.commentId) ??
    postCommentPath(input) ??
    COMMENTS_LIST_PATH
  );
}

/** Anything with `get()` — `URLSearchParams`, `ReadonlyURLSearchParams`. */
export interface SearchParamsLike {
  get(name: string): string | null;
}

export interface CommentDeepLink {
  /** `?comment=<id>` — a single comment pinned above the list. */
  commentId: string | null;
  /** `?post=<id>` — the comments of one post. */
  postId: string | null;
}

/** Parses the `/comments` deep-link params, dropping invalid values. */
export function parseCommentDeepLink(
  params: SearchParamsLike | null | undefined,
): CommentDeepLink {
  if (!params || typeof params.get !== "function") {
    return { commentId: null, postId: null };
  }

  const read = (key: string): string | null => {
    try {
      return params.get(key);
    } catch (error) {
      console.warn(`Could not read the "${key}" query parameter:`, error);
      return null;
    }
  };

  return {
    commentId: normalizeCommentId(read("comment")),
    postId: normalizePermalinkPostId(read("post")),
  };
}

/** True when at least one deep-link param survived validation. */
export function hasCommentDeepLink(link: CommentDeepLink): boolean {
  return Boolean(link.commentId || link.postId);
}

/**
 * `/comments?comment=…&post=…` — round-trips exactly what
 * `parseCommentDeepLink()` accepts, and collapses to `/comments` when empty.
 */
export function buildCommentsDeepLink(input: {
  commentId?: unknown;
  postId?: unknown;
}): string {
  const params = new URLSearchParams();
  const commentId = normalizeCommentId(input.commentId);
  const postId = normalizePermalinkPostId(input.postId);

  if (commentId) params.set("comment", commentId);
  if (postId) params.set("post", postId);

  const query = params.toString();
  return query ? `${COMMENTS_LIST_PATH}?${query}` : COMMENTS_LIST_PATH;
}
