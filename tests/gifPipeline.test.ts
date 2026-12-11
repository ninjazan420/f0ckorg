import { describe, it, expect } from "vitest";
import {
  detectIsAnimated,
  extensionForContentType,
  deriveIsAnimated,
} from "@/lib/media-utils";

// Regression tests for the dead-GIF pipeline (Post 368: animated GIF upload
// ended up as a STATIC .jpg — animation irrecoverably lost).

describe("detectIsAnimated", () => {
  it("flags multi-frame inputs regardless of format", () => {
    expect(detectIsAnimated("gif", 12)).toBe(true);
    expect(detectIsAnimated("webp", 5)).toBe(true);
  });

  it("flags single-frame gif/apng (still gif files, never jpg-fallback)", () => {
    expect(detectIsAnimated("gif", 1)).toBe(true);
    expect(detectIsAnimated("apng", 1)).toBe(true);
  });

  it("does not flag static jpeg/png/webp", () => {
    expect(detectIsAnimated("jpeg", 1)).toBe(false);
    expect(detectIsAnimated("png", 1)).toBe(false);
    expect(detectIsAnimated("webp", 1)).toBe(false);
    expect(detectIsAnimated(undefined, 1)).toBe(false);
  });
});

describe("extensionForContentType", () => {
  it("never maps animated image types to .jpg (the Post-368 killer)", () => {
    expect(extensionForContentType("image/gif", "gif", "fun.gif")).toBe(".gif");
    expect(extensionForContentType("image/webp", "webp")).toBe(".webp");
    expect(extensionForContentType("image/apng", "apng")).toBe(".apng");
  });

  it("maps video types correctly", () => {
    expect(extensionForContentType("video/mp4")).toBe(".mp4");
    expect(extensionForContentType("video/webm")).toBe(".webm");
    expect(extensionForContentType("video/quicktime")).toBe(".mov");
  });

  it("falls back to sharp format, then original filename, then .jpg", () => {
    expect(extensionForContentType("application/octet-stream", "gif")).toBe(
      ".gif",
    );
    expect(
      extensionForContentType("application/octet-stream", undefined, "a.png"),
    ).toBe(".png");
    expect(extensionForContentType("application/octet-stream")).toBe(".jpg");
  });
});

describe("deriveIsAnimated", () => {
  it("prefers the explicit backend flag", () => {
    expect(deriveIsAnimated({ isAnimated: false, imageUrl: "x.gif" })).toBe(
      false,
    );
    expect(deriveIsAnimated({ isAnimated: true })).toBe(true);
  });

  it("recovers legacy GIF posts without a flag (format / mediaType / url)", () => {
    expect(deriveIsAnimated({ meta: { format: "gif" } })).toBe(true);
    expect(deriveIsAnimated({ meta: { isAnimated: true } })).toBe(true);
    expect(deriveIsAnimated({ mediaType: "gif" })).toBe(true);
    expect(
      deriveIsAnimated({ imageUrl: "/uploads/original/1234_abc.gif" }),
    ).toBe(true);
  });

  it("returns false for plain static posts", () => {
    expect(deriveIsAnimated({ meta: { format: "webp" } })).toBe(false);
    expect(deriveIsAnimated({ imageUrl: "/uploads/original/1.jpg" })).toBe(
      false,
    );
    expect(deriveIsAnimated({})).toBe(false);
  });
});
