import { describe, expect, it } from "vitest";

import {
  accountBannedErrorBody,
  canModerateUser,
  commentEditBlock,
  describeRestriction,
  evaluateUploadGate,
  isBannedRole,
  isRestrictionDuration,
  normalizeRestriction,
  PERMANENT_RESTRICTION_UNTIL,
  planRestriction,
  readAllRestrictions,
  readOwnRestrictions,
  readRestriction,
  restrictionBlockBody,
  restrictionErrorBody,
  restrictionErrorCode,
  restrictionTimestamp,
  RESTRICTIONS_RATE_LIMITS,
  restrictionsRateLimitKey,
  RESTRICTION_DURATION_DAYS,
  RESTRICTION_FIELDS,
} from "@/lib/user-restrictions";
import { rateLimitLegacy } from "@/lib/rateLimit";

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

describe("comment edit ban (PATCH)", () => {
  const activeCommentBan = {
    commentBanUntil: inDays(3),
    commentBanPermanent: false,
  };

  it("blocks editing while a timed comment ban is active", () => {
    const block = commentEditBlock(activeCommentBan, NOW);
    expect(block).not.toBeNull();
    expect(block?.code).toBe("COMMENT_BANNED");
    expect(block?.until).toBe(inDays(3).toISOString());
    expect(block?.permanent).toBe(false);
  });

  it("blocks editing under a permanent comment ban", () => {
    const block = commentEditBlock(
      { commentBanUntil: PERMANENT_RESTRICTION_UNTIL, commentBanPermanent: true },
      NOW,
    );
    expect(block?.code).toBe("COMMENT_BANNED");
    expect(block?.until).toBeNull();
    expect(block?.permanent).toBe(true);
  });

  it("allows editing once the comment ban has expired", () => {
    expect(
      commentEditBlock(
        { commentBanUntil: inDays(-1), commentBanPermanent: false },
        NOW,
      ),
    ).toBeNull();
    expect(commentEditBlock(null, NOW)).toBeNull();
    expect(commentEditBlock({}, NOW)).toBeNull();
  });

  it("does not block editing for an upload-only suspension", () => {
    const moderation = {
      uploadBanUntil: inDays(5),
      uploadBanPermanent: false,
      commentBanUntil: null,
      commentBanPermanent: false,
    };
    expect(commentEditBlock(moderation, NOW)).toBeNull();
    // ...while the same state still blocks uploads via the shared helper.
    expect(restrictionBlockBody(moderation, "uploads", NOW)?.code).toBe(
      "UPLOAD_SUSPENDED",
    );
  });
});

describe("banned role at the upload gate", () => {
  it("recognises only the exact banned role", () => {
    expect(isBannedRole("banned")).toBe(true);
    expect(isBannedRole("user")).toBe(false);
    expect(isBannedRole("Banned")).toBe(false);
    expect(isBannedRole(null)).toBe(false);
    expect(isBannedRole(undefined)).toBe(false);
  });

  it("reports ACCOUNT_BANNED for a banned account", () => {
    const body = accountBannedErrorBody();
    expect(body.code).toBe("ACCOUNT_BANNED");
    expect(body.error).toContain("banned");
  });

  it("blocks a signed-in banned user even without any timed restriction", () => {
    const gate = evaluateUploadGate({ userId: "user-1", role: "banned" });
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.body.code).toBe("ACCOUNT_BANNED");
  });

  it("reports the banned role ahead of a timed upload suspension", () => {
    const gate = evaluateUploadGate({
      userId: "user-1",
      role: "banned",
      moderation: { uploadBanUntil: inDays(2), uploadBanPermanent: false },
      now: NOW,
    });
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.body.code).toBe("ACCOUNT_BANNED");
  });

  it("still applies the upload suspension to non-banned roles", () => {
    const gate = evaluateUploadGate({
      userId: "user-1",
      role: "user",
      moderation: { uploadBanUntil: inDays(2), uploadBanPermanent: false },
      now: NOW,
    });
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) {
      expect(gate.body.code).toBe("UPLOAD_SUSPENDED");
      if (gate.body.code === "UPLOAD_SUSPENDED") {
        expect(gate.body.until).toBe(inDays(2).toISOString());
      }
    }
  });

  it("allows expired suspensions and ordinary roles", () => {
    expect(
      evaluateUploadGate({
        userId: "user-1",
        role: "user",
        moderation: { uploadBanUntil: inDays(-2), uploadBanPermanent: false },
        now: NOW,
      }).allowed,
    ).toBe(true);
    expect(
      evaluateUploadGate({ userId: "user-1", role: "premium", moderation: {} })
        .allowed,
    ).toBe(true);
  });

  it("keeps anonymous uploads allowed (no proven identity, safe policy)", () => {
    expect(evaluateUploadGate({ userId: null, role: null }).allowed).toBe(true);
    expect(evaluateUploadGate({}).allowed).toBe(true);
  });
});

describe("own restrictions view (GET /api/user)", () => {
  const setAt = new Date(NOW - DAY);

  it("exposes reason and set-at while a timed restriction is active", () => {
    const own = readOwnRestrictions(
      {
        uploadBanUntil: inDays(4),
        uploadBanPermanent: false,
        uploadBanReason: "Repeated spam uploads",
        uploadBanSetAt: setAt,
      },
      NOW,
    );

    expect(own.uploads).toEqual({
      active: true,
      permanent: false,
      until: inDays(4).toISOString(),
      reason: "Repeated spam uploads",
      setAt: setAt.toISOString(),
    });
    expect(own.comments.active).toBe(false);
    expect(own.comments.reason).toBeNull();
  });

  it("exposes the reason for a permanent restriction with no end date", () => {
    const own = readOwnRestrictions(
      {
        commentBanUntil: PERMANENT_RESTRICTION_UNTIL,
        commentBanPermanent: true,
        commentBanReason: "Harassment",
        commentBanSetAt: setAt,
      },
      NOW,
    );

    expect(own.comments).toEqual({
      active: true,
      permanent: true,
      until: null,
      reason: "Harassment",
      setAt: setAt.toISOString(),
    });
  });

  it("hides stale reasons once a restriction has expired", () => {
    const own = readOwnRestrictions(
      {
        uploadBanUntil: inDays(-1),
        uploadBanPermanent: false,
        uploadBanReason: "Old reason",
        uploadBanSetAt: setAt,
      },
      NOW,
    );

    expect(own.uploads).toEqual({
      active: false,
      permanent: false,
      until: null,
      reason: null,
      setAt: null,
    });
  });

  it("reports both pipelines inactive for a legacy document", () => {
    const own = readOwnRestrictions(null, NOW);
    expect(own.uploads.active).toBe(false);
    expect(own.comments.active).toBe(false);
    expect(own.uploads.reason).toBeNull();
    expect(own.comments.setAt).toBeNull();
  });
});

describe("restrictions endpoint rate limits", () => {
  it("budgets reads looser than writes within one minute", () => {
    expect(RESTRICTIONS_RATE_LIMITS.GET).toEqual({ limit: 60, windowSeconds: 60 });
    expect(RESTRICTIONS_RATE_LIMITS.POST).toEqual({
      limit: 30,
      windowSeconds: 60,
    });
  });

  it("keys counters by method, proven user and client IP", () => {
    const getKey = restrictionsRateLimitKey("GET", "mod-1", "203.0.113.7");
    const postKey = restrictionsRateLimitKey("POST", "mod-1", "203.0.113.7");
    expect(getKey).toContain("mod-1");
    expect(getKey).toContain("203.0.113.7");
    expect(getKey).not.toBe(postKey);
    expect(restrictionsRateLimitKey("GET", "mod-2", "203.0.113.7")).not.toBe(getKey);
    expect(restrictionsRateLimitKey("GET", "mod-1", "198.51.100.9")).not.toBe(getKey);
  });

  it("lets the budgeted number of hits through, then answers 429", () => {
    // Unique key: the limiter is process-local, so this bucket starts empty.
    const key = restrictionsRateLimitKey(
      "POST",
      `rate-test-${Date.now()}`,
      "203.0.113.99",
    );
    const { limit, windowSeconds } = RESTRICTIONS_RATE_LIMITS.POST;

    for (let i = 0; i < limit; i += 1) {
      expect(rateLimitLegacy(key, limit, windowSeconds)).toBeNull();
    }

    const blocked = rateLimitLegacy(key, limit, windowSeconds);
    expect(blocked).not.toBeNull();
    expect(blocked?.status).toBe(429);
  });
});
