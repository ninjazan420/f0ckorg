import { describe, expect, it } from "vitest";
import { buildPostDescription, cleanPostTitle } from "@/lib/post-title";
import { generatePostMetadata } from "@/app/metadata";

describe("cleanPostTitle", () => {
  it("cleans filename titles instead of replacing them with tags/uploader", () => {
    expect(
      cleanPostTitle({ title: "pizza_cat.mp4", postId: 16, tags: ["pizza", "cat"], authorName: "ninja" }),
    ).toBe("Pizza cat");
    expect(
      cleanPostTitle({ title: "sommerkadse.jpg", postId: 3, tags: ["katze"], authorName: "vio" }),
    ).toBe("Sommerkadse");
    expect(
      cleanPostTitle({ title: "Elon Musk Terrorism Tesla.png", postId: 12, isVideo: false }),
    ).toBe("Elon Musk Terrorism Tesla");
    expect(
      cleanPostTitle({ title: "BallernMitSeppMaier.mp4", postId: 14, isVideo: true }),
    ).toBe("Ballern Mit Sepp Maier");
  });

  it("never composes tags or uploader into the heading fallback", () => {
    const title = cleanPostTitle({
      title: "Migrated post 1427",
      postId: 1659,
      isVideo: true,
      tags: ["witzig", "haare", "1joke"],
      authorName: "vio",
    });
    expect(title).toBe("Video #1659");
    expect(title).not.toContain("witzig");
    expect(title).not.toContain("vio");
  });

  it("rejects import artifacts (hashes, URLs, screenshot/date names)", () => {
    expect(
      cleanPostTitle({
        title: "SnapInsta.to AQPDMx elr03q86UxJidQebK40qrLs7wb7eoV5bQyBZd9NqHhh05FJjZIpRkq94mZ2lBW3wpahkfcftKZ34 ...",
        postId: 1903,
        isVideo: true,
      }),
    ).toBe("Video #1903");
    expect(
      cleanPostTitle({ title: "ed8afcf89e49230f.png", postId: 17 }),
    ).toBe("Image #17");
    expect(
      cleanPostTitle({ title: "Screenshot 20260613 154905", postId: 340 }),
    ).toBe("Image #340");
    expect(
      cleanPostTitle({ title: "0ph80dlpaaeh1", postId: 320 }),
    ).toBe("Image #320");
  });

  it("keeps real titles that happen to contain numbers", () => {
    expect(
      cleanPostTitle({
        title: "17 photos of coki in my phone from last year.(2)",
        postId: 284,
      }),
    ).toBe("17 photos of coki in my phone from last year.(2)");
    expect(
      cleanPostTitle({ title: "9/11 meme", postId: 500 }),
    ).toBe("9/11 meme");
  });
});

describe("buildPostDescription", () => {
  it("builds an inviting, length-limited description instead of repeating the title", () => {
    const description = buildPostDescription({
      tags: ["witzig", "haare", "1joke", "rothaarig", "hübsch"],
      isVideo: true,
    });
    expect(description).toContain("video");
    expect(description).toContain("f0ck.org");
    expect(description.length).toBeLessThanOrEqual(160);
    expect(description).not.toContain("Video #1659");
  });

  it("prefers a real uploader description and clamps it", () => {
    const long = "A".repeat(220);
    expect(buildPostDescription({ description: long }).length).toBeLessThanOrEqual(160);
    expect(buildPostDescription({ description: "Real text" })).toBe("Real text");
  });
});

describe("generatePostMetadata integration", () => {
  it("uses the cleaned title and tag-based CTA description", () => {
    const metadata = generatePostMetadata({
      title: "Migrated post 1427",
      postId: 1659,
      tags: ["witzig", "haare", "1joke"],
      authorName: "vio",
      isVideo: true,
      contentRating: "safe",
      imageUrl: "https://f0ck.org/uploads/thumbnails/1659.jpg",
    });
    expect(metadata.title).toEqual({ absolute: "Video #1659 | f0ck.org" });
    expect(String(metadata.description)).toContain("tagged witzig, haare, 1joke");
    expect(String(metadata.description)).not.toContain("by vio");
  });
});
