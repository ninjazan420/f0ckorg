import { describe, it, expect } from "vitest";
import {
  PUBLIC_VISITOR_LIMIT,
  canSeeVisitorList,
  dedupePublicVisits,
  isInvisibleBrowsingEffective,
  isVisitPublic,
  sanitizeVisitorForPublic,
  selectPublicVisitors,
  shouldRecordVisit,
  type ProfileVisitLike,
  type VisitorUserLike,
} from "@/lib/profile-visits";

/**
 * Pins the 7.1 visitor rules: only the newest 8 distinct public visitors
 * are ever shown, invisible (premium) and self visits never surface, a
 * hidden/private list stays hidden for everyone except the owner, and
 * sanitizing leaks no private user fields.
 */

const PROFILE_ID = "profile-1";
const BASE = new Date("2026-06-15T12:00:00.000Z").getTime();
const at = (minutes: number) => new Date(BASE + minutes * 60_000);

function visit(
  visitorId: string,
  minutes: number,
  extra: Partial<ProfileVisitLike> = {},
): ProfileVisitLike {
  return {
    visitorId,
    profileId: PROFILE_ID,
    visitedAt: at(minutes),
    anonymous: false,
    hiddenFromPublic: false,
    ...extra,
  };
}

describe("shouldRecordVisit", () => {
  it("records a logged-in visitor on someone else's profile", () => {
    expect(shouldRecordVisit({ visitorId: "alice", profileId: PROFILE_ID })).toBe(true);
  });

  it("never records anonymous visits", () => {
    expect(shouldRecordVisit({ visitorId: null, profileId: PROFILE_ID })).toBe(false);
    expect(shouldRecordVisit({ visitorId: undefined, profileId: PROFILE_ID })).toBe(false);
    expect(
      shouldRecordVisit({ visitorId: "alice", profileId: PROFILE_ID, anonymous: true }),
    ).toBe(false);
  });

  it("never records self-visits or banned visitors", () => {
    expect(shouldRecordVisit({ visitorId: PROFILE_ID, profileId: PROFILE_ID })).toBe(false);
    expect(
      shouldRecordVisit({ visitorId: "alice", profileId: PROFILE_ID, visitorRole: "banned" }),
    ).toBe(false);
  });

  it("requires both ids", () => {
    expect(shouldRecordVisit({ visitorId: "alice" })).toBe(false);
    expect(shouldRecordVisit({ profileId: PROFILE_ID })).toBe(false);
    expect(shouldRecordVisit({})).toBe(false);
  });
});

describe("isVisitPublic", () => {
  it("accepts an ordinary identified visit", () => {
    expect(isVisitPublic(visit("alice", 1))).toBe(true);
  });

  it("rejects hidden (invisible browsing), anonymous and visitor-less visits", () => {
    expect(isVisitPublic(visit("alice", 1, { hiddenFromPublic: true }))).toBe(false);
    expect(isVisitPublic(visit("alice", 1, { anonymous: true }))).toBe(false);
    expect(isVisitPublic(visit("alice", 1, { visitorId: null }))).toBe(false);
    expect(isVisitPublic(visit("alice", 1, { visitorId: "" }))).toBe(false);
  });

  it("rejects self-visits and dateless rows (fail closed)", () => {
    expect(isVisitPublic(visit(PROFILE_ID, 1))).toBe(false);
    expect(isVisitPublic(visit("alice", 1, { visitedAt: "not-a-date" }))).toBe(false);
    expect(isVisitPublic(visit("alice", 1, { visitedAt: null }))).toBe(false);
    expect(isVisitPublic(null)).toBe(false);
    expect(isVisitPublic(undefined)).toBe(false);
  });

  it("rejects banned visitors when the role is known", () => {
    expect(isVisitPublic(visit("alice", 1, { visitorRole: "banned" }))).toBe(false);
    expect(isVisitPublic(visit("alice", 1, { visitor: { role: "banned" } }))).toBe(false);
  });
});

describe("isInvisibleBrowsingEffective (premium x setting matrix)", () => {
  const future = new Date(BASE + 30 * 24 * 60 * 60 * 1000);
  const past = new Date(BASE - 24 * 60 * 60 * 1000);
  const withFlag = (user: object) => ({
    ...user,
    privacySettings: { invisibleBrowsing: true },
  });

  it("is effective only for effectively-premium users with the flag on", () => {
    expect(
      isInvisibleBrowsingEffective(
        withFlag({ role: "premium", premium: { isActive: true, endDate: future } }),
        BASE,
      ),
    ).toBe(true);
    // Legacy premium role without a paid period.
    expect(
      isInvisibleBrowsingEffective(withFlag({ role: "premium" }), BASE),
    ).toBe(true);
    // Staff count as premium everywhere else, so they count here too.
    expect(
      isInvisibleBrowsingEffective(withFlag({ role: "admin" }), BASE),
    ).toBe(true);
  });

  it("has no effect without premium — the visit stays public", () => {
    expect(
      isInvisibleBrowsingEffective(withFlag({ role: "user" }), BASE),
    ).toBe(false);
    // Expired subscription: fails closed even though the flag is stored.
    expect(
      isInvisibleBrowsingEffective(
        withFlag({ role: "premium", premium: { isActive: true, endDate: past } }),
        BASE,
      ),
    ).toBe(false);
  });

  it("is off when the flag is false, missing, or the user is gone", () => {
    expect(
      isInvisibleBrowsingEffective(
        { role: "premium", privacySettings: { invisibleBrowsing: false } },
        BASE,
      ),
    ).toBe(false);
    expect(isInvisibleBrowsingEffective({ role: "premium" }, BASE)).toBe(false);
    expect(isInvisibleBrowsingEffective(null, BASE)).toBe(false);
    expect(isInvisibleBrowsingEffective(undefined, BASE)).toBe(false);
  });

  it("drives the recorded hiddenFromPublic flag end to end", () => {
    // Server stores hiddenFromPublic = isInvisibleBrowsingEffective(...);
    // the reader then drops the visit by identity.
    const premiumInvisible = {
      role: "premium",
      premium: { isActive: true, endDate: future },
      privacySettings: { invisibleBrowsing: true },
    };
    const nonPremiumFlagged = {
      role: "user",
      privacySettings: { invisibleBrowsing: true },
    };

    const hiddenRow = visit("ghost", 10, {
      hiddenFromPublic: isInvisibleBrowsingEffective(premiumInvisible, BASE),
    });
    const publicRow = visit("visible", 9, {
      hiddenFromPublic: isInvisibleBrowsingEffective(nonPremiumFlagged, BASE),
    });

    expect(isVisitPublic(hiddenRow)).toBe(false);
    expect(isVisitPublic(publicRow)).toBe(true);
    expect(selectPublicVisitors([hiddenRow, publicRow])).toEqual([publicRow]);
  });
});

describe("canSeeVisitorList (profile showVisitors x viewer matrix)", () => {
  const profile = (privacySettings?: object) => ({
    _id: PROFILE_ID,
    ...(privacySettings ? { privacySettings } : {}),
  });

  it("is visible by default, also to anonymous viewers", () => {
    expect(canSeeVisitorList(profile(), null)).toBe(true);
    expect(canSeeVisitorList(profile({ showVisitors: true }), "someone")).toBe(true);
  });

  it("hides the list from everyone but the owner when showVisitors is off", () => {
    const hidden = profile({ showVisitors: false });
    expect(canSeeVisitorList(hidden, "someone")).toBe(false);
    expect(canSeeVisitorList(hidden, null)).toBe(false);
    expect(canSeeVisitorList(hidden, PROFILE_ID)).toBe(true);
    expect(canSeeVisitorList(hidden, { id: PROFILE_ID })).toBe(true);
  });

  it("hides a private profile's list from everyone but the owner", () => {
    const priv = profile({ isProfilePrivate: true, showVisitors: true });
    expect(canSeeVisitorList(priv, "someone")).toBe(false);
    expect(canSeeVisitorList(priv, null)).toBe(false);
    expect(canSeeVisitorList(priv, PROFILE_ID)).toBe(true);
  });

  it("fails closed without a profile", () => {
    expect(canSeeVisitorList(null, "someone")).toBe(false);
    expect(canSeeVisitorList(undefined, "someone")).toBe(false);
  });
});

describe("selectPublicVisitors", () => {
  it("returns at most the newest 8 distinct visitors, newest first", () => {
    const visits = Array.from({ length: 10 }, (_, i) => visit(`v${i}`, i));
    const selected = selectPublicVisitors(visits, { profileId: PROFILE_ID });

    expect(selected).toHaveLength(PUBLIC_VISITOR_LIMIT);
    expect(selected.map((v) => v.visitorId)).toEqual([
      "v9", "v8", "v7", "v6", "v5", "v4", "v3", "v2",
    ]);
  });

  it("dedupes per visitor keeping the newest visit (and its position)", () => {
    const visits = [
      visit("alice", 0),
      visit("bob", 15),
      visit("alice", 5),
      visit("alice", 20),
    ];
    const selected = selectPublicVisitors(visits);

    expect(selected.map((v) => v.visitorId)).toEqual(["alice", "bob"]);
    expect(selected[0].visitedAt).toEqual(at(20));
  });

  it("hidden, anonymous and self visits do not consume public slots", () => {
    const visits = [
      visit("ghost", 100, { hiddenFromPublic: true }),
      visit("anon", 99, { anonymous: true }),
      visit(PROFILE_ID, 98),
      ...Array.from({ length: 8 }, (_, i) => visit(`v${i}`, i)),
    ];
    const selected = selectPublicVisitors(visits, { profileId: PROFILE_ID });

    expect(selected.map((v) => v.visitorId)).toEqual([
      "v7", "v6", "v5", "v4", "v3", "v2", "v1", "v0",
    ]);
  });

  it("sorts unsorted input and tolerates empty input", () => {
    const visits = [visit("a", 1), visit("c", 3), visit("b", 2)];
    expect(selectPublicVisitors(visits).map((v) => v.visitorId)).toEqual([
      "c", "b", "a",
    ]);
    expect(selectPublicVisitors([])).toEqual([]);
    expect(selectPublicVisitors(null)).toEqual([]);
    expect(selectPublicVisitors(undefined)).toEqual([]);
  });

  it("honours a smaller limit and hard-caps any larger one at 8", () => {
    const visits = Array.from({ length: 12 }, (_, i) => visit(`v${i}`, i));
    expect(selectPublicVisitors(visits, { limit: 3 })).toHaveLength(3);
    expect(selectPublicVisitors(visits, { limit: 99 })).toHaveLength(8);
    expect(selectPublicVisitors(visits, { limit: 0 })).toEqual([]);
  });

  it("scopes to the given profile when visits carry a profileId", () => {
    const visits = [
      visit("alice", 10),
      { ...visit("bob", 9), profileId: "other-profile" },
    ];
    expect(
      selectPublicVisitors(visits, { profileId: PROFILE_ID }).map(
        (v) => v.visitorId,
      ),
    ).toEqual(["alice"]);
  });
});

describe("dedupePublicVisits (server backfill candidates)", () => {
  it("returns every distinct public visitor without the 8-cap", () => {
    const visits = Array.from({ length: 10 }, (_, i) => visit(`v${i}`, i));
    expect(dedupePublicVisits(visits, PROFILE_ID)).toHaveLength(10);
  });
});

describe("sanitizeVisitorForPublic", () => {
  const day = 24 * 60 * 60 * 1000;

  it("exposes only display fields — no private user data leaks", () => {
    const source = {
      username: "alice",
      avatar: "/uploads/avatars/alice.webp",
      role: "premium",
      email: "alice@example.com",
      password: "secret-hash",
      premium: {
        isActive: true,
        endDate: new Date(Date.now() + day),
        nicknameStyle: { type: "gradient", value: ["#f00", "#00f"] },
        avatarFrame: "gold",
        font: "serif",
        customerId: "cus_secret",
        subscriptionId: "sub_secret",
        invoices: [{ id: "in_1" }],
      },
    } as unknown as VisitorUserLike;

    const visitor = sanitizeVisitorForPublic(source, at(42));

    expect(visitor).toEqual({
      username: "alice",
      avatar: "/uploads/avatars/alice.webp",
      role: "premium",
      isPremium: true,
      nicknameStyle: { type: "gradient", value: ["#f00", "#00f"] },
      avatarFrame: "gold",
      visitedAt: at(42).toISOString(),
    });
    expect(Object.keys(visitor!).sort()).toEqual([
      "avatar", "avatarFrame", "isPremium", "nicknameStyle", "role",
      "username", "visitedAt",
    ]);
  });

  it("normalises missing optionals to null and drops unknown frames", () => {
    const visitor = sanitizeVisitorForPublic(
      {
        username: "bob",
        avatar: "   ",
        role: "user",
        premium: { avatarFrame: "bogus-frame" },
      },
      null,
    );

    expect(visitor).toEqual({
      username: "bob",
      avatar: null,
      role: "user",
      isPremium: false,
      nicknameStyle: null,
      avatarFrame: null,
      visitedAt: null,
    });
  });

  it("reports an expired subscription as not premium", () => {
    const visitor = sanitizeVisitorForPublic({
      username: "carol",
      role: "user",
      premium: {
        isActive: true,
        endDate: new Date(Date.now() - day),
        avatarFrame: "aurora",
      },
    });

    expect(visitor?.isPremium).toBe(false);
    expect(visitor?.avatarFrame).toBe("aurora");
  });

  it("returns null for missing users, blank usernames and banned accounts", () => {
    expect(sanitizeVisitorForPublic(null)).toBeNull();
    expect(sanitizeVisitorForPublic(undefined)).toBeNull();
    expect(sanitizeVisitorForPublic({ username: "  " })).toBeNull();
    expect(sanitizeVisitorForPublic({})).toBeNull();
    expect(
      sanitizeVisitorForPublic({ username: "mallory", role: "banned" }),
    ).toBeNull();
  });

  it("never invents an anonymous fallback identity", () => {
    expect(sanitizeVisitorForPublic({ avatar: "/x.webp" })).toBeNull();
  });
});
