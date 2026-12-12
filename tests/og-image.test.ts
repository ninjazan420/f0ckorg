import { describe, it, expect } from "vitest";
import {
  DEFAULT_OG_IMAGE_PATH,
  FALLBACK_VIDEO_MIME_TYPE,
  OG_CARD_HEIGHT,
  OG_CARD_WIDTH,
  absoluteImageUrl,
  extensionOf,
  isVideoMedia,
  isVideoMimeType,
  postOgImagePath,
  resolveVideoMimeType,
  selectPostOgImage,
} from "@/lib/og-image";

// Regression tests for the 7.0.0 dynamic-OG work (WS C):
//  - `og:video:type` used to be hardcoded to video/mp4 for every video post,
//    which broke inline playback for webm/mov uploads.
//  - every post shared the static /default-og.png; the per-post card must be
//    used for readable posts only (gated/unsafe previews must stay neutral).

describe("extensionOf", () => {
  it("strips query strings and hashes", () => {
    expect(extensionOf("/uploads/original/1_abc.mp4")).toBe("mp4");
    expect(extensionOf("https://f0ck.org/x/clip.WEBM?v=2")).toBe("webm");
    expect(extensionOf("/uploads/original/2_clip.mov#t=1")).toBe("mov");
  });

  it("returns an empty string for extensionless or non-string input", () => {
    expect(extensionOf("/api/posts/42/og")).toBe("");
    expect(extensionOf("")).toBe("");
    expect(extensionOf(undefined)).toBe("");
    expect(extensionOf(42)).toBe("");
  });
});

describe("resolveVideoMimeType", () => {
  it("maps known containers from the file URL", () => {
    expect(resolveVideoMimeType({ url: "/uploads/original/1.mp4" })).toBe(
      "video/mp4",
    );
    expect(resolveVideoMimeType({ url: "/uploads/original/1.webm" })).toBe(
      "video/webm",
    );
    expect(resolveVideoMimeType({ url: "/uploads/original/1.mov" })).toBe(
      "video/quicktime",
    );
    expect(resolveVideoMimeType({ url: "https://cdn/x/clip.m4v" })).toBe(
      "video/mp4",
    );
  });

  it("prefers meta.format over the URL and explicit MIME over both", () => {
    expect(
      resolveVideoMimeType({ url: "/uploads/original/1.mp4", format: "webm" }),
    ).toBe("video/webm");
    expect(
      resolveVideoMimeType({
        url: "/uploads/original/1.mp4",
        format: "webm",
        mimeType: "video/ogg",
      }),
    ).toBe("video/ogg");
  });

  it("falls back to video/mp4 when nothing is known", () => {
    expect(resolveVideoMimeType({})).toBe(FALLBACK_VIDEO_MIME_TYPE);
    expect(resolveVideoMimeType({ url: "/api/posts/1/og" })).toBe(
      FALLBACK_VIDEO_MIME_TYPE,
    );
    // a non-video explicit type must not leak into og:video:type
    expect(resolveVideoMimeType({ mimeType: "image/png" })).toBe(
      FALLBACK_VIDEO_MIME_TYPE,
    );
  });
});

describe("isVideoMimeType", () => {
  it("only accepts video/* strings", () => {
    expect(isVideoMimeType("video/mp4")).toBe(true);
    expect(isVideoMimeType(" VIDEO/WEBM ")).toBe(true);
    expect(isVideoMimeType("image/gif")).toBe(false);
    expect(isVideoMimeType(undefined)).toBe(false);
    expect(isVideoMimeType(7)).toBe(false);
  });
});

describe("isVideoMedia", () => {
  it("trusts the stored flag first", () => {
    expect(isVideoMedia({ declared: true })).toBe(true);
    expect(isVideoMedia({ declared: true, url: "/uploads/o/1.webp" })).toBe(true);
  });

  it("detects legacy video posts from the URL only", () => {
    expect(isVideoMedia({ url: "/uploads/original/1.mp4" })).toBe(true);
    expect(isVideoMedia({ url: "/uploads/original/1.webm" })).toBe(true);
    expect(isVideoMedia({ url: "/uploads/original/1.mov" })).toBe(true);
    expect(isVideoMedia({ mediaType: "video" })).toBe(true);
    expect(isVideoMedia({ format: "webm" })).toBe(true);
  });

  it("never classifies an image upload as a video", () => {
    expect(isVideoMedia({ url: "/uploads/original/1.webp" })).toBe(false);
    expect(isVideoMedia({ url: "/uploads/original/1.gif" })).toBe(false);
    expect(isVideoMedia({ format: "jpeg" })).toBe(false);
    expect(isVideoMedia(null)).toBe(false);
    expect(isVideoMedia(undefined)).toBe(false);
  });
});

describe("postOgImagePath", () => {
  it("builds the per-post card route", () => {
    expect(postOgImagePath(42)).toBe("/api/posts/42/og");
    expect(postOgImagePath("42")).toBe("/api/posts/42/og");
    expect(postOgImagePath(" 7 ")).toBe("/api/posts/7/og");
  });

  it("returns null when there is no usable id", () => {
    expect(postOgImagePath(null)).toBeNull();
    expect(postOgImagePath(undefined)).toBeNull();
    expect(postOgImagePath("")).toBeNull();
    expect(postOgImagePath("   ")).toBeNull();
  });
});

describe("selectPostOgImage", () => {
  it("uses the per-post card for readable posts", () => {
    const selection = selectPostOgImage({ postId: 12, readable: true });
    expect(selection.kind).toBe("post");
    expect(selection.path).toBe("/api/posts/12/og");
    expect(selection.width).toBe(OG_CARD_WIDTH);
    expect(selection.height).toBe(OG_CARD_HEIGHT);
  });

  it("uses the neutral default for gated posts", () => {
    expect(selectPostOgImage({ postId: 12, readable: false })).toEqual({
      kind: "default",
      path: DEFAULT_OG_IMAGE_PATH,
      width: OG_CARD_WIDTH,
      height: OG_CARD_HEIGHT,
    });
  });

  it("falls back to the default when the id is unusable", () => {
    expect(selectPostOgImage({ postId: null, readable: true }).path).toBe(
      DEFAULT_OG_IMAGE_PATH,
    );
  });
});

describe("absoluteImageUrl", () => {
  it("keeps absolute URLs and prefixes paths", () => {
    expect(absoluteImageUrl("https://cdn.example/x.png", "https://f0ck.org")).toBe(
      "https://cdn.example/x.png",
    );
    expect(absoluteImageUrl("/api/posts/1/og", "https://f0ck.org")).toBe(
      "https://f0ck.org/api/posts/1/og",
    );
    expect(absoluteImageUrl("api/posts/1/og", "https://f0ck.org/")).toBe(
      "https://f0ck.org/api/posts/1/og",
    );
  });
});
