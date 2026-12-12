import { beforeEach, describe, expect, it } from "vitest";
import {
  absoluteMediaUrl,
  mediaTypeOfPost,
  postEmbeddingMediaUrl,
} from "@/lib/embeddings";

describe("postEmbeddingMediaUrl", () => {
  beforeEach(() => {
    process.env.PUBLIC_URL = "https://f0ck.org";
  });

  it("uses the thumbnail for image posts", () => {
    expect(
      postEmbeddingMediaUrl({
        imageUrl: "/uploads/original/a.jpg",
        thumbnailUrl: "/uploads/thumbnails/t.jpg",
      }),
    ).toBe("https://f0ck.org/uploads/thumbnails/t.jpg");
  });

  it("falls back to the original when there is no thumbnail", () => {
    expect(
      postEmbeddingMediaUrl({
        imageUrl: "/uploads/original/a.jpg",
      }),
    ).toBe("https://f0ck.org/uploads/original/a.jpg");
  });

  it("uses the poster for video posts", () => {
    expect(
      postEmbeddingMediaUrl({
        imageUrl: "/uploads/original/a.mp4",
        thumbnailUrl: "/uploads/thumbnails/t.jpg",
        meta: { isVideo: true },
      }),
    ).toBe("https://f0ck.org/uploads/thumbnails/t.jpg");
  });

  it("falls back to the image when a video has no thumbnail", () => {
    expect(
      postEmbeddingMediaUrl({
        imageUrl: "/uploads/original/a.mp4",
        meta: { isVideo: true },
      }),
    ).toBe("https://f0ck.org/uploads/original/a.mp4");
  });

  it("keeps absolute URLs untouched", () => {
    expect(
      postEmbeddingMediaUrl({
        imageUrl: "https://cdn.example/a.png",
      }),
    ).toBe("https://cdn.example/a.png");
  });

  it("returns null without a usable path", () => {
    expect(postEmbeddingMediaUrl({ imageUrl: "//evil.example/a.png" })).toBeNull();
    expect(postEmbeddingMediaUrl({ imageUrl: "" })).toBeNull();
  });
});

describe("absoluteMediaUrl", () => {
  it("requires a base URL for relative paths", () => {
    expect(absoluteMediaUrl("/uploads/a.jpg", null)).toBeNull();
    expect(absoluteMediaUrl("/uploads/a.jpg", "https://f0ck.org")).toBe(
      "https://f0ck.org/uploads/a.jpg",
    );
  });
});

describe("mediaTypeOfPost", () => {
  it("labels video, gif and image", () => {
    expect(mediaTypeOfPost({ meta: { isVideo: true } })).toBe("video");
    expect(mediaTypeOfPost({ meta: { format: "gif" } })).toBe("gif");
    expect(mediaTypeOfPost({ meta: { format: "jpeg" } })).toBe("image");
  });
});
