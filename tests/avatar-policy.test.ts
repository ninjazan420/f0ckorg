import { describe, it, expect } from "vitest";
import {
  AVATAR_FREE_ANIMATED_MAX_BYTES,
  AVATAR_FREE_MAX_BYTES,
  AVATAR_PREMIUM_MAX_BYTES,
  avatarStaticUrl,
  isAnimatedAvatarMime,
  isAnimatedAvatarUrl,
  isPremiumAvatarUser,
  maxAvatarBytes,
  validateAvatarUpload,
} from "@/lib/avatar";

describe("isPremiumAvatarUser", () => {
  it("detects premium roles and active subscriptions", () => {
    expect(isPremiumAvatarUser({ role: "premium" })).toBe(true);
    expect(isPremiumAvatarUser({ role: "admin" })).toBe(true);
    expect(isPremiumAvatarUser({ role: "moderator" })).toBe(true);
    expect(isPremiumAvatarUser({ premium: { isActive: true } })).toBe(true);
    expect(isPremiumAvatarUser({ isPremium: true })).toBe(true);
  });

  it("denies free users and unknown input", () => {
    expect(isPremiumAvatarUser({ role: "user" })).toBe(false);
    expect(isPremiumAvatarUser({ premium: { isActive: false } })).toBe(false);
    expect(isPremiumAvatarUser(null)).toBe(false);
    expect(isPremiumAvatarUser(undefined)).toBe(false);
  });
});

describe("validateAvatarUpload", () => {
  it("allows static images for free users within 2 MB", () => {
    for (const mime of ["image/jpeg", "image/png", "image/webp"]) {
      const res = validateAvatarUpload({
        mime,
        sizeBytes: AVATAR_FREE_MAX_BYTES,
        isPremium: false,
      });
      expect(res.ok).toBe(true);
      expect(res.animated).toBe(false);
    }
  });

  it("allows animated GIF avatars for free users up to 5 MB", () => {
    const res = validateAvatarUpload({
      mime: "image/gif",
      sizeBytes: AVATAR_FREE_ANIMATED_MAX_BYTES,
      isPremium: false,
    });
    expect(res.ok).toBe(true);
    expect(res.animated).toBe(true);
  });

  it("allows GIF for premium users within 5 MB and keeps animation flag", () => {
    const res = validateAvatarUpload({
      mime: "image/gif",
      sizeBytes: AVATAR_PREMIUM_MAX_BYTES,
      isPremium: true,
    });
    expect(res.ok).toBe(true);
    expect(res.animated).toBe(true);
  });

  it("enforces free static 2 MB and GIF 5 MB limits", () => {
    expect(
      validateAvatarUpload({
        mime: "image/png",
        sizeBytes: AVATAR_FREE_MAX_BYTES + 1,
        isPremium: false,
      }).ok,
    ).toBe(false);
    expect(
      validateAvatarUpload({
        mime: "image/gif",
        sizeBytes: AVATAR_FREE_ANIMATED_MAX_BYTES + 1,
        isPremium: false,
      }).ok,
    ).toBe(false);
    expect(
      validateAvatarUpload({
        mime: "image/gif",
        sizeBytes: AVATAR_PREMIUM_MAX_BYTES + 1,
        isPremium: true,
      }).ok,
    ).toBe(false);
    // Premium unlocks 5 MB for static images too.
    expect(
      validateAvatarUpload({
        mime: "image/png",
        sizeBytes: AVATAR_PREMIUM_MAX_BYTES,
        isPremium: true,
      }).ok,
    ).toBe(true);
  });

  it("rejects unknown mime types", () => {
    expect(
      validateAvatarUpload({ mime: "image/bmp", sizeBytes: 10, isPremium: true })
        .ok,
    ).toBe(false);
    expect(
      validateAvatarUpload({ mime: null, sizeBytes: 10, isPremium: true }).ok,
    ).toBe(false);
  });
});

describe("maxAvatarBytes", () => {
  it("returns tier/mime limits", () => {
    expect(maxAvatarBytes(false)).toBe(AVATAR_FREE_MAX_BYTES);
    expect(maxAvatarBytes(false, "image/png")).toBe(AVATAR_FREE_MAX_BYTES);
    expect(maxAvatarBytes(false, "image/gif")).toBe(AVATAR_FREE_ANIMATED_MAX_BYTES);
    expect(maxAvatarBytes(true)).toBe(AVATAR_PREMIUM_MAX_BYTES);
    expect(maxAvatarBytes(true, "image/png")).toBe(AVATAR_PREMIUM_MAX_BYTES);
  });
});

describe("isAnimatedAvatarMime / isAnimatedAvatarUrl", () => {
  it("detects gif only", () => {
    expect(isAnimatedAvatarMime("image/gif")).toBe(true);
    expect(isAnimatedAvatarMime("image/png")).toBe(false);
    expect(isAnimatedAvatarUrl("/uploads/avatars/a.gif")).toBe(true);
    expect(isAnimatedAvatarUrl("/uploads/avatars/a.gif?t=1")).toBe(true);
    expect(isAnimatedAvatarUrl("/uploads/avatars/a.png")).toBe(false);
  });
});

describe("avatarStaticUrl", () => {
  it("derives the _static.jpg poster for gif avatars", () => {
    expect(avatarStaticUrl("/uploads/avatars/a.gif")).toBe(
      "/uploads/avatars/a_static.jpg",
    );
    expect(avatarStaticUrl("/uploads/avatars/a.gif?t=123")).toBe(
      "/uploads/avatars/a_static.jpg?t=123",
    );
  });

  it("returns null for static avatars", () => {
    expect(avatarStaticUrl("/uploads/avatars/a.png")).toBeNull();
    expect(avatarStaticUrl(null)).toBeNull();
  });
});
