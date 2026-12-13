import { describe, expect, it } from "vitest";
import { toPublicAuthor, toPublicHeader } from "@/lib/public-post";
import {
  normalizeHeaderUrl,
  PROFILE_HEADER_ACCEPTED_MIME,
} from "@/lib/premiumStyles";

const theme = {
  headerUrl: "/uploads/profile-headers/banner.webp",
  headerOverlay: "gradient",
  headerOpacity: 55,
  headerPosition: "50% 25%",
  headerBlur: 0,
};

const premiumUser = {
  username: "ninja",
  avatar: "/uploads/avatars/a.png",
  role: "premium",
  profileTheme: theme,
  privacySettings: { showProfileHeader: true },
};

describe("toPublicHeader", () => {
  it("projects a premium banner for compact cards", () => {
    expect(toPublicHeader(premiumUser, true)).toEqual({
      url: "/uploads/profile-headers/banner.webp",
      overlay: "gradient",
      opacity: 55,
      position: "50% 25%",
      blur: 0,
    });
  });

  it("is null without an active premium state", () => {
    expect(toPublicHeader(premiumUser, false)).toBeNull();
  });

  it("is null when the owner hid it", () => {
    expect(
      toPublicHeader(
        { ...premiumUser, privacySettings: { showProfileHeader: false } },
        true,
      ),
    ).toBeNull();
  });

  it("is null without an image or for a foreign URL", () => {
    expect(toPublicHeader({ ...premiumUser, profileTheme: {} }, true)).toBeNull();
    expect(
      toPublicHeader(
        {
          ...premiumUser,
          profileTheme: { ...theme, headerUrl: "https://evil.example/x.webp" },
        },
        true,
      ),
    ).toBeNull();
  });

  it("never throws on junk input", () => {
    expect(toPublicHeader(null, true)).toBeNull();
    expect(toPublicHeader({ profileTheme: "nope" }, true)).toBeNull();
    expect(toPublicHeader({ privacySettings: null }, true)).toBeNull();
  });
});

describe("toPublicAuthor banner wiring", () => {
  it("carries the header for premium authors", () => {
    const author = toPublicAuthor(premiumUser);
    expect(author.isPremium).toBe(true);
    expect(author.header?.url).toBe("/uploads/profile-headers/banner.webp");
  });

  it("drops the header for non-premium authors", () => {
    const author = toPublicAuthor({ ...premiumUser, role: "user", premium: false });
    expect(author.isPremium).toBe(false);
    expect(author.header).toBeNull();
  });

  it("honours the privacy flag", () => {
    const author = toPublicAuthor({
      ...premiumUser,
      privacySettings: { showProfileHeader: false },
    });
    expect(author.header).toBeNull();
  });
});

describe("header URL allow-list", () => {
  it("accepts animated GIF banners", () => {
    expect(normalizeHeaderUrl("/uploads/profile-headers/party.gif")).toBe(
      "/uploads/profile-headers/party.gif",
    );
    expect(PROFILE_HEADER_ACCEPTED_MIME).toContain("image/gif");
  });

  it("still rejects everything outside the folder", () => {
    expect(normalizeHeaderUrl("https://evil.example/a.gif")).toBeNull();
    expect(normalizeHeaderUrl("/uploads/profile-headers/../secret.gif")).toBeNull();
    expect(normalizeHeaderUrl("/uploads/avatars/a.png")).toBeNull();
    expect(normalizeHeaderUrl("/uploads/profile-headers/a.svg")).toBeNull();
  });
});
