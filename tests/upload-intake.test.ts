import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  HASH_HEIGHT,
  HASH_WIDTH,
  dHashFromGrayPixels,
  hashBands,
  hammingDistance,
  isNearDuplicate,
} from "@/lib/image-hash";
import { computeSpamScore, spamMeta } from "@/lib/upload-spam";
import { isDisposableEmail } from "@/lib/disposable-email";
import {
  buildShareTags,
  inferShareMimeType,
  isShareTagListSufficient,
  normalizeShareUrl,
  pickSharedUrl,
  shareFormatTag,
  shareKindTag,
} from "@/lib/share-target";
import { TAG_MAX_COUNT, TAG_MIN_COUNT } from "@/lib/tags";
import {
  normalizePublicMediaPath,
  resolveHashSourceFiles,
  toPublicFilePath,
} from "@/lib/image-hash-backfill";
import {
  REPORT_COUNT_CAP,
  REPORT_WINDOW_DAYS,
  clampRecentReports,
  reportWindowStart,
} from "@/lib/upload-reports";

/**
 * 7.0.0 workstream G: upload intake heuristics (dHash, duplicate bands, spam
 * score, disposable e-mail) and the pure Web Share Target parsing helpers.
 */

/** Builds a 9x8 greyscale grid from a coordinate function. */
function grayGrid(fn: (x: number, y: number) => number): Uint8Array {
  const pixels = new Uint8Array(HASH_WIDTH * HASH_HEIGHT);
  for (let y = 0; y < HASH_HEIGHT; y++) {
    for (let x = 0; x < HASH_WIDTH; x++) {
      pixels[y * HASH_WIDTH + x] = fn(x, y);
    }
  }
  return pixels;
}

describe("dHash", () => {
  it("hashes a flat 9x8 grid to all zero bits", () => {
    expect(dHashFromGrayPixels(grayGrid(() => 128))).toBe("0000000000000000");
  });

  it("hashes a strictly descending row to all one bits", () => {
    expect(dHashFromGrayPixels(grayGrid((x) => 255 - x * 20))).toBe(
      "ffffffffffffffff",
    );
  });

  it("hashes an alternating row to 0xaa per row", () => {
    expect(
      dHashFromGrayPixels(grayGrid((x) => (x % 2 === 0 ? 255 : 0))),
    ).toBe("aaaaaaaaaaaaaaaa");
  });

  it("hashes a top-flat / bottom-descending grid to 00000000ffffffff", () => {
    expect(
      dHashFromGrayPixels(grayGrid((x, y) => (y < 4 ? 128 : 255 - x * 20))),
    ).toBe("00000000ffffffff");
  });

  it("rejects grids that are too small", () => {
    expect(() => dHashFromGrayPixels(new Uint8Array(10))).toThrow();
  });
});

describe("hamming distance / bands", () => {
  it("counts differing bits", () => {
    expect(hammingDistance("0000000000000000", "0000000000000000")).toBe(0);
    expect(hammingDistance("0000000000000000", "000000000000000f")).toBe(4);
    expect(hammingDistance("0000000000000000", "ffffffffffffffff")).toBe(64);
  });

  it("treats mismatched or malformed hashes as infinite distance", () => {
    expect(hammingDistance("abcd", "abcdef")).toBe(Number.POSITIVE_INFINITY);
    expect(hammingDistance("zzzzzzzzzzzzzzzz", "0000000000000000")).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("splits a hash into four 16-bit bands", () => {
    expect(hashBands("0123456789abcdef")).toEqual([
      "0123",
      "4567",
      "89ab",
      "cdef",
    ]);
    expect(hashBands("0123456789ABCDEF")).toEqual([
      "0123",
      "4567",
      "89ab",
      "cdef",
    ]);
  });

  it("returns no bands for malformed hashes", () => {
    expect(hashBands("")).toEqual([]);
    expect(hashBands("not-a-hash")).toEqual([]);
    expect(hashBands("0123456789abcde")).toEqual([]);
  });

  it("applies the near-duplicate threshold inclusively", () => {
    const a = "0000000000000000";
    const b = "00000000000000ff"; // 8 differing bits
    expect(isNearDuplicate(a, b, 8)).toBe(true);
    expect(isNearDuplicate(a, b, 7)).toBe(false);
  });
});

describe("computeSpamScore", () => {
  it("scores an empty signal set as 0", () => {
    expect(computeSpamScore({})).toEqual({ score: 0, reasons: [] });
  });

  it("scores a blocklisted hash as 100", () => {
    const result = computeSpamScore({ blocklisted: true });
    expect(result.score).toBe(100);
    expect(result.reasons).toContain("blocklisted hash");
  });

  it("applies the documented individual weights", () => {
    expect(computeSpamScore({ duplicate: true }).score).toBe(35);
    expect(computeSpamScore({ disposableEmail: true }).score).toBe(40);
    expect(computeSpamScore({ newAccount: true }).score).toBe(10);
    expect(computeSpamScore({ noTags: true }).score).toBe(5);
    expect(computeSpamScore({ tinyFile: true }).score).toBe(5);
  });

  it("only counts links beyond the third", () => {
    expect(computeSpamScore({ linkCount: 0 }).score).toBe(0);
    expect(computeSpamScore({ linkCount: 3 }).score).toBe(0);
    expect(computeSpamScore({ linkCount: 4 }).score).toBe(5);
    expect(computeSpamScore({ linkCount: 10 }).score).toBe(30);
    // A very large link count stays capped at 30.
    expect(computeSpamScore({ linkCount: 200 }).score).toBe(30);
  });

  it("caps recent reports at 25 and clamps the total at 100", () => {
    expect(computeSpamScore({ recentReports: 1 }).score).toBe(5);
    expect(computeSpamScore({ recentReports: 99 }).score).toBe(25);

    const stacked = computeSpamScore({
      blocklisted: true,
      duplicate: true,
      disposableEmail: true,
      newAccount: true,
      noTags: true,
      tinyFile: true,
      linkCount: 20,
      recentReports: 10,
    });
    expect(stacked.score).toBe(100);
    expect(stacked.reasons.length).toBeGreaterThan(5);
  });

  it("ignores negative inputs", () => {
    expect(computeSpamScore({ linkCount: -5, recentReports: -2 }).score).toBe(0);
  });

  it("maps to the post meta shape", () => {
    expect(spamMeta({ score: 40, reasons: ["disposable e-mail domain"] })).toEqual(
      {
        spamScore: 40,
        spamReasons: ["disposable e-mail domain"],
      },
    );
  });
});

describe("isDisposableEmail", () => {
  it("detects known disposable domains", () => {
    expect(isDisposableEmail("someone@mailinator.com")).toBe(true);
    expect(isDisposableEmail("someone@yopmail.com")).toBe(true);
    expect(isDisposableEmail("someone@guerrillamail.de")).toBe(true);
  });

  it("is case-insensitive and matches subdomains", () => {
    expect(isDisposableEmail("Someone@MAILINATOR.COM")).toBe(true);
    expect(isDisposableEmail("someone@foo.mailinator.com")).toBe(true);
    expect(isDisposableEmail("  someone@mailinator.com.  ")).toBe(true);
  });

  it("accepts ordinary addresses", () => {
    expect(isDisposableEmail("someone@gmail.com")).toBe(false);
    expect(isDisposableEmail("someone@f0ck.org")).toBe(false);
  });

  it("rejects non-addresses without throwing", () => {
    expect(isDisposableEmail("mailinator.com")).toBe(false);
    expect(isDisposableEmail("")).toBe(false);
    expect(isDisposableEmail(null)).toBe(false);
    expect(isDisposableEmail(42)).toBe(false);
    expect(isDisposableEmail("someone@")).toBe(false);
  });
});

describe("share target URL parsing", () => {
  it("prefers the explicit url parameter", () => {
    expect(pickSharedUrl({ url: "https://example.com/a.jpg" })).toBe(
      "https://example.com/a.jpg",
    );
  });

  it("falls back to the first link inside text/title", () => {
    expect(
      pickSharedUrl({ text: "look at this https://example.com/b.png)." }),
    ).toBe("https://example.com/b.png");
    expect(pickSharedUrl({ title: "https://example.com/c.gif" })).toBe(
      "https://example.com/c.gif",
    );
  });

  it("rejects non-http schemes and junk", () => {
    expect(pickSharedUrl({ url: "javascript:alert(1)" })).toBeNull();
    expect(pickSharedUrl({ url: "ftp://example.com/x" })).toBeNull();
    expect(pickSharedUrl({ url: "data:image/png;base64,AAAA" })).toBeNull();
    expect(pickSharedUrl({ title: "no link here" })).toBeNull();
    expect(pickSharedUrl({})).toBeNull();
    expect(normalizeShareUrl("not a url")).toBeNull();
  });

  it("normalizes the parsed url", () => {
    expect(normalizeShareUrl("https://example.com")).toBe(
      "https://example.com/",
    );
  });
});

describe("share target tags", () => {
  it("uses words from the payload plus the media facts", () => {
    expect(
      buildShareTags({
        title: "Funny cat meme",
        fileName: "IMG_0001.jpg",
        mimeType: "image/jpeg",
      }),
    ).toEqual(["funny", "cat", "meme", "shared", "image", "jpg"]);
  });

  it("infers the mime type from the file name when the OS leaves it empty", () => {
    expect(inferShareMimeType("", "clip.HEIC")).toBe("image/heic");
    expect(inferShareMimeType("image/png", "x.txt")).toBe("image/png");
    expect(inferShareMimeType("", "noext")).toBe("");
    expect(
      buildShareTags({ fileName: "movie.mp4", mimeType: "" }),
    ).toEqual(["shared", "video", "mp4"]);
  });

  it("drops noise words, urls and invalid characters", () => {
    const tags = buildShareTags({
      title: "test https://example.com/x.png aaa !!!",
      fileName: "photo.webp",
      mimeType: "image/webp",
    });
    expect(tags).not.toContain("test");
    expect(tags).not.toContain("aaa");
    expect(tags.some((tag) => tag.includes("http"))).toBe(false);
    expect(tags).toEqual(["shared", "image", "webp"]);
  });

  it("always produces enough tags for a normal share and never exceeds the cap", () => {
    expect(
      isShareTagListSufficient(
        buildShareTags({ fileName: "a.jpg", mimeType: "image/jpeg" }),
      ),
    ).toBe(true);

    const many = buildShareTags({
      title: Array.from({ length: 60 }, (_, i) => `word${i}`).join(" "),
      fileName: "a.png",
      mimeType: "image/png",
    });
    expect(many.length).toBeLessThanOrEqual(TAG_MAX_COUNT);
    expect(many.length).toBeGreaterThanOrEqual(TAG_MIN_COUNT);
  });

  it("admits when it cannot build a tag list", () => {
    const tags = buildShareTags({});
    expect(tags).toEqual(["shared"]);
    expect(isShareTagListSufficient(tags)).toBe(false);
  });

  it("maps mime types to kind and container tags", () => {
    expect(shareKindTag("image/gif")).toBe("image");
    expect(shareKindTag("video/mp4")).toBe("video");
    expect(shareKindTag("application/pdf")).toBeNull();
    expect(shareFormatTag("image/jpeg")).toBe("jpg");
    expect(shareFormatTag("video/quicktime")).toBe("mov");
    expect(shareFormatTag("image/svg+xml")).toBe("svg");
    expect(shareFormatTag("application/pdf")).toBeNull();
  });
});

describe("image-hash backfill path resolution", () => {
  const publicDir =
    process.platform === "win32" ? "C:\\app\\public" : "/app/public";
  const relativeToPublic = (file: string) =>
    path.relative(publicDir, file).split(path.sep).join("/");

  it("accepts only site-relative media paths", () => {
    expect(normalizePublicMediaPath("/uploads/original/a.webp")).toBe(
      "/uploads/original/a.webp",
    );
    expect(normalizePublicMediaPath("  /uploads/thumbnails/t.jpg  ")).toBe(
      "/uploads/thumbnails/t.jpg",
    );
  });

  it("rejects schemes, host paths and traversal", () => {
    expect(normalizePublicMediaPath("https://evil.example/a.jpg")).toBeNull();
    expect(normalizePublicMediaPath("file:///etc/passwd")).toBeNull();
    expect(normalizePublicMediaPath("data:image/png;base64,AAAA")).toBeNull();
    expect(normalizePublicMediaPath("/uploads/../../etc/passwd")).toBeNull();
    expect(normalizePublicMediaPath("/uploads/./a.jpg")).toBeNull();
    expect(normalizePublicMediaPath("uploads/a.jpg")).toBeNull();
    expect(normalizePublicMediaPath("/uploads\\a.jpg")).toBeNull();
    expect(normalizePublicMediaPath("")).toBeNull();
    expect(normalizePublicMediaPath(null)).toBeNull();
    expect(normalizePublicMediaPath(42)).toBeNull();
  });

  it("keeps resolved files inside the public directory", () => {
    const inside = toPublicFilePath(publicDir, "/uploads/original/a.webp");
    expect(inside).not.toBeNull();
    expect(inside?.startsWith(publicDir)).toBe(true);
    // A path that escapes via the resolver is refused outright.
    expect(toPublicFilePath(publicDir, "/../secret.txt")).toBeNull();
  });

  it("prefers the original for images and the thumbnail for videos", () => {
    const image = resolveHashSourceFiles(publicDir, {
      imageUrl: "/uploads/original/a.webp",
      thumbnailUrl: "/uploads/thumbnails/thumb_a.jpg",
      isVideo: false,
    });
    expect(image.map(relativeToPublic)).toEqual([
      "uploads/original/a.webp",
      "uploads/thumbnails/thumb_a.jpg",
    ]);

    const video = resolveHashSourceFiles(publicDir, {
      imageUrl: "/uploads/original/v.mp4",
      thumbnailUrl: "/uploads/thumbnails/thumb_v.jpg",
      isVideo: true,
    });
    expect(video.map(relativeToPublic)).toEqual([
      "uploads/thumbnails/thumb_v.jpg",
      "uploads/original/v.mp4",
    ]);
  });

  it("drops unsafe candidates instead of following them", () => {
    const files = resolveHashSourceFiles(publicDir, {
      imageUrl: "/uploads/../../etc/passwd",
      thumbnailUrl: "/uploads/thumbnails/ok.jpg",
    });
    expect(files.map(relativeToPublic)).toEqual(["uploads/thumbnails/ok.jpg"]);
    expect(resolveHashSourceFiles(publicDir, {})).toEqual([]);
  });
});

describe("recent report signal", () => {
  it("clamps any input to 0..cap", () => {
    expect(clampRecentReports(undefined)).toBe(0);
    expect(clampRecentReports(null)).toBe(0);
    expect(clampRecentReports(-3)).toBe(0);
    expect(clampRecentReports(Number.NaN)).toBe(0);
    expect(clampRecentReports(2)).toBe(2);
    expect(clampRecentReports(2.7)).toBe(2);
    expect(clampRecentReports(99)).toBe(REPORT_COUNT_CAP);
    expect(clampRecentReports(99, 3)).toBe(3);
    expect(clampRecentReports(1.2, 0)).toBe(0);
  });

  it("computes a 30-day window", () => {
    const now = Date.UTC(2026, 11, 12, 0, 0, 0);
    expect(reportWindowStart(now).toISOString()).toBe(
      new Date(now - REPORT_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    );
    // Bad `days` falls back to the default window.
    expect(reportWindowStart(now, 0).getTime()).toBe(
      reportWindowStart(now).getTime(),
    );
  });
});
