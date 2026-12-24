import { describe, it, expect } from "vitest";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_SETTING_KEYS,
  isNotificationTypeEnabled,
  notificationTypeToSettingKey,
  sanitizeNotificationSettings,
} from "@/lib/notificationSettings";

describe("notificationTypeToSettingKey", () => {
  it("maps every Notification document type to a preference key", () => {
    expect(notificationTypeToSettingKey("comment")).toBe("comments");
    expect(notificationTypeToSettingKey("reply")).toBe("replies");
    expect(notificationTypeToSettingKey("like")).toBe("likes");
    expect(notificationTypeToSettingKey("favorite")).toBe("favorites");
    expect(notificationTypeToSettingKey("mention")).toBe("mentions");
    expect(notificationTypeToSettingKey("follow")).toBe("newFollowers");
    expect(notificationTypeToSettingKey("dm")).toBe("dms");
    expect(notificationTypeToSettingKey("tagUpdate")).toBe("tagUpdates");
    expect(notificationTypeToSettingKey("premiumGift")).toBe("premiumGifts");
    expect(notificationTypeToSettingKey("system")).toBe("system");
  });

  it("returns null for unknown types", () => {
    expect(notificationTypeToSettingKey("poolUpdate")).toBeNull();
    expect(notificationTypeToSettingKey("")).toBeNull();
  });
});

describe("isNotificationTypeEnabled", () => {
  it("defaults to enabled when settings are missing (fail-open for legacy users)", () => {
    expect(isNotificationTypeEnabled(undefined, "comment")).toBe(true);
    expect(isNotificationTypeEnabled(null, "like")).toBe(true);
    expect(isNotificationTypeEnabled({}, "mention")).toBe(true);
  });

  it("suppresses creation when the matching key is false", () => {
    expect(
      isNotificationTypeEnabled({ ...DEFAULT_NOTIFICATION_SETTINGS, likes: false }, "like"),
    ).toBe(false);
    expect(
      isNotificationTypeEnabled({ ...DEFAULT_NOTIFICATION_SETTINGS, newFollowers: false }, "follow"),
    ).toBe(false);
    expect(
      isNotificationTypeEnabled({ ...DEFAULT_NOTIFICATION_SETTINGS, mentions: false }, "mention"),
    ).toBe(false);
  });

  it("keeps other types enabled when one key is disabled", () => {
    const prefs = { ...DEFAULT_NOTIFICATION_SETTINGS, likes: false };
    expect(isNotificationTypeEnabled(prefs, "comment")).toBe(true);
    expect(isNotificationTypeEnabled(prefs, "reply")).toBe(true);
  });

  it("fails open for unknown types", () => {
    expect(isNotificationTypeEnabled({ likes: false } as never, "poolUpdate")).toBe(true);
  });

  it("suppresses DM and tag-update creation when opted out", () => {
    expect(
      isNotificationTypeEnabled({ ...DEFAULT_NOTIFICATION_SETTINGS, dms: false }, "dm"),
    ).toBe(false);
    expect(
      isNotificationTypeEnabled({ ...DEFAULT_NOTIFICATION_SETTINGS, tagUpdates: false }, "tagUpdate"),
    ).toBe(false);
  });
});

describe("sanitizeNotificationSettings", () => {
  it("accepts a complete valid object", () => {
    const out = sanitizeNotificationSettings({
      comments: false,
      replies: true,
      likes: true,
      favorites: false,
      mentions: true,
      system: false,
      newFollowers: true,
      dms: false,
      tagUpdates: true,
    });
    expect(out).toEqual({
      comments: false,
      replies: true,
      likes: true,
      favorites: false,
      mentions: true,
      system: false,
      newFollowers: true,
      dms: false,
      tagUpdates: true,
      premiumGifts: true,
    });
  });

  it("drops unknown keys and fills defaults for missing/non-boolean values", () => {
    const out = sanitizeNotificationSettings({
      likes: false,
      poolUpdates: true,
      commentReplies: false,
      mentions: "yes",
    });
    expect(out.likes).toBe(false);
    expect(out).not.toHaveProperty("poolUpdates");
    expect(out).not.toHaveProperty("commentReplies");
    expect(out.mentions).toBe(true); // default kept
    expect(out.comments).toBe(true);
  });

  it("returns defaults for non-object input", () => {
    expect(sanitizeNotificationSettings(null)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(sanitizeNotificationSettings(undefined)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(sanitizeNotificationSettings("likes")).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
  });

  it("exposes one key per supported notification type", () => {
    expect([
      ...NOTIFICATION_SETTING_KEYS,
    ].sort()).toEqual(
      [
        "comments",
        "dms",
        "favorites",
        "likes",
        "mentions",
        "newFollowers",
        "premiumGifts",
        "replies",
        "system",
        "tagUpdates",
      ].sort(),
    );
  });
});
