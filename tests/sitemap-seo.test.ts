import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  posts: [] as any[],
  tagAgg: [] as any[],
  tagRows: [] as any[],
}));

function queryResult<T>(result: T) {
  const query: any = {
    sort: () => query,
    lean: () => query,
    exec: async () => result,
    then: (resolve: (value: T) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return query;
}

vi.mock("@/lib/db/mongodb", () => ({
  default: vi.fn(async () => undefined),
}));
vi.mock("@/app/metadata", () => ({
  siteConfig: { url: "https://f0ck.org", name: "f0ck.org" },
}));
vi.mock("@/models/Post", () => ({
  default: {
    find: vi.fn(() => queryResult(state.posts)),
    aggregate: vi.fn(async () => state.tagAgg),
  },
}));
vi.mock("@/models/Tag", () => ({
  default: {
    find: vi.fn(() => queryResult(state.tagRows)),
  },
}));
vi.mock("@/models/User", () => ({ default: {} }));
vi.mock("@/models/Pool", () => ({ default: {} }));
vi.mock("@/models/Comment", () => ({ default: {} }));
vi.mock("@/models/Blog", () => ({ default: {} }));

import Tag from "@/models/Tag";
import { buildSitemapXml, getPostsSitemapEntries, getTagsSitemapEntries } from "@/lib/sitemap";
import {
  hasSeoQueryParams,
  isFilteredListView,
  isTagIndexable,
} from "@/lib/seo-policy";

describe("video sitemap support", () => {
  it("emits the video namespace and <video:video> entries", () => {
    const xml = buildSitemapXml([
      {
        loc: "https://f0ck.org/post/1898",
        lastmod: "2026-12-26",
        videos: [
          {
            contentLoc: "https://f0ck.org/uploads/original/4749.mp4",
            thumbnailLoc: "https://f0ck.org/uploads/thumbnails/thumb_4749.jpg",
            title: "Comic meme & clip",
            description: "Comic clip <safe>",
            duration: 10,
            publicationDate: "2026-12-26T13:20:59.000Z",
          },
        ],
      },
    ]);

    expect(xml).toContain('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"');
    expect(xml).toContain("<video:content_loc>https://f0ck.org/uploads/original/4749.mp4</video:content_loc>");
    expect(xml).toContain("<video:thumbnail_loc>https://f0ck.org/uploads/thumbnails/thumb_4749.jpg</video:thumbnail_loc>");
    expect(xml).toContain("<video:title>Comic meme &amp; clip</video:title>");
    expect(xml).toContain("<video:description>Comic clip &lt;safe&gt;</video:description>");
    expect(xml).toContain("<video:duration>10</video:duration>");
    expect(xml).toContain("<video:publication_date>2026-12-26T13:20:59.000Z</video:publication_date>");
  });

  it("omits invalid video entries and keeps plain sitemaps namespace-free", () => {
    const plain = buildSitemapXml([
      { loc: "https://f0ck.org/posts" },
      {
        loc: "https://f0ck.org/post/1",
        videos: [{ contentLoc: "https://f0ck.org/x.mp4", thumbnailLoc: "", title: "x", description: "y" }],
      },
    ]);
    expect(plain).not.toContain("xmlns:video");
    expect(plain).not.toContain("<video:video>");
  });

  it("builds video entries from safe posts and skips image-only posts", async () => {
    state.posts = [
      {
        id: 1898,
        title: "shut mouth",
        tags: ["comic", "bus", "horn"],
        imageUrl: "/uploads/original/4749.mp4",
        thumbnailUrl: "/uploads/thumbnails/thumb_4749.jpg",
        uploaderName: "ninja",
        createdAt: new Date("2026-12-26T13:20:59.000Z"),
        updatedAt: new Date("2026-12-26T13:21:00.000Z"),
        meta: { isVideo: true, duration: 10.4 },
      },
      {
        id: 1897,
        title: "SnapInsta.to huge filename.mp4",
        tags: ["meme", "funny"],
        imageUrl: "/uploads/original/6635.mp4",
        thumbnailUrl: "/uploads/thumbnails/thumb_6635.jpg",
        createdAt: new Date("2026-12-24T11:13:13.000Z"),
        updatedAt: new Date("2026-12-24T11:13:13.000Z"),
        meta: { isVideo: true },
      },
      {
        id: 2,
        title: "image post",
        tags: ["pic"],
        imageUrl: "/uploads/original/1.webp",
        thumbnailUrl: "/uploads/thumbnails/1.jpg",
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        updatedAt: new Date("2026-12-20T00:00:00.000Z"),
        meta: { isVideo: false },
      },
    ];

    const entries = await getPostsSitemapEntries();
    const videoEntry = entries.find((e) => e.loc.endsWith("/post/1898"));
    const longTitleEntry = entries.find((e) => e.loc.endsWith("/post/1897"));
    const imageEntry = entries.find((e) => e.loc.endsWith("/post/2"));
    expect(videoEntry?.videos?.[0]).toMatchObject({
      contentLoc: "https://f0ck.org/uploads/original/4749.mp4",
      thumbnailLoc: "https://f0ck.org/uploads/thumbnails/thumb_4749.jpg",
      title: "shut mouth",
      duration: 10,
    });
    expect(videoEntry?.videos?.[0].description).toContain("comic, bus, horn");
    expect(longTitleEntry?.videos?.[0].title).toBe("Video #1897");
    expect(longTitleEntry?.videos?.[0].duration).toBeUndefined();
    expect(imageEntry?.videos).toBeUndefined();
    expect(imageEntry?.images?.[0].loc).toBe("https://f0ck.org/uploads/original/1.webp");
  });

  it("submits every tag with at least one safe post", async () => {
    state.tagAgg = [
      { _id: "spongebob", posts: 7 },
      { _id: "one_post", posts: 1 },
      { _id: "thin_zero", posts: 0 },
    ];
    state.tagRows = [
      {
        name: "spongebob",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-02T00:00:00Z"),
      },
      {
        name: "one_post",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-02T00:00:00Z"),
      },
    ];

    const entries = await getTagsSitemapEntries();
    expect(entries.map((e) => e.loc)).toEqual([
      "https://f0ck.org/tag/spongebob",
      "https://f0ck.org/tag/one_post",
    ]);
    const findCall = vi.mocked(Tag.find).mock.calls.at(-1)?.[0] as any;
    expect(findCall.name.$in).toEqual(["spongebob", "one_post"]);
    expect(findCall.name.$in).not.toContain("thin_zero");
  });
});

describe("SEO query/tag helpers", () => {
  it("detects only non-empty query params", () => {
    expect(hasSeoQueryParams({})).toBe(false);
    expect(hasSeoQueryParams({ search: "   " })).toBe(false);
    expect(hasSeoQueryParams({ author: "Yuti" })).toBe(true);
    expect(hasSeoQueryParams({ _rsc: "abc" }, ["_rsc"])).toBe(false);
  });

  it("uses the shared minimum tag count", () => {
    expect(isTagIndexable(0)).toBe(false);
    expect(isTagIndexable(1)).toBe(true);
    expect(isTagIndexable(2)).toBe(true);
    expect(isTagIndexable(3)).toBe(true);
  });

  it("marks only filtered list views for X-Robots-Tag noindex", () => {
    expect(isFilteredListView("/comments", new URLSearchParams())).toBe(false);
    expect(isFilteredListView("/comments", new URLSearchParams("_rsc=abc"))).toBe(false);
    expect(isFilteredListView("/comments", new URLSearchParams("author=Yuti"))).toBe(true);
    expect(isFilteredListView("/users", new URLSearchParams())).toBe(false);
    expect(isFilteredListView("/users", new URLSearchParams("search=ninja"))).toBe(true);
    expect(isFilteredListView("/tags", new URLSearchParams("sort=trending"))).toBe(true);
    expect(isFilteredListView("/pools", new URLSearchParams("creator=x"))).toBe(true);
    // Pagination on /posts is still an indexable page; filters are not.
    expect(isFilteredListView("/posts", new URLSearchParams())).toBe(false);
    expect(isFilteredListView("/posts", new URLSearchParams("page=2"))).toBe(false);
    expect(isFilteredListView("/posts", new URLSearchParams("_rsc=abc&page=2"))).toBe(false);
    expect(isFilteredListView("/posts", new URLSearchParams("search=cat"))).toBe(true);
    expect(isFilteredListView("/post/1898", new URLSearchParams("x=1"))).toBe(false);
  });
});
