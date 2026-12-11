import { describe, it, expect } from "vitest";
import {
  HARD_MAX_UPLOAD_BYTES,
  formatMegabytes,
  maxUploadBytesForTier,
  uploadLimitMessage,
} from "@/lib/upload-limits";

const MB = 1024 * 1024;

describe("maxUploadBytesForTier", () => {
  it("caps GIFs at the tier limit (10 MB free / 50 MB premium)", () => {
    expect(maxUploadBytesForTier(false, "image/gif")).toBe(10 * MB);
    expect(maxUploadBytesForTier(true, "image/gif")).toBe(50 * MB);
  });

  it("detects GIFs by filename when the MIME type is missing or wrong", () => {
    expect(maxUploadBytesForTier(false, undefined, "funny.GIF")).toBe(10 * MB);
    expect(maxUploadBytesForTier(true, "application/octet-stream", "a.gif")).toBe(
      50 * MB,
    );
  });

  it("uses the hard ceiling for every other content type", () => {
    expect(maxUploadBytesForTier(false, "image/png")).toBe(
      HARD_MAX_UPLOAD_BYTES,
    );
    expect(maxUploadBytesForTier(true, "image/webp")).toBe(
      HARD_MAX_UPLOAD_BYTES,
    );
    expect(maxUploadBytesForTier(false, "video/mp4")).toBe(
      HARD_MAX_UPLOAD_BYTES,
    );
    expect(maxUploadBytesForTier(false)).toBe(HARD_MAX_UPLOAD_BYTES);
  });

  it("26 MB GIF: allowed for premium, rejected for free", () => {
    const size = 26 * MB;
    expect(size <= maxUploadBytesForTier(true, "image/gif")).toBe(true);
    expect(size <= maxUploadBytesForTier(false, "image/gif")).toBe(false);
  });
});

describe("uploadLimitMessage", () => {
  it("names the file size, the real limit and the upgrade path for free users", () => {
    const message = uploadLimitMessage(
      "animation.gif",
      26 * MB,
      false,
      "image/gif",
    );
    expect(message).toContain("GIF \"animation.gif\"");
    expect(message).toContain("26.0 MB");
    expect(message).toContain("10.0 MB");
    expect(message).toContain("Premium");
  });

  it("does not offer an upgrade to premium users", () => {
    const message = uploadLimitMessage(
      "animation.gif",
      60 * MB,
      true,
      "image/gif",
    );
    expect(message).toContain("60.0 MB");
    expect(message).toContain("50.0 MB");
    expect(message).not.toContain("Premium");
  });

  it("formats sizes with one decimal", () => {
    expect(formatMegabytes(25 * MB)).toBe("25.0 MB");
    expect(formatMegabytes(26 * MB)).toBe("26.0 MB");
  });
});
