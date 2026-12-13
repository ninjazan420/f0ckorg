import { describe, expect, it } from "vitest";

import {
  canModerateUser,
  describeRestriction,
  isRestrictionDuration,
  normalizeRestriction,
  PERMANENT_RESTRICTION_UNTIL,
  planRestriction,
  readAllRestrictions,
  readRestriction,
  restrictionErrorBody,
  restrictionErrorCode,
  restrictionTimestamp,
  RESTRICTION_DURATION_DAYS,
  RESTRICTION_FIELDS,
} from "@/lib/user-restrictions";

/**
 * The upload-suspension and comment-ban pipelines are enforced in three places
 * (upload routes, comment route, staff panel). These tests pin the rules those
 * call sites depend on: when a stored date counts as "still suspended", what
 * "permanent" means, and which staff member may act on which account.
 */

const NOW = new Date("2026-06-15T12:00:00.000Z").getTime();
const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(NOW + days * DAY);

describe("planRestriction", () => {
  it("turns each preset into the matching end instant", () => {
    for (const preset of ["1d", "7d", "30d"] as const) {
      const plan = planRestriction(preset, NOW);
      expect(plan.ok).toBe(true);
      if (!plan.ok) continue;
      expect(plan.permanent).toBe(false);
      expect(plan.label).toBe(preset);
      expect(plan.until.getTime()).toBe(
        NOW + RESTRICTION_DURATION_DAYS[preset] * DAY,
      );
    }
  });

  it("maps permanent to the sentinel year-9999 date", () => {
    const plan = planRestriction("permanent", NOW);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.permanent).toBe(true);
    expect(plan.until.getTime()).toBe(PERMANENT_RESTRICTION_UNTIL.getTime());
    expect(plan.until.getUTCFullYear()).toBe(9999);
  });

  it("rejects a missing, empty or unknown duration", () => {
    expect(planRestriction(undefined, NOW).ok).toBe(false);
    expect(planRestriction(null, NOW).ok).toBe(false);
    expect(planRestriction("", NOW).ok).toBe(false);
    expect(planRestriction("2h", NOW).ok).toBe(false);
    expect(planRestriction("custom", NOW).ok).toBe(false);
    expect(planRestriction(7, NOW).ok).toBe(false);
  });

  it("recognises exactly the documented presets", () => {
    expect(isRestrictionDuration("1d")).toBe(true);
    expect(isRestrictionDuration("7d")).toBe(true);
    expect(isRestrictionDuration("30d")).toBe(true);
    expect(isRestrictionDuration("permanent")).toBe(true);
    expect(isRestrictionDuration("90d")).toBe(false);
    expect(isRestrictionDuration(null)).toBe(false);
  });
});

describe("normalizeRestriction", () => {
  it("reports no restriction for empty or missing state", () => {
    expect(normalizeRestriction(null, NOW).active).toBe(false);
    expect(normalizeRestriction(undefined, NOW).active).toBe(false);
    expect(normalizeRestriction({}, NOW).active).toBe(false);
    expect(
      normalizeRestriction({ until: null, permanent: false }, NOW),
    ).toEqual({ active: false, permanent: false, until: null });
  });

  it("is active while the end date is in the future", () => {
    const status = normalizeRestriction({ until: inDays(3) }, NOW);
    expect(status.active).toBe(true);
    expect(status.permanent).toBe(false);
    expect(status.until).toBe(inDays(3).toISOString());
  });

  it("is inactive once the end date has passed", () => {
    expect(normalizeRestriction({ until: inDays(-1) }, NOW).active).toBe(false);
    // Exactly at the boundary the restriction is over.
    expect(normalizeRestriction({ until: new Date(NOW) }, NOW).active).toBe(
      false,
    );
  });

  it("stays active for the permanent flag even without a usable date", () => {
    expect(normalizeRestriction({ permanent: true }, NOW)).toEqual({
      active: true,
      permanent: true,
      until: null,
    });
  });

  it("treats the year-9999 sentinel as permanent when the flag is set", () => {
    const status = normalizeRestriction(
      { until: PERMANENT_RESTRICTION_UNTIL, permanent: true },
      NOW,
    );
    expect(status.active).toBe(true);
    expect(status.permanent).toBe(true);
    // No end date is reported for a permanent restriction.
    expect(status.until).toBeNull();
  });

  it("ignores an unparsable end date instead of crashing", () => {
    expect(normalizeRestriction({ until: "not-a-date" }, NOW).active).toBe(
      false,
    );
    expect(restrictionTimestamp("not-a-date")).toBeNull();
  });

  it("accepts ISO strings as stored values", () => {
    const status = normalizeRestriction({ until: inDays(2).toISOString() }, NOW);
    expect(status.active).toBe(true);
    expect(status.until).toBe(inDays(2).toISOString());
  });
});

describe("readRestriction", () => {
  it("reads the upload and comment pipelines independently", () => {
    const moderation = {
      uploadBanUntil: inDays(5),
      uploadBanPermanent: false,
      commentBanUntil: inDays(-5),
      commentBanPermanent: false,
    };

    expect(readRestriction(moderation, "uploads", NOW).active).toBe(true);
    expect(readRestriction(moderation, "comments", NOW).active).toBe(false);
  });

  it("handles a legacy document without any restriction fields", () => {
    expect(readAllRestrictions({}, NOW)).toEqual({
      uploads: { active: false, permanent: false, until: null },
      comments: { active: false, permanent: false, until: null },
    });
    expect(readAllRestrictions(null, NOW).uploads.active).toBe(false);
  });

  it("keeps a permanent comment ban separate from a timed upload ban", () => {
    const all = readAllRestrictions(
      {
        uploadBanUntil: inDays(1),
        uploadBanPermanent: false,
        commentBanUntil: PERMANENT_RESTRICTION_UNTIL,
        commentBanPermanent: true,
      },
      NOW,
    );

    expect(all.uploads).toMatchObject({ active: true, permanent: false });
    expect(all.comments).toEqual({
      active: true,
      permanent: true,
      until: null,
    });
  });

  it("maps each pipeline to its own stored field names", () => {
    expect(RESTRICTION_FIELDS.uploads.until).toBe("uploadBanUntil");
    expect(RESTRICTION_FIELDS.comments.until).toBe("commentBanUntil");
    expect(RESTRICTION_FIELDS.uploads.until).not.toBe(
      RESTRICTION_FIELDS.comments.until,
    );
  });
});

describe("restriction responses", () => {
  it("uses distinct machine-readable codes per pipeline", () => {
    expect(restrictionErrorCode("uploads")).toBe("UPLOAD_SUSPENDED");
    expect(restrictionErrorCode("comments")).toBe("COMMENT_BANNED");
  });

  it("reports the end instant for a timed restriction", () => {
    const body = restrictionErrorBody("uploads", {
      active: true,
      permanent: false,
      until: inDays(3).toISOString(),
    });

    expect(body.code).toBe("UPLOAD_SUSPENDED");
    expect(body.until).toBe(inDays(3).toISOString());
    expect(body.permanent).toBe(false);
    expect(body.error).toContain("uploading");
  });

  it("reports null until for a permanent restriction", () => {
    const body = restrictionErrorBody("comments", {
      active: true,
      permanent: true,
      until: null,
    });

    expect(body.code).toBe("COMMENT_BANNED");
    expect(body.until).toBeNull();
    expect(body.permanent).toBe(true);
    expect(body.error).toContain("permanently");
  });

  it("describes state for the staff panel", () => {
    expect(
      describeRestriction({ active: false, permanent: false, until: null }),
    ).toBe("Not restricted");
    expect(
      describeRestriction({ active: true, permanent: true, until: null }),
    ).toBe("Permanently restricted");
    expect(
      describeRestriction({
        active: true,
        permanent: false,
        until: "2026-06-18T12:00:00.000Z",
      }),
    ).toBe("Suspended until 2026-06-18T12:00:00.000Z");
  });
});

describe("canModerateUser", () => {
  const admin = { id: "admin-1", role: "admin" };
  const moderator = { id: "mod-1", role: "moderator" };
  const user = { id: "user-1", role: "user" };

  it("refuses anonymous and non-staff callers", () => {
    expect(canModerateUser(null, user).allowed).toBe(false);
    expect(canModerateUser(user, user).allowed).toBe(false);
    expect(canModerateUser({ id: "premium-1", role: "premium" }, user).allowed).toBe(
      false,
    );
  });

  it("refuses any action on your own account", () => {
    const result = canModerateUser(admin, { id: "admin-1", role: "user" });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("own account");
  });

  it("never allows moderation of an admin account", () => {
    expect(canModerateUser(admin, { id: "admin-2", role: "admin" }).allowed).toBe(
      false,
    );
    expect(
      canModerateUser(moderator, { id: "admin-2", role: "admin" }).allowed,
    ).toBe(false);
  });

  it("lets moderators act on user and premium accounts only", () => {
    expect(canModerateUser(moderator, user).allowed).toBe(true);
    expect(
      canModerateUser(moderator, { id: "premium-1", role: "premium" }).allowed,
    ).toBe(true);
    expect(
      canModerateUser(moderator, { id: "mod-2", role: "moderator" }).allowed,
    ).toBe(false);
  });

  it("lets admins act on moderators as well", () => {
    expect(
      canModerateUser(admin, { id: "mod-2", role: "moderator" }).allowed,
    ).toBe(true);
  });

  it("treats a banned account like a regular user (so it can be lifted)", () => {
    const banned = { id: "banned-1", role: "banned" };
    expect(canModerateUser(moderator, banned).allowed).toBe(true);
    expect(canModerateUser(admin, banned).allowed).toBe(true);
  });

  it("requires both ids to resolve the target", () => {
    expect(canModerateUser({ id: null, role: "admin" }, user).allowed).toBe(false);
    expect(canModerateUser(admin, { id: null, role: "user" }).allowed).toBe(false);
  });
});
