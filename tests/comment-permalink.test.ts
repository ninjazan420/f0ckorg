import { describe, it, expect } from "vitest";
import {
  COMMENTS_LIST_PATH,
  buildCommentPermalink,
  buildCommentsDeepLink,
  commentAnchorFragment,
  commentAnchorId,
  commentRoutePath,
  hasCommentDeepLink,
  normalizeCommentId,
  normalizePermalinkPostId,
  parseCommentDeepLink,
  postCommentPath,
} from "@/lib/comment-permalink";

const COMMENT_ID = "66f1c0ffee1234567890abcd";
const POST_ID = "4242";

describe("normalizeCommentId", () => {
  it("accepts Mongo ObjectIds, numeric ids and ad tokens", () => {
    expect(normalizeCommentId(COMMENT_ID)).toBe(COMMENT_ID);
    expect(normalizeCommentId(" 123 ")).toBe("123");
    expect(normalizeCommentId("ad-token_1")).toBe("ad-token_1");
    expect(normalizeCommentId(7)).toBe("7");
  });

  it("rejects values that cannot be a path segment", () => {
    expect(normalizeCommentId("")).toBeNull();
    expect(normalizeCommentId("   ")).toBeNull();
    expect(normalizeCommentId("foo/bar")).toBeNull();
    expect(normalizeCommentId("a b")).toBeNull();
    expect(normalizeCommentId("//evil.example")).toBeNull();
    expect(normalizeCommentId("x".repeat(65))).toBeNull();
    expect(normalizeCommentId(null)).toBeNull();
    expect(normalizeCommentId(undefined)).toBeNull();
    expect(normalizeCommentId({ id: COMMENT_ID })).toBeNull();
    expect(normalizeCommentId(NaN)).toBeNull();
  });
});

describe("normalizePermalinkPostId", () => {
  it("accepts numeric ids, numeric strings and ad tokens", () => {
    expect(normalizePermalinkPostId(4242)).toBe("4242");
    expect(normalizePermalinkPostId("04242")).toBe("04242");
    expect(normalizePermalinkPostId("opaque-token")).toBe("opaque-token");
  });

  it("rejects unsafe values", () => {
    expect(normalizePermalinkPostId("")).toBeNull();
    expect(normalizePermalinkPostId("../etc/passwd")).toBeNull();
    expect(normalizePermalinkPostId("..")).toBeNull();
    expect(normalizePermalinkPostId("https://evil.example")).toBeNull();
    expect(normalizePermalinkPostId(undefined)).toBeNull();
    expect(normalizePermalinkPostId({})).toBeNull();
  });
});

describe("commentAnchorId / commentAnchorFragment", () => {
  it("builds the DOM id and fragment used by the post page", () => {
    expect(commentAnchorId(COMMENT_ID)).toBe(`comment-${COMMENT_ID}`);
    expect(commentAnchorFragment(COMMENT_ID)).toBe(`#comment-${COMMENT_ID}`);
  });

  it("returns empty strings without a usable comment id", () => {
    expect(commentAnchorId("")).toBe("");
    expect(commentAnchorFragment(null)).toBe("");
  });
});

describe("commentRoutePath", () => {
  it("builds the canonical single-comment route", () => {
    expect(commentRoutePath(COMMENT_ID)).toBe(`/comment/${COMMENT_ID}`);
  });

  it("is null for unusable ids", () => {
    expect(commentRoutePath("")).toBeNull();
    expect(commentRoutePath(undefined)).toBeNull();
    expect(commentRoutePath("no spaces")).toBeNull();
  });
});

describe("postCommentPath", () => {
  it("builds the in-context anchor", () => {
    expect(postCommentPath({ postId: POST_ID, commentId: COMMENT_ID })).toBe(
      `/post/${POST_ID}#comment-${COMMENT_ID}`,
    );
  });

  it("falls back to the bare post path without a comment id", () => {
    expect(postCommentPath({ postId: POST_ID })).toBe(`/post/${POST_ID}`);
    expect(postCommentPath({ postId: 4242, commentId: "" })).toBe("/post/4242");
  });

  it("is null when the post id is missing or unusable", () => {
    expect(postCommentPath({ commentId: COMMENT_ID })).toBeNull();
    expect(postCommentPath({ postId: "../x", commentId: COMMENT_ID })).toBeNull();
  });
});

describe("buildCommentPermalink", () => {
  it("prefers the canonical /comment route", () => {
    expect(
      buildCommentPermalink({ postId: POST_ID, commentId: COMMENT_ID }),
    ).toBe(`/comment/${COMMENT_ID}`);
    // The comment route does not depend on the post id.
    expect(buildCommentPermalink({ commentId: COMMENT_ID })).toBe(
      `/comment/${COMMENT_ID}`,
    );
  });

  it("falls back to the post anchor when the comment id is unusable", () => {
    expect(buildCommentPermalink({ postId: POST_ID })).toBe(`/post/${POST_ID}`);
    expect(buildCommentPermalink({ postId: POST_ID, commentId: "a/b" })).toBe(
      `/post/${POST_ID}`,
    );
  });

  it("falls back to the comments list when nothing is usable", () => {
    expect(buildCommentPermalink({})).toBe(COMMENTS_LIST_PATH);
    expect(buildCommentPermalink({ postId: "", commentId: "" })).toBe(
      "/comments",
    );
  });
});

describe("parseCommentDeepLink", () => {
  it("reads ?comment= and ?post=", () => {
    const link = parseCommentDeepLink(
      new URLSearchParams({ comment: COMMENT_ID, post: POST_ID }),
    );
    expect(link).toEqual({ commentId: COMMENT_ID, postId: POST_ID });
    expect(hasCommentDeepLink(link)).toBe(true);
  });

  it("drops invalid values instead of passing them through", () => {
    expect(
      parseCommentDeepLink(
        new URLSearchParams({ comment: "not a valid id", post: "a/b" }),
      ),
    ).toEqual({ commentId: null, postId: null });
  });

  it("handles a missing search-params object", () => {
    expect(parseCommentDeepLink(undefined)).toEqual({
      commentId: null,
      postId: null,
    });
    expect(hasCommentDeepLink(parseCommentDeepLink(null))).toBe(false);
  });
});

describe("buildCommentsDeepLink", () => {
  it("round-trips through the parser", () => {
    const path = buildCommentsDeepLink({
      commentId: COMMENT_ID,
      postId: POST_ID,
    });
    expect(path).toBe(`/comments?comment=${COMMENT_ID}&post=${POST_ID}`);

    const parsed = parseCommentDeepLink(
      new URLSearchParams(path.split("?")[1]),
    );
    expect(parsed).toEqual({ commentId: COMMENT_ID, postId: POST_ID });
  });

  it("keeps a single deep link param", () => {
    expect(buildCommentsDeepLink({ commentId: COMMENT_ID })).toBe(
      `/comments?comment=${COMMENT_ID}`,
    );
    expect(buildCommentsDeepLink({ postId: POST_ID })).toBe(
      `/comments?post=${POST_ID}`,
    );
  });

  it("collapses to the plain list without params", () => {
    expect(buildCommentsDeepLink({})).toBe("/comments");
    expect(buildCommentsDeepLink({ commentId: "bad id" })).toBe("/comments");
  });
});
