import { describe, it, expect } from "vitest";
import {
  deriveIsAnimated,
  likeActivityLabel,
  mediaKindEmoji,
  resolvePostMediaKind,
  uploadActivityLabel,
  type PostMediaKind,
} from "@/lib/media-utils";

// Regression tests for the media-type matrix the account activity feed
// renders. LIVE-Befund: videos and GIFs were labelled "You uploaded an
// image" because `post.type` never carried a real value.

describe("resolvePostMediaKind", () => {
  it("classifies video posts (meta.isVideo / mediaType / type)", () => {
    expect(resolvePostMediaKind({ meta: { isVideo: true, format: "mp4" } })).toBe(
      "video",
    );
    expect(resolvePostMediaKind({ mediaType: "video" })).toBe("video");
    expect(resolvePostMediaKind({ type: "video" })).toBe("video");
    expect(
      resolvePostMediaKind({
        meta: { isVideo: true },
        // a video is never a GIF, even when the animation flag is set
        isAnimated: true,
        mediaType: "gif",
      }),
    ).toBe("video");
  });

  it("classifies gif posts via the animation flag or animated formats", () => {
    expect(resolvePostMediaKind({ isAnimated: true })).toBe("gif");
    expect(resolvePostMediaKind({ meta: { isAnimated: true } })).toBe("gif");
    expect(resolvePostMediaKind({ meta: { format: "gif" } })).toBe("gif");
    expect(resolvePostMediaKind({ meta: { format: "apng" } })).toBe("gif");
    expect(resolvePostMediaKind({ mediaType: "gif" })).toBe("gif");
    expect(resolvePostMediaKind({ type: "gif" })).toBe("gif");
    expect(
      resolvePostMediaKind({ imageUrl: "/uploads/original/1_abc.gif" }),
    ).toBe("gif");
  });

  it("does NOT call a static webp a gif (webp is the normal image output)", () => {
    // jpeg/png uploads are converted to webp — a webp format alone says
    // nothing about animation. Only an explicit flag lifts it to gif.
    expect(resolvePostMediaKind({ meta: { format: "webp" } })).toBe("image");
    expect(
      resolvePostMediaKind({ imageUrl: "/uploads/original/1_abc.webp" }),
    ).toBe("image");
    // animated webp on the other hand DOES carry the flag
    expect(
      resolvePostMediaKind({ meta: { format: "webp", isAnimated: true } }),
    ).toBe("gif");
  });

  it("falls back to image for plain and unknown posts", () => {
    expect(resolvePostMediaKind({})).toBe("image");
    expect(resolvePostMediaKind(null)).toBe("image");
    expect(resolvePostMediaKind(undefined)).toBe("image");
    expect(resolvePostMediaKind({ meta: { format: "jpeg" } })).toBe("image");
    expect(resolvePostMediaKind({ imageUrl: "/uploads/original/1.jpg" })).toBe(
      "image",
    );
  });
});

describe("deriveIsAnimated stays the single animation source", () => {
  it("prefers the explicit backend flag", () => {
    expect(deriveIsAnimated({ isAnimated: false, imageUrl: "x.gif" })).toBe(
      false,
    );
    expect(deriveIsAnimated({ isAnimated: true })).toBe(true);
  });
});

describe("activity labels", () => {
  const cases: Array<[PostMediaKind, string, string]> = [
    ["video", "You uploaded a video", "You liked a video"],
    ["gif", "You uploaded a GIF", "You liked a GIF"],
    ["image", "You uploaded an image", "You liked an image"],
  ];

  it.each(cases)("maps %s to upload/like copy", (kind, upload, like) => {
    expect(uploadActivityLabel(kind)).toBe(upload);
    expect(likeActivityLabel(kind)).toBe(like);
  });

  it("gives every kind a distinct emoji", () => {
    const emojis = new Set(
      (["image", "gif", "video"] as PostMediaKind[]).map(mediaKindEmoji),
    );
    expect(emojis.size).toBe(3);
  });
});
