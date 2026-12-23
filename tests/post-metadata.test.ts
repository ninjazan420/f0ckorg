import { describe, it, expect } from "vitest";
import { generatePostMetadata } from "@/app/metadata";

// Proves the tag *shape* the post page / embed surfaces emit for link
// previews. Next maps `openGraph.videos[]` to `og:video`,
// `og:video:secure_url`, `og:video:type` (+ width/height), so asserting the
// object is equivalent to asserting the meta tags.

/** Next's `Metadata["openGraph"]` union is not discriminated in types. */
interface OgShape {
  type?: string;
  images?: Array<Record<string, unknown>>;
  videos?: Array<Record<string, unknown>>;
}

function og(metadata: ReturnType<typeof generatePostMetadata>): OgShape {
  return (metadata.openGraph ?? {}) as unknown as OgShape;
}

function videoEntry(metadata: ReturnType<typeof generatePostMetadata>) {
  const openGraph = og(metadata);
  if (openGraph.type !== "video.other") return null;
  return openGraph.videos?.[0] ?? null;
}

describe("generatePostMetadata — video previews", () => {
  const base = {
    title: "Amazing clip",
    postId: 42,
    isVideo: true,
    contentRating: "safe",
    imageUrl: "https://f0ck.org/uploads/thumbnails/42_poster.jpg",
    videoUrl: "https://f0ck.org/uploads/original/42_clip.webm",
    videoFormat: "webm",
    videoWidth: 1920,
    videoHeight: 1080,
  };

  it("emits a complete og:video set with the real container type", () => {
    const entry = videoEntry(generatePostMetadata(base));
    expect(entry).toEqual({
      url: "https://f0ck.org/uploads/original/42_clip.webm",
      secureUrl: "https://f0ck.org/uploads/original/42_clip.webm",
      type: "video/webm",
      width: 1920,
      height: 1080,
    });
  });

  it("keeps og:type=video.other and uses the poster as og:image", () => {
    const metadata = generatePostMetadata(base);
    expect(og(metadata).type).toBe("video.other");
    // Poster size is not stored by the upload pipeline → no declared
    // width/height (a wrong size would letterbox the preview).
    expect(og(metadata).images).toEqual([
      {
        url: "https://f0ck.org/uploads/thumbnails/42_poster.jpg",
        alt: "Amazing clip",
      },
    ]);
    expect(metadata.twitter?.images).toEqual([
      "https://f0ck.org/uploads/thumbnails/42_poster.jpg",
    ]);
  });

  it("declares poster dimensions only when the caller knows them", () => {
    const metadata = generatePostMetadata({
      ...base,
      imageWidth: 640,
      imageHeight: 360,
    });
    expect(og(metadata).images?.[0]).toEqual({
      url: "https://f0ck.org/uploads/thumbnails/42_poster.jpg",
      width: 640,
      height: 360,
      alt: "Amazing clip",
    });
  });

  it("falls back to video/mp4 when the format is unknown", () => {
    const entry = videoEntry(
      generatePostMetadata({
        ...base,
        videoFormat: undefined,
        videoUrl: "https://f0ck.org/api/posts/42/media",
      }),
    );
    expect(entry?.type).toBe("video/mp4");
  });

  it("omits video width/height when the upload stored none", () => {
    const entry = videoEntry(
      generatePostMetadata({
        ...base,
        videoWidth: 0,
        videoHeight: 0,
      }),
    );
    expect(entry).not.toHaveProperty("width");
    expect(entry).not.toHaveProperty("height");
  });

  it("does not emit og:video without a video URL", () => {
    const entry = videoEntry(
      generatePostMetadata({ ...base, videoUrl: undefined }),
    );
    expect(entry).toBeNull();
  });
});

describe("generatePostMetadata — images and gating", () => {
  it("uses the per-post card for readable image posts", () => {
    const metadata = generatePostMetadata({
      title: "A cat",
      postId: 7,
      contentRating: "safe",
      imageUrl: "https://f0ck.org/api/posts/7/og",
      tags: ["cat", "meme"],
    });
    expect(og(metadata).type).toBe("article");
    expect(og(metadata).images?.[0]).toEqual({
      url: "https://f0ck.org/api/posts/7/og",
      width: 1200,
      height: 630,
      alt: "A cat",
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });

  it("keeps the neutral default for unsafe posts and marks them noindex", () => {
    const metadata = generatePostMetadata({
      title: "Hidden",
      postId: 8,
      contentRating: "unsafe",
      imageUrl: "https://f0ck.org/api/posts/8/og",
    });
    expect(og(metadata).images?.[0]).toEqual(
      expect.objectContaining({ url: "https://f0ck.org/default-og.png" }),
    );
    expect(metadata.twitter?.images).toEqual(["https://f0ck.org/default-og.png"]);
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it("gives sketchy posts the neutral default card and marks them noindex", () => {
    const metadata = generatePostMetadata({
      title: "Beach",
      postId: 9,
      contentRating: "sketchy",
      imageUrl: "https://f0ck.org/api/posts/9/og",
    });
    expect(og(metadata).images?.[0]).toEqual(
      expect.objectContaining({ url: "https://f0ck.org/default-og.png" }),
    );
    expect(metadata.twitter?.images).toEqual(["https://f0ck.org/default-og.png"]);
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });
});
