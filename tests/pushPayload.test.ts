import { describe, it, expect } from "vitest";
import {
  PUSH_FALLBACK_URL,
  PUSH_ICON,
  buildPushPayload,
  buildPushUrl,
  previewNotificationText,
} from "@/lib/pushPayload";

describe("previewNotificationText", () => {
  it("collapses whitespace and keeps short text", () => {
    expect(previewNotificationText("  hello \n  world  ")).toBe("hello world");
    expect(previewNotificationText("short")).toBe("short");
  });

  it("truncates to ~100 characters with an ellipsis", () => {
    const long = "x".repeat(250);
    const preview = previewNotificationText(long);

    expect(preview).toHaveLength(100);
    expect(preview.endsWith("…")).toBe(true);
    expect(preview.slice(0, 99)).toBe("x".repeat(99));
  });

  it("returns an empty string for anything that is not a string", () => {
    expect(previewNotificationText(undefined)).toBe("");
    expect(previewNotificationText(42)).toBe("");
    expect(previewNotificationText({ text: "hi" })).toBe("");
  });
});

describe("buildPushUrl", () => {
  it("links comment/reply/mention to the comment anchor", () => {
    expect(
      buildPushUrl({
        type: "comment",
        data: { postId: "abc123", commentId: "c1" },
      }),
    ).toBe("/post/abc123#comment-c1");

    expect(
      buildPushUrl({ type: "reply", data: { postId: "abc123", commentId: "c1" } }),
    ).toBe("/post/abc123#comment-c1");

    expect(
      buildPushUrl({ type: "mention", data: { postId: "abc123", commentId: "c1" } }),
    ).toBe("/post/abc123#comment-c1");
  });

  it("falls back to the plain post when the comment id is missing", () => {
    expect(buildPushUrl({ type: "like", data: { postId: "abc123" } })).toBe("/post/abc123");
    expect(buildPushUrl({ type: "comment", data: { postId: "abc123" } })).toBe("/post/abc123");
  });

  it("links follows, DMs and tag updates", () => {
    expect(
      buildPushUrl({ type: "follow", data: { followerUsername: "alice" } }),
    ).toBe("/user/alice");
    expect(
      buildPushUrl({ type: "follow", data: { actorUsername: "alice" } }),
    ).toBe("/user/alice");
    expect(
      buildPushUrl({ type: "dm", data: { conversationId: "64b0f1c2a3b4c5d6e7f80901" } }),
    ).toBe("/messages?c=64b0f1c2a3b4c5d6e7f80901");
    expect(buildPushUrl({ type: "tagUpdate", data: { postId: "abc123" } })).toBe(
      "/post/abc123",
    );
  });

  it("falls back to /notifications when there is no usable target", () => {
    expect(buildPushUrl({ type: "comment" })).toBe(PUSH_FALLBACK_URL);
    expect(buildPushUrl({ type: "comment", data: {} })).toBe(PUSH_FALLBACK_URL);
    expect(buildPushUrl({ type: "follow", data: {} })).toBe(PUSH_FALLBACK_URL);
    expect(buildPushUrl({ type: "dm", data: {} })).toBe(PUSH_FALLBACK_URL);
    expect(buildPushUrl({ type: "tagUpdate", data: {} })).toBe(PUSH_FALLBACK_URL);
  });

  it("never builds an open redirect out of a poisoned data field", () => {
    // Absolute URLs, protocol-relative URLs and traversal must not survive.
    expect(
      buildPushUrl({ type: "like", data: { postId: "https://evil.example/x" } }),
    ).toBe(PUSH_FALLBACK_URL);
    expect(
      buildPushUrl({ type: "like", data: { postId: "//evil.example" } }),
    ).toBe(PUSH_FALLBACK_URL);
    expect(
      buildPushUrl({ type: "like", data: { postId: "../../etc/passwd" } }),
    ).toBe(PUSH_FALLBACK_URL);
    expect(
      buildPushUrl({ type: "follow", data: { followerUsername: "../../admin" } }),
    ).toBe(PUSH_FALLBACK_URL);
    expect(
      buildPushUrl({ type: "comment", data: { postId: "abc123", commentId: "#x" } }),
    ).toBe("/post/abc123");
  });

  it("accepts numeric ids", () => {
    expect(buildPushUrl({ type: "tagUpdate", data: { postId: 42 } })).toBe("/post/42");
  });
});

describe("buildPushPayload", () => {
  it("builds a reply notification", () => {
    const payload = buildPushPayload({
      type: "reply",
      content: "Someone replied to your comment",
      data: {
        postId: "abc123",
        commentId: "c1",
        commentContent: "totally agree with you",
        actorName: "alice",
        actorUsername: "alice",
      },
    });

    expect(payload.title).toBe("New reply from alice");
    expect(payload.body).toBe("totally agree with you");
    expect(payload.icon).toBe(PUSH_ICON);
    expect(payload.badge).toBe(PUSH_ICON);
    expect(payload.url).toBe("/post/abc123#comment-c1");
    expect(payload.tag).toBe("f0ck:reply:c1");
  });

  it("builds a DM notification with the thread link", () => {
    const payload = buildPushPayload({
      type: "dm",
      content: "You received a new message",
      data: {
        conversationId: "conv1",
        messageId: "msg1",
        messagePreview: "hey there",
        actorName: "bob",
      },
    });

    expect(payload.title).toBe("New message from bob");
    expect(payload.body).toBe("hey there");
    expect(payload.url).toBe("/messages?c=conv1");
  });

  it("builds a follow notification", () => {
    const payload = buildPushPayload({
      type: "follow",
      content: "Someone started following you",
      data: { actorName: "carol", followerUsername: "carol" },
    });

    expect(payload.title).toBe("New follower from carol");
    expect(payload.body).toBe("@carol started following you");
    expect(payload.url).toBe("/user/carol");
  });

  it("builds a like notification without an actor name", () => {
    const payload = buildPushPayload({
      type: "like",
      content: "Someone liked your post",
      data: { postId: "abc123" },
    });

    expect(payload.title).toBe("New like");
    expect(payload.body).toBe("Someone liked your post");
    expect(payload.url).toBe("/post/abc123");
  });

  it("builds a tag-update notification", () => {
    const payload = buildPushPayload({
      type: "tagUpdate",
      content: 'New post in tag "cats"',
      data: { postId: "abc123", tagNames: ["cats"] },
    });

    expect(payload.title).toBe("New post in your tags");
    expect(payload.url).toBe("/post/abc123");
    expect(payload.tag).toBe("f0ck:tagUpdate:abc123");
  });

  it("uses the stored content for system notifications", () => {
    const payload = buildPushPayload({
      type: "system",
      content: "A comment has been reported",
    });

    expect(payload.title).toBe("A comment has been reported");
    expect(payload.body).toBe("");
    expect(payload.url).toBe(PUSH_FALLBACK_URL);
  });

  it("never leaks more than a ~100 character preview", () => {
    const payload = buildPushPayload({
      type: "comment",
      content: "Someone commented on your post",
      data: {
        postId: "abc123",
        commentId: "c1",
        commentContent: "y".repeat(400),
        actorName: "dave",
      },
    });

    expect(payload.body).toHaveLength(100);
    expect(payload.body.endsWith("…")).toBe(true);
  });

  it("always produces an internal url", () => {
    const payload = buildPushPayload({
      type: "like",
      data: { postId: "javascript:alert(1)" },
    });

    expect(payload.url.startsWith("/")).toBe(true);
    expect(payload.url.startsWith("//")).toBe(false);
  });
});
