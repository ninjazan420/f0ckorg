import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JsonLdScript } from "@/components/JsonLdScript";
import {
  absoluteUrl,
  generateArticleJsonLd,
  generateCollectionPageJsonLd,
  generateDefinedTermJsonLd,
  generateImageObjectJsonLd,
  generateProfilePageJsonLd,
  generateRootJsonLd,
  generateVideoObjectJsonLd,
  jsonLdToScriptHtml,
  shouldEmitPostMediaJsonLd,
  toIsoDate,
} from "@/app/metadata";

const BASE = "https://f0ck.org";

describe("jsonLdToScriptHtml (XSS safety)", () => {
  it("escapes <, >, & and the unicode line separators", () => {
    const out = jsonLdToScriptHtml({
      title: '</script><script>alert(1)</script> & "quoted" \u2028\u2029',
    });
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(out).not.toContain("&");
    expect(out).not.toContain("\u2028");
    expect(out).not.toContain("\u2029");
  });

  it("still round-trips through JSON.parse to the original values", () => {
    const data = { name: "a & b", tag: "</script>", n: 1 };
    expect(JSON.parse(jsonLdToScriptHtml(data))).toEqual(data);
  });
});

describe("generateRootJsonLd (layout)", () => {
  it("emits Organization + WebSite as one @graph", () => {
    const jsonLd = generateRootJsonLd();
    expect(jsonLd["@context"]).toBe("https://schema.org");
    const graph = jsonLd["@graph"] as Array<Record<string, unknown>>;
    expect(graph.map((n) => n["@type"])).toEqual(["Organization", "WebSite"]);
  });

  it("links publisher and uses a real, hosted logo asset", () => {
    const graph = generateRootJsonLd()["@graph"] as Array<Record<string, unknown>>;
    const org = graph[0];
    const site = graph[1];
    expect(site.publisher).toEqual({ "@id": `${BASE}/#organization` });
    const logo = org.logo as Record<string, unknown>;
    expect(logo.url).toBe(`${BASE}/logos/1.png`);
    expect(logo.width).toBeGreaterThan(112);
    expect(logo.height).toBeGreaterThan(112);
  });

  it("keeps the SearchAction pointing at the posts search", () => {
    const graph = generateRootJsonLd()["@graph"] as Array<Record<string, unknown>>;
    const action = graph[1].potentialAction as Record<string, unknown>;
    expect(action["@type"]).toBe("SearchAction");
    expect(action.target).toBe(`${BASE}/posts?search={search_term_string}`);
  });
});

describe("generateImageObjectJsonLd", () => {
  it("uses real width/height from Post.meta", () => {
    const jsonLd = generateImageObjectJsonLd({
      title: "cat.png",
      contentUrl: `${BASE}/uploads/original/1.jpg`,
      pageUrl: `${BASE}/post/1`,
      width: 1920,
      height: 1080,
      datePublished: "2026-01-02T03:04:05.000Z",
    });
    expect(jsonLd["@type"]).toBe("ImageObject");
    expect(jsonLd.contentUrl).toBe(`${BASE}/uploads/original/1.jpg`);
    expect(jsonLd.width).toBe(1920);
    expect(jsonLd.height).toBe(1080);
  });

  it("omits width/height when the upload did not record them", () => {
    const jsonLd = generateImageObjectJsonLd({
      title: "cat.png",
      contentUrl: `${BASE}/uploads/original/1.jpg`,
      pageUrl: `${BASE}/post/1`,
      width: 0,
      height: 0,
    });
    expect(jsonLd.width).toBeUndefined();
    expect(jsonLd.height).toBeUndefined();
  });

  it("references the uploader as Person with a profile URL", () => {
    const jsonLd = generateImageObjectJsonLd({
      title: "t",
      contentUrl: `${BASE}/uploads/original/1.jpg`,
      pageUrl: `${BASE}/post/1`,
      authorName: "alice",
    });
    expect(jsonLd.author).toEqual({
      "@type": "Person",
      name: "alice",
      url: `${BASE}/user/alice`,
    });
  });

  it("never fabricates ratings, prices or aggregates", () => {
    const jsonLd = generateImageObjectJsonLd({
      title: "t",
      contentUrl: `${BASE}/uploads/original/1.jpg`,
      pageUrl: `${BASE}/post/1`,
      authorName: "alice",
    });
    const dump = JSON.stringify(jsonLd);
    for (const forbidden of [
      "aggregateRating",
      "ratingValue",
      "reviewCount",
      "price",
      "offers",
      "interactionStatistic",
    ]) {
      expect(dump).not.toContain(forbidden);
    }
  });
});

describe("generateVideoObjectJsonLd", () => {
  it("emits the Google-required video fields", () => {
    const jsonLd = generateVideoObjectJsonLd({
      title: "funny clip",
      contentUrl: `${BASE}/uploads/original/2.mp4`,
      thumbnailUrl: `${BASE}/uploads/thumbnails/thumb_2.jpg`,
      pageUrl: `${BASE}/post/2`,
      datePublished: "2026-02-03T04:05:06.000Z",
    });
    expect(jsonLd["@type"]).toBe("VideoObject");
    expect(jsonLd["@id"]).toBe(`${BASE}/post/2#video`);
    expect(jsonLd.mainEntityOfPage).toEqual({
      "@type": "WebPage",
      "@id": `${BASE}/post/2`,
    });
    expect(jsonLd.contentUrl).toBe(`${BASE}/uploads/original/2.mp4`);
    expect(jsonLd.thumbnailUrl).toBe(`${BASE}/uploads/thumbnails/thumb_2.jpg`);
    expect(jsonLd.uploadDate).toBe("2026-02-03T04:05:06.000Z");
  });

  it("does not invent a duration", () => {
    const jsonLd = generateVideoObjectJsonLd({
      title: "clip",
      contentUrl: `${BASE}/uploads/original/2.mp4`,
      pageUrl: `${BASE}/post/2`,
    });
    expect(jsonLd.duration).toBeUndefined();
    expect(jsonLd.thumbnailUrl).toBeUndefined();
  });

  it("emits an ISO-8601 duration only when a real value is supplied", () => {
    const withDuration = generateVideoObjectJsonLd({
      title: "clip",
      contentUrl: `${BASE}/uploads/original/2.mp4`,
      pageUrl: `${BASE}/post/2`,
      durationSeconds: 125.4,
    });
    expect(withDuration.duration).toBe("PT125S");

    const invalid = generateVideoObjectJsonLd({
      title: "clip",
      contentUrl: `${BASE}/uploads/original/2.mp4`,
      pageUrl: `${BASE}/post/2`,
      durationSeconds: 0,
    });
    expect(invalid.duration).toBeUndefined();
  });
});

describe("shouldEmitPostMediaJsonLd", () => {
  it("emits media JSON-LD only for safe posts with a real file", () => {
    expect(shouldEmitPostMediaJsonLd("safe", "/uploads/original/1.jpg")).toBe(true);
    // Sketchy posts are blurred for anonymous visitors and excluded from
    // search/image indexing (noindex, removed from sitemaps).
    expect(shouldEmitPostMediaJsonLd("sketchy", "/uploads/original/1.jpg")).toBe(false);
    expect(shouldEmitPostMediaJsonLd("unsafe", "/uploads/original/1.jpg")).toBe(false);
    expect(shouldEmitPostMediaJsonLd("safe", "")).toBe(false);
    expect(shouldEmitPostMediaJsonLd("safe", undefined)).toBe(false);
    expect(shouldEmitPostMediaJsonLd(undefined, "/uploads/original/1.jpg")).toBe(false);
  });
});

describe("generateCollectionPageJsonLd", () => {
  it("builds mainEntity ItemList with real positions and urls", () => {
    const jsonLd = generateCollectionPageJsonLd({
      name: "Posts | f0ck.org",
      url: `${BASE}/posts`,
      numberOfItems: 1337,
      items: [
        { name: "a", url: `${BASE}/post/10` },
        { name: "b", url: `${BASE}/post/9` },
      ],
    });

    expect(jsonLd["@type"]).toBe("CollectionPage");
    expect(jsonLd.numberOfItems).toBe(1337);
    const list = jsonLd.mainEntity as Record<string, unknown>;
    expect(list["@type"]).toBe("ItemList");
    expect(list.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "a", url: `${BASE}/post/10` },
      { "@type": "ListItem", position: 2, name: "b", url: `${BASE}/post/9` },
    ]);
  });

  it("degrades to a plain CollectionPage when no items are known", () => {
    const jsonLd = generateCollectionPageJsonLd({
      name: "Tags | f0ck.org",
      url: `${BASE}/tags`,
    });
    expect(jsonLd.mainEntity).toBeUndefined();
    expect(jsonLd.numberOfItems).toBeUndefined();
  });
});

describe("generateDefinedTermJsonLd", () => {
  it("describes a tag as DefinedTerm inside the website term set", () => {
    const jsonLd = generateDefinedTermJsonLd("cats", `${BASE}/tag/cats`);
    expect(jsonLd["@type"]).toBe("DefinedTerm");
    expect(jsonLd.name).toBe("cats");
    expect(jsonLd.inDefinedTermSet).toEqual({ "@id": `${BASE}/#website` });
  });
});

describe("generateProfilePageJsonLd", () => {
  it("emits ProfilePage with mainEntity Person", () => {
    const jsonLd = generateProfilePageJsonLd({
      username: "alice",
      url: `${BASE}/user/alice`,
      description: "hello",
    });
    expect(jsonLd["@type"]).toBe("ProfilePage");
    const person = jsonLd.mainEntity as Record<string, unknown>;
    expect(person["@type"]).toBe("Person");
    expect(person.name).toBe("alice");
    expect(person.url).toBe(`${BASE}/user/alice`);
    const image = person.image as Record<string, unknown>;
    expect(image.url).toContain("/api/user/default-avatar?username=alice");
  });

  it("uses the real avatar when the user has one", () => {
    const jsonLd = generateProfilePageJsonLd({
      username: "alice",
      url: `${BASE}/user/alice`,
      image: "/uploads/avatars/x.png",
    });
    const person = jsonLd.mainEntity as Record<string, unknown>;
    const image = person.image as Record<string, unknown>;
    expect(image.url).toBe(`${BASE}/uploads/avatars/x.png`);
  });
});

describe("generateArticleJsonLd", () => {
  it("is complete for Google Article rich results", () => {
    const jsonLd = generateArticleJsonLd({
      title: "Release 5.9.0",
      description: "canonical fix",
      url: `${BASE}/f0ck/blog/5-9-0`,
      image: "/some/image.png",
      datePublished: "2026-10-01T10:00:00.000Z",
      dateModified: "2026-10-02T10:00:00.000Z",
      authorName: "alice",
      authorUrl: `${BASE}/user/alice`,
      keywords: ["release", "seo"],
    });

    expect(jsonLd["@type"]).toBe("Article");
    expect(jsonLd.headline).toBe("Release 5.9.0");
    expect(jsonLd.description).toBe("canonical fix");
    expect(jsonLd.image).toEqual([`${BASE}/some/image.png`]);
    expect(jsonLd.datePublished).toBe("2026-10-01T10:00:00.000Z");
    expect(jsonLd.dateModified).toBe("2026-10-02T10:00:00.000Z");
    expect(jsonLd.author).toEqual({
      "@type": "Person",
      name: "alice",
      url: `${BASE}/user/alice`,
    });

    const publisher = jsonLd.publisher as Record<string, unknown>;
    expect(publisher["@type"]).toBe("Organization");
    expect(publisher.name).toBe("f0ck.org");
    expect((publisher.logo as Record<string, unknown>).url).toBe(`${BASE}/logos/1.png`);

    expect(jsonLd.mainEntityOfPage).toEqual({
      "@type": "WebPage",
      "@id": `${BASE}/f0ck/blog/5-9-0`,
    });
  });

  it("falls back to the Organization author when no name is known", () => {
    const jsonLd = generateArticleJsonLd({
      title: "t",
      description: "d",
      url: `${BASE}/f0ck/blog/x`,
      datePublished: "2026-10-01T10:00:00.000Z",
    });
    expect(jsonLd.dateModified).toBe("2026-10-01T10:00:00.000Z");
    expect(jsonLd.image).toBeUndefined();
    expect(jsonLd.author).toEqual({
      "@type": "Organization",
      name: "f0ck.org",
      url: BASE,
    });
  });

  it("falls back to a modified date when none is given", () => {
    const jsonLd = generateArticleJsonLd({
      title: "t",
      description: "d",
      url: `${BASE}/f0ck/blog/x`,
      datePublished: "2026-10-01T10:00:00.000Z",
    });
    expect(jsonLd.dateModified).toBe("2026-10-01T10:00:00.000Z");
    expect(jsonLd.image).toBeUndefined();
  });
});

describe("JsonLdScript (SSR output)", () => {
  it("renders a literal <script type=\"application/ld+json\"> block", () => {
    const html = renderToStaticMarkup(
      createElement(JsonLdScript, {
        id: "json-ld-post",
        data: generateImageObjectJsonLd({
          title: "cat",
          contentUrl: `${BASE}/uploads/original/1.jpg`,
          pageUrl: `${BASE}/post/1`,
        }),
      }),
    );
    expect(html).toContain('<script id="json-ld-post" type="application/ld+json">');
    expect(html).toContain('"@type":"ImageObject"');
  });

  it("does not let user content break out of the script block", () => {
    const html = renderToStaticMarkup(
      createElement(JsonLdScript, {
        id: "json-ld-xss",
        data: { name: '</script><script>alert(1)</script>' },
      }),
    );
    expect(html).not.toContain("</script><script>");
    expect(html.match(/<script/g)?.length).toBe(1);
    expect(html.match(/<\/script>/g)?.length).toBe(1);
  });

  it("renders nothing when there is no data (private/unsafe content)", () => {
    expect(
      renderToStaticMarkup(createElement(JsonLdScript, { id: "x", data: null })),
    ).toBe("");
    expect(
      renderToStaticMarkup(createElement(JsonLdScript, { id: "x", data: undefined })),
    ).toBe("");
  });
});

describe("url helpers", () => {
  it("absoluteUrl passes through http(s) and prefixes relative paths", () => {
    expect(absoluteUrl("https://cdn.example/x.png")).toBe("https://cdn.example/x.png");
    expect(absoluteUrl("/uploads/a.png")).toBe(`${BASE}/uploads/a.png`);
    expect(absoluteUrl("uploads/a.png")).toBe(`${BASE}/uploads/a.png`);
    expect(absoluteUrl("")).toBeUndefined();
    expect(absoluteUrl(null)).toBeUndefined();
  });

  it("toIsoDate rejects invalid dates instead of emitting them", () => {
    expect(toIsoDate("2026-01-02T03:04:05.000Z")).toBe("2026-01-02T03:04:05.000Z");
    expect(toIsoDate(new Date("2026-01-02T03:04:05.000Z"))).toBe(
      "2026-01-02T03:04:05.000Z",
    );
    expect(toIsoDate("not-a-date")).toBeUndefined();
    expect(toIsoDate(new Date("nope"))).toBeUndefined();
    expect(toIsoDate(undefined)).toBeUndefined();
  });
});
