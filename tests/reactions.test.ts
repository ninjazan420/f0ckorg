import { describe, it, expect, afterEach } from "vitest";
import crypto from "node:crypto";
import {
  REACTION_KINDS,
  applyReactionCountDelta,
  applyReactionMine,
  buildReactionPayload,
  emptyReactionCounts,
  isReactionKind,
  isReactionTargetType,
  normalizeReactionCounts,
  normalizeReactionKinds,
  parseReactionTargetId,
  reactionTotal,
  summarizeReactionCounts,
} from "@/lib/reactions";
import {
  REACTION_COOKIE_MAX_AGE_SECONDS,
  REACTION_COOKIE_NAME,
  REACTION_IDENTITY_SALT_ENV,
  anonymousReactionIdentity,
  createReactionRid,
  hashReactionIdentity,
  isValidReactionRid,
  normalizeUserAgent,
  readReactionRid,
  reactionCookieOptions,
  reactionIdentitySalt,
  signedInReactionIdentity,
} from "@/lib/reaction-identity";

/**
 * Anonymous reactions (7.0.0 workstream F).
 *
 * Only the pure surface is pinned here: kind/target validation, the count and
 * "mine" helpers, the response shape the client depends on, and the identity
 * hashing rules (stable, salted, scoped, never the raw id). The route itself is
 * covered by these helpers because it is a thin wrapper around them — no DB or
 * HTTP mocks needed.
 */

const VALID_RID = "0123456789abcdef0123456789abcdef";
const OTHER_RID = "fedcba9876543210fedcba9876543210";

const ORIGINAL_SALT = process.env[REACTION_IDENTITY_SALT_ENV];

afterEach(() => {
  if (ORIGINAL_SALT === undefined) delete process.env[REACTION_IDENTITY_SALT_ENV];
  else process.env[REACTION_IDENTITY_SALT_ENV] = ORIGINAL_SALT;
});

describe("reaction kind validation", () => {
  it("accepts exactly the five documented kinds", () => {
    expect(REACTION_KINDS).toEqual(["fire", "like", "love", "laugh", "wow"]);
    for (const kind of REACTION_KINDS) {
      expect(isReactionKind(kind)).toBe(true);
    }
  });

  it("rejects unknown, mistyped and empty kinds", () => {
    for (const value of [
      "FIRE",
      "Fire",
      " fire",
      "heart",
      "haha",
      "",
      null,
      undefined,
      0,
      true,
      {},
      ["fire"],
    ]) {
      expect(isReactionKind(value)).toBe(false);
    }
  });

  it("accepts only the two documented target types", () => {
    expect(isReactionTargetType("post")).toBe(true);
    expect(isReactionTargetType("comment")).toBe(true);
    for (const value of ["posts", "Post", "", null, undefined, 1, {}]) {
      expect(isReactionTargetType(value)).toBe(false);
    }
  });
});

describe("parseReactionTargetId", () => {
  it("accepts numeric post ids and ObjectIds", () => {
    expect(parseReactionTargetId("1234")).toBe("1234");
    expect(parseReactionTargetId(1234)).toBe("1234");
    expect(parseReactionTargetId(" 507f1f77bcf86cd799439011 ")).toBe(
      "507f1f77bcf86cd799439011",
    );
  });

  it("rejects empty, oversized and hostile values", () => {
    expect(parseReactionTargetId("")).toBeNull();
    expect(parseReactionTargetId("   ")).toBeNull();
    expect(parseReactionTargetId(null)).toBeNull();
    expect(parseReactionTargetId(undefined)).toBeNull();
    expect(parseReactionTargetId({})).toBeNull();
    // Long but valid: a rotated AD token (~110 chars) must survive parsing.
    expect(parseReactionTargetId("a".repeat(110))).toBe("a".repeat(110));
    expect(parseReactionTargetId("a".repeat(161))).toBeNull();
    expect(parseReactionTargetId("1;drop")).toBeNull();
    expect(parseReactionTargetId("../../etc/passwd")).toBeNull();
    expect(parseReactionTargetId("$ne")).toBeNull();
  });
});

describe("count helpers", () => {
  it("always returns every kind", () => {
    expect(emptyReactionCounts()).toEqual({
      fire: 0,
      like: 0,
      love: 0,
      laugh: 0,
      wow: 0,
    });
  });

  it("clamps malformed values and drops unknown keys", () => {
    const counts = normalizeReactionCounts({
      fire: 3,
      like: -7,
      love: Number.NaN,
      laugh: "12" as unknown as number,
      wow: null,
      bogus: 99,
    });
    expect(counts).toEqual({ fire: 3, like: 0, love: 0, laugh: 12, wow: 0 });
  });

  it("summarizes aggregation rows and ignores unknown kinds", () => {
    const counts = summarizeReactionCounts([
      { _id: "fire", count: 3 },
      { _id: "wow", count: 1 },
      { _id: "haha", count: 40 },
      { kind: "like", count: 2 },
    ]);
    expect(counts).toEqual({ fire: 3, like: 2, love: 0, laugh: 0, wow: 1 });
    expect(reactionTotal(counts)).toBe(6);
  });

  it("treats missing / broken rows as zero", () => {
    expect(summarizeReactionCounts(null)).toEqual(emptyReactionCounts());
    expect(summarizeReactionCounts([])).toEqual(emptyReactionCounts());
    expect(summarizeReactionCounts([{ _id: "fire", count: -5 }])).toEqual({
      ...emptyReactionCounts(),
      fire: 0,
    });
  });

  it("applies a ±1 delta without going negative", () => {
    expect(applyReactionCountDelta({ fire: 0 }, "fire", 1)).toEqual({
      ...emptyReactionCounts(),
      fire: 1,
    });
    expect(applyReactionCountDelta({ fire: 0 }, "fire", -1)).toEqual(
      emptyReactionCounts(),
    );
    expect(applyReactionCountDelta({ fire: 4 }, "fire", -1)).toEqual({
      ...emptyReactionCounts(),
      fire: 3,
    });
    // Unknown kinds are no-ops, never a crash.
    expect(
      applyReactionCountDelta({ fire: 1 }, "haha" as never, 1),
    ).toEqual({ ...emptyReactionCounts(), fire: 1 });
  });

  it("adds and removes kinds from the caller's list, in canonical order", () => {
    expect(applyReactionMine([], "wow", true)).toEqual(["wow"]);
    expect(applyReactionMine(["wow"], "fire", true)).toEqual(["fire", "wow"]);
    expect(applyReactionMine(["fire", "wow"], "fire", false)).toEqual(["wow"]);
    expect(applyReactionMine(["fire"], "fire", true)).toEqual(["fire"]);
    expect(applyReactionMine("garbage", "like", true)).toEqual(["like"]);
    expect(normalizeReactionKinds(["like", "nope", "like", 3])).toEqual(["like"]);
  });
});

describe("API payload shape", () => {
  it("returns counts, total and mine in the documented shape", () => {
    const payload = buildReactionPayload({
      targetType: "post",
      targetId: "507f1f77bcf86cd799439011",
      counts: { fire: 2, bogus: 5 } as never,
      mine: ["like", "nope", "like"],
      active: true,
    });

    expect(payload).toEqual({
      targetType: "post",
      targetId: "507f1f77bcf86cd799439011",
      counts: { fire: 2, like: 0, love: 0, laugh: 0, wow: 0 },
      total: 2,
      mine: ["like"],
      active: true,
    });
  });

  it("omits `active` for GET responses", () => {
    const payload = buildReactionPayload({
      targetType: "comment",
      targetId: "507f1f77bcf86cd799439011",
    });
    expect(Object.prototype.hasOwnProperty.call(payload, "active")).toBe(false);
    expect(payload.counts).toEqual(emptyReactionCounts());
    expect(payload.total).toBe(0);
    expect(payload.mine).toEqual([]);
  });
});

describe("reaction identity hashes", () => {
  it("is stable for the same scope and value", async () => {
    expect(await hashReactionIdentity("cookie", VALID_RID)).toBe(
      await hashReactionIdentity("cookie", VALID_RID),
    );
    expect(await hashReactionIdentity("cookie", VALID_RID)).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it("never contains the raw value", async () => {
    const hash = await hashReactionIdentity("cookie", VALID_RID);
    expect(hash).not.toContain(VALID_RID);
    expect((await signedInReactionIdentity("user-1")).identityHash).not.toContain(
      "user-1",
    );
  });

  it("separates the scopes so a user id cannot collide with a rid", async () => {
    const value = "same-value";
    const hashes = new Set([
      await hashReactionIdentity("user", value),
      await hashReactionIdentity("cookie", value),
      await hashReactionIdentity("fingerprint", value),
    ]);
    expect(hashes.size).toBe(3);
  });

  it("changes when the salt changes", async () => {
    const before = await hashReactionIdentity("cookie", VALID_RID);
    process.env[REACTION_IDENTITY_SALT_ENV] = "test-salt-one";
    const after = await hashReactionIdentity("cookie", VALID_RID);
    expect(after).not.toBe(before);
    expect(await hashReactionIdentity("cookie", VALID_RID)).toBe(after);
  });

  it("is a slow KDF, not a plain salted sha256 (CodeQL #19/#20)", async () => {
    process.env[REACTION_IDENTITY_SALT_ENV] = "keyed-test-salt";
    const salt = reactionIdentitySalt();
    const plain = crypto
      .createHash("sha256")
      .update(`${salt}:cookie:${VALID_RID}`)
      .digest("hex");
    expect(await hashReactionIdentity("cookie", VALID_RID)).not.toBe(plain);
  });

  it("falls back to a derived salt when no salt is configured", () => {
    delete process.env[REACTION_IDENTITY_SALT_ENV];
    expect(reactionIdentitySalt()).toMatch(/^[0-9a-f]{64}$/);
    expect(reactionIdentitySalt()).toBe(reactionIdentitySalt());
  });

  it("maps a signed-in user to a user-scoped hash", async () => {
    const first = await signedInReactionIdentity("user-1");
    const second = await signedInReactionIdentity("user-2");
    expect(first.source).toBe("user");
    expect(first.ridToSet).toBeUndefined();
    expect(first.identityHash).not.toBe(second.identityHash);
  });
});

describe("anonymous visitor id (f0ck_rid)", () => {
  it("mints 32-hex ids", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const rid = createReactionRid();
      expect(rid).toMatch(/^[0-9a-f]{32}$/);
      expect(isValidReactionRid(rid)).toBe(true);
      ids.add(rid);
    }
    expect(ids.size).toBe(50);
  });

  it("rejects ids that are not 32 lowercase hex chars", () => {
    for (const value of [
      VALID_RID.toUpperCase(),
      VALID_RID.slice(1),
      `${VALID_RID}0`,
      "",
      "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
      null,
      undefined,
      42,
    ]) {
      expect(isValidReactionRid(value)).toBe(false);
    }
  });

  it("parses the rid out of a Cookie header", () => {
    expect(
      readReactionRid(`next-auth.session-token=x; ${REACTION_COOKIE_NAME}=${VALID_RID}; foo=bar`),
    ).toBe(VALID_RID);
    expect(readReactionRid(`${REACTION_COOKIE_NAME}=${VALID_RID}`)).toBe(VALID_RID);
    expect(readReactionRid(`other=${VALID_RID}`)).toBeNull();
    expect(readReactionRid(`${REACTION_COOKIE_NAME}=not-a-rid`)).toBeNull();
    expect(readReactionRid("")).toBeNull();
    expect(readReactionRid(null)).toBeNull();
    // Oversized headers are refused instead of parsed.
    expect(
      readReactionRid(`${REACTION_COOKIE_NAME}=${"a".repeat(5000)}`),
    ).toBeNull();
  });

  it("uses the cookie identity when a valid rid is presented", async () => {
    const identity = await anonymousReactionIdentity({
      rid: VALID_RID,
      cookieHeader: `${REACTION_COOKIE_NAME}=${VALID_RID}`,
      ip: "203.0.113.7",
      userAgent: "Mozilla/5.0",
    });
    expect(identity.source).toBe("cookie");
    expect(identity.ridToSet).toBeUndefined();
    expect(identity.identityHash).toBe(
      await hashReactionIdentity("cookie", VALID_RID),
    );

    // ip/user-agent must not influence a cookie identity.
    const same = await anonymousReactionIdentity({
      rid: VALID_RID,
      cookieHeader: `${REACTION_COOKIE_NAME}=${VALID_RID}`,
      ip: "198.51.100.9",
      userAgent: "SomethingElse/1.0",
    });
    expect(same.identityHash).toBe(identity.identityHash);
  });

  it("mints a rid for a first visit that has other cookies", async () => {
    const identity = await anonymousReactionIdentity({
      rid: null,
      cookieHeader: "next-auth.session-token=x",
      ip: "203.0.113.7",
      userAgent: "Mozilla/5.0",
    });
    expect(identity.source).toBe("cookie");
    expect(isValidReactionRid(identity.ridToSet)).toBe(true);
    // The hash belongs to the rid that is about to be stored, so the next
    // request (with the cookie) resolves to the same identity.
    expect(identity.identityHash).toBe(
      await hashReactionIdentity("cookie", identity.ridToSet as string),
    );
  });

  it("falls back to a stable ip+user-agent hash when no cookie is sent at all", async () => {
    const first = await anonymousReactionIdentity({
      rid: null,
      cookieHeader: null,
      ip: "203.0.113.7",
      userAgent: "Mozilla/5.0 (Linux; Android 14)",
    });
    const second = await anonymousReactionIdentity({
      rid: null,
      cookieHeader: null,
      ip: "203.0.113.7",
      userAgent: "Mozilla/5.0 (Linux; Android 14)",
    });

    expect(first.source).toBe("fingerprint");
    expect(isValidReactionRid(first.ridToSet)).toBe(true);
    // A double click from a cookie-less client cannot become two identities.
    expect(second.identityHash).toBe(first.identityHash);

    const otherIp = await anonymousReactionIdentity({
      rid: null,
      cookieHeader: null,
      ip: "198.51.100.9",
      userAgent: "Mozilla/5.0 (Linux; Android 14)",
    });
    const otherUa = await anonymousReactionIdentity({
      rid: null,
      cookieHeader: null,
      ip: "203.0.113.7",
      userAgent: "curl/8.0",
    });
    expect(otherIp.identityHash).not.toBe(first.identityHash);
    expect(otherUa.identityHash).not.toBe(first.identityHash);
  });

  it("normalizes the user-agent before hashing", () => {
    expect(normalizeUserAgent("  Mozilla/5.0  ")).toBe("mozilla/5.0");
    expect(normalizeUserAgent(undefined)).toBe("unknown");
    expect(normalizeUserAgent("")).toBe("unknown");
    expect(normalizeUserAgent("x".repeat(1000)).length).toBe(256);
  });

  it("sets a httpOnly, sameSite=lax, one-year cookie", () => {
    const options = reactionCookieOptions();
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
    expect(options.path).toBe("/");
    expect(options.maxAge).toBe(REACTION_COOKIE_MAX_AGE_SECONDS);
    expect(options.maxAge).toBe(31536000);
  });

  it("keeps different visitors apart", async () => {
    const a = await anonymousReactionIdentity({ rid: VALID_RID, cookieHeader: "c=1" });
    const b = await anonymousReactionIdentity({ rid: OTHER_RID, cookieHeader: "c=1" });
    expect(a.identityHash).not.toBe(b.identityHash);
  });
});
