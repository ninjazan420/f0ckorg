import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  users: [] as any[],
  safeAuthors: [] as any[],
  safeUploadDocs: [] as any[],
  commentRows: [] as any[],
}));

function queryResult<T>(result: T) {
  const query: any = {
    sort: () => query,
    lean: () => query,
    exec: async () => result,
  };
  return query;
}

vi.mock("@/lib/db/mongodb", () => ({
  default: vi.fn(async () => undefined),
}));
vi.mock("@/app/metadata", () => ({
  siteConfig: { url: "https://f0ck.org", name: "f0ck.org" },
}));
vi.mock("@/models/User", () => ({
  default: { find: vi.fn(() => queryResult(state.users)) },
}));
vi.mock("@/models/Post", () => ({
  default: {
    distinct: vi.fn(async () => state.safeAuthors),
    find: vi.fn(() => queryResult(state.safeUploadDocs)),
  },
}));
vi.mock("@/models/Comment", () => ({
  default: { aggregate: vi.fn(async () => state.commentRows) },
}));
vi.mock("@/models/Tag", () => ({ default: {} }));
vi.mock("@/models/Pool", () => ({ default: {} }));
vi.mock("@/models/Blog", () => ({ default: {} }));

import { getUsersSitemapEntries } from "@/lib/sitemap";

function user(overrides: Record<string, unknown> = {}) {
  return {
    _id: `id_${Math.random().toString(36).slice(2)}`,
    username: "alice",
    bio: "",
    uploads: [],
    role: "user",
    privacySettings: {},
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
    ...overrides,
  };
}

describe("getUsersSitemapEntries privacy/noindex alignment", () => {
  beforeEach(() => {
    state.users = [];
    state.safeAuthors = [];
    state.safeUploadDocs = [];
    state.commentRows = [];
  });

  it("includes profiles with safe uploads, bio or approved comments", async () => {
    state.users = [
      user({ _id: "u1", username: "uploader" }),
      user({ _id: "u2", username: "bio_user", bio: "Hello" }),
      user({ _id: "u3", username: "commenter" }),
    ];
    state.safeAuthors = ["u1"];
    state.commentRows = [{ _id: "u3", count: 2 }];

    const entries = await getUsersSitemapEntries();
    const locs = entries.map((entry) => entry.loc);
    expect(locs).toContain("https://f0ck.org/user/uploader");
    expect(locs).toContain("https://f0ck.org/user/bio_user");
    expect(locs).toContain("https://f0ck.org/user/commenter");
  });

  it("excludes private profiles, search-index opt-outs, banned and empty shells", async () => {
    state.users = [
      user({ _id: "u1", username: "private", privacySettings: { isProfilePrivate: true } }),
      user({ _id: "u2", username: "noindex", privacySettings: { allowSearchIndexing: false } }),
      user({ _id: "u3", username: "banned", role: "banned" }),
      user({ _id: "u4", username: "empty" }),
    ];
    state.safeAuthors = ["u1", "u2", "u3"];

    const entries = await getUsersSitemapEntries();
    expect(entries).toEqual([]);
  });

  it("respects showUploads/showBio/showComments privacy flags", async () => {
    state.users = [
      user({ _id: "u1", username: "hidden_uploads", privacySettings: { showUploads: false } }),
      user({ _id: "u2", username: "hidden_bio", bio: "secret", privacySettings: { showBio: false } }),
      user({ _id: "u3", username: "hidden_comments", privacySettings: { showComments: false } }),
    ];
    state.safeAuthors = ["u1"];
    state.commentRows = [{ _id: "u3", count: 5 }];

    const entries = await getUsersSitemapEntries();
    expect(entries).toEqual([]);
  });

  it("counts legacy uploads-array references to safe posts", async () => {
    state.users = [user({ _id: "u1", username: "legacy", uploads: ["p1"] })];
    state.safeUploadDocs = [{ _id: "p1" }];

    const entries = await getUsersSitemapEntries();
    expect(entries.map((entry) => entry.loc)).toEqual([
      "https://f0ck.org/user/legacy",
    ]);
  });
});
