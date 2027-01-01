import { describe, expect, it } from "vitest";
import {
  HIDDEN_UPLOADS_AUTHOR_FILTER,
  isUploaderBlockedForViewer,
  isUploaderHiddenFromPosts,
} from "@/lib/post-visibility";

describe("post visibility privacy rules", () => {
  it("does not hide uploads just because the profile is private", () => {
    const privacy = { isProfilePrivate: true, showUploads: true } as any;
    expect(isUploaderHiddenFromPosts(privacy)).toBe(false);
    expect(isUploaderBlockedForViewer(privacy)).toBe(false);
  });

  it("hides uploads only when showUploads is explicitly false", () => {
    const privacy = { isProfilePrivate: false, showUploads: false } as any;
    expect(isUploaderHiddenFromPosts(privacy)).toBe(true);
    expect(isUploaderBlockedForViewer(privacy)).toBe(true);
    expect(isUploaderBlockedForViewer(privacy, { isOwn: true })).toBe(false);
    expect(isUploaderBlockedForViewer(privacy, { isMod: true })).toBe(false);
  });

  it("uses the explicit showUploads filter for global listings", () => {
    expect(HIDDEN_UPLOADS_AUTHOR_FILTER).toEqual({
      "privacySettings.showUploads": false,
    });
  });
});
