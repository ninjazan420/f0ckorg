import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isSelfFollow,
  resolveFollowToggle,
  parseFollowListQuery,
} from "@/lib/follow";
import {
  isNotificationTypeEnabled,
  notificationTypeToSettingKey,
  sanitizeNotificationSettings,
} from "@/lib/notificationSettings";

// ---------------------------------------------------------------------------
// Mock the persistence layer: the service path is tested without a database.
// ---------------------------------------------------------------------------
const mockState = vi.hoisted(() => ({
  followed: null as any,
  follower: null as any,
  savedNotifications: [] as any[],
}));

vi.mock("@/lib/db/mongodb", () => ({
  default: vi.fn(async () => undefined),
}));

vi.mock("@/models/User", () => {
  const chainFor = (doc: any) => {
    const chain: any = Promise.resolve(doc);
    chain.lean = () => Promise.resolve(doc ? { ...doc } : null);
    return chain;
  };
  return {
    default: {
      findById: vi.fn((id: string) => {
        if (id === "aaaaaaaaaaaaaaaaaaaaaaaa") {
          return { select: () => chainFor(mockState.followed) };
        }
        if (id === "bbbbbbbbbbbbbbbbbbbbbbbb") {
          return { select: () => chainFor(mockState.follower) };
        }
        return { select: () => chainFor(null) };
      }),
    },
  };
});

vi.mock("@/models/Notification", () => {
  return {
    default: class MockNotification {
      doc: any;
      constructor(doc: any) {
        this.doc = doc;
      }
      async save() {
        mockState.savedNotifications.push(this.doc);
        return this;
      }
    },
  };
});

import { NotificationService } from "@/lib/services/notificationService";

const FOLLOWED_ID = "aaaaaaaaaaaaaaaaaaaaaaaa";
const FOLLOWER_ID = "bbbbbbbbbbbbbbbbbbbbbbbb";

beforeEach(() => {
  mockState.savedNotifications = [];
  mockState.followed = {
    _id: FOLLOWED_ID,
    username: "target",
    notificationSettings: { newFollowers: true },
  };
  mockState.follower = {
    _id: FOLLOWER_ID,
    username: "fan",
    name: "Fan",
  };
});

describe("isSelfFollow", () => {
  it("rejects identical ids", () => {
    expect(isSelfFollow("abc", "abc")).toBe(true);
  });

  it("compares case-insensitively", () => {
    expect(isSelfFollow("ABC", "abc")).toBe(true);
  });

  it("allows distinct users", () => {
    expect(isSelfFollow("abc", "def")).toBe(false);
  });
});

describe("resolveFollowToggle", () => {
  it("rejects self-follows", () => {
    expect(
      resolveFollowToggle({
        actorId: "u1",
        targetId: "u1",
        alreadyFollowing: false,
      }),
    ).toEqual({ ok: false, error: "self-follow" });
  });

  it("marks a new follow for notification", () => {
    expect(
      resolveFollowToggle({
        actorId: "u1",
        targetId: "u2",
        alreadyFollowing: false,
      }),
    ).toEqual({ ok: true, following: true, notify: true });
  });

  it("never notifies on re-follow (idempotent, no spam)", () => {
    expect(
      resolveFollowToggle({
        actorId: "u1",
        targetId: "u2",
        alreadyFollowing: true,
      }),
    ).toEqual({ ok: true, following: false, notify: false });
  });
});

describe("parseFollowListQuery", () => {
  it("returns null type without listing params", () => {
    expect(parseFollowListQuery(new URLSearchParams())).toEqual({
      type: null,
      page: 1,
      limit: 20,
    });
  });

  it("accepts followers/following with pagination", () => {
    expect(
      parseFollowListQuery(
        new URLSearchParams("type=followers&page=2&limit=10"),
      ),
    ).toEqual({ type: "followers", page: 2, limit: 10 });
  });

  it("clamps limit and page (spam hardening)", () => {
    const q = parseFollowListQuery(
      new URLSearchParams("type=following&page=-3&limit=5000"),
    );
    expect(q).toEqual({ type: "following", page: 1, limit: 50 });
  });

  it("rejects unknown list types", () => {
    expect(
      parseFollowListQuery(new URLSearchParams("type=admins")).type,
    ).toBeNull();
  });
});

describe("follow notification preference gate", () => {
  it("maps the follow type to the newFollowers key", () => {
    expect(notificationTypeToSettingKey("follow")).toBe("newFollowers");
  });

  it("defaults to enabled when settings are missing (default on)", () => {
    expect(isNotificationTypeEnabled(undefined, "follow")).toBe(true);
    expect(isNotificationTypeEnabled({}, "follow")).toBe(true);
  });

  it("respects an explicit opt-out", () => {
    expect(
      isNotificationTypeEnabled({ newFollowers: false }, "follow"),
    ).toBe(false);
    expect(
      isNotificationTypeEnabled({ newFollowers: true }, "follow"),
    ).toBe(true);
  });

  it("sanitize keeps the newFollowers key and drops unknown keys", () => {
    const out = sanitizeNotificationSettings({
      newFollowers: false,
      bogus: true,
    });
    expect(out.newFollowers).toBe(false);
    expect((out as any).bogus).toBeUndefined();
  });
});

describe("NotificationService.notifyNewFollower", () => {
  it("creates a follow notification linking to the follower profile", async () => {
    await NotificationService.notifyNewFollower(FOLLOWED_ID, FOLLOWER_ID);
    expect(mockState.savedNotifications).toHaveLength(1);
    const doc = mockState.savedNotifications[0];
    expect(doc.type).toBe("follow");
    expect(doc.relatedModel).toBe("User");
    expect(doc.data.actorUsername).toBe("fan");
    expect(doc.data.followerUsername).toBe("fan");
  });

  it("creates the notification when prefs are missing (default on)", async () => {
    mockState.followed = { _id: FOLLOWED_ID, username: "target" };
    await NotificationService.notifyNewFollower(FOLLOWED_ID, FOLLOWER_ID);
    expect(mockState.savedNotifications).toHaveLength(1);
  });

  it("skips the notification on explicit opt-out", async () => {
    mockState.followed = {
      _id: FOLLOWED_ID,
      username: "target",
      notificationSettings: { newFollowers: false },
    };
    await NotificationService.notifyNewFollower(FOLLOWED_ID, FOLLOWER_ID);
    expect(mockState.savedNotifications).toHaveLength(0);
  });

  it("never notifies on self-follow", async () => {
    await NotificationService.notifyNewFollower(FOLLOWED_ID, FOLLOWED_ID);
    expect(mockState.savedNotifications).toHaveLength(0);
  });

  it("does nothing when the follower does not exist", async () => {
    mockState.follower = null;
    await NotificationService.notifyNewFollower(FOLLOWED_ID, FOLLOWER_ID);
    expect(mockState.savedNotifications).toHaveLength(0);
  });
});
