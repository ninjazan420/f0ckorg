import { describe, expect, it } from "vitest";
import { escapeXml, rfc822, rssXml } from "@/lib/rss";

describe("escapeXml", () => {
  it("escapes every XML metacharacter", () => {
    expect(escapeXml(`& < > " '`)).toBe(
      "&amp; &lt; &gt; &quot; &apos;",
    );
  });

  it("keeps CDATA terminators out of the output", () => {
    const escaped = escapeXml("before ]]> after");
    expect(escaped).toBe("before ]]&gt; after");
    expect(escaped).not.toContain("]]>");
  });

  it("strips characters XML 1.0 forbids", () => {
    expect(escapeXml("ok\u0000\u0008\u001Fbad")).toBe("okbad");
  });

  it("handles null, undefined and non-string values", () => {
    expect(escapeXml(null)).toBe("");
    expect(escapeXml(undefined)).toBe("");
    expect(escapeXml(42)).toBe("42");
  });
});

describe("rfc822", () => {
  it("formats a Date as an RFC-822 UTC timestamp", () => {
    expect(rfc822(new Date("2024-02-29T05:06:07Z"))).toBe(
      "Thu, 29 Feb 2024 05:06:07 +0000",
    );
  });

  it("zero-pads day, hours, minutes and seconds", () => {
    expect(rfc822(new Date("2024-01-05T00:00:00Z"))).toBe(
      "Fri, 05 Jan 2024 00:00:00 +0000",
    );
  });

  it("accepts ISO strings and numeric timestamps", () => {
    expect(rfc822("2024-02-29T05:06:07Z")).toBe(
      "Thu, 29 Feb 2024 05:06:07 +0000",
    );
    expect(rfc822(0)).toBe("Thu, 01 Jan 1970 00:00:00 +0000");
  });

  it("falls back to the epoch for invalid dates", () => {
    expect(rfc822("not a date")).toBe("Thu, 01 Jan 1970 00:00:00 +0000");
    expect(rfc822(null)).toBe("Thu, 01 Jan 1970 00:00:00 +0000");
  });
});

describe("rssXml", () => {
  const feed = {
    title: "A & B",
    link: "https://example.test/posts",
    selfUrl: "https://example.test/posts/rss.xml",
    description: "Newest <public> posts",
    items: [
      {
        title: "First ]]> item",
        link: "https://example.test/post/1",
        description: "Hello <world>",
        pubDate: new Date("2024-02-29T05:06:07Z"),
        author: "alice",
        mediaUrl: "https://example.test/media/thumb.jpg",
      },
    ],
  };

  it("builds a valid RSS 2.0 envelope with a self link", () => {
    const xml = rssXml(feed);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain(
      '<atom:link href="https://example.test/posts/rss.xml" rel="self" type="application/rss+xml"/>',
    );
    expect(xml).toContain("<title>A &amp; B</title>");
    expect(xml).toContain("<description>Newest &lt;public&gt; posts</description>");
  });

  it("escapes item fields and keeps the document CDATA-safe", () => {
    const xml = rssXml(feed);
    expect(xml).toContain("<title>First ]]&gt; item</title>");
    expect(xml).toContain("<description>Hello &lt;world&gt;</description>");
    expect(xml).not.toContain("]]>");
  });

  it("emits RFC-822 pubDate, guid, creator and media fields", () => {
    const xml = rssXml(feed);
    expect(xml).toContain("<pubDate>Thu, 29 Feb 2024 05:06:07 +0000</pubDate>");
    expect(xml).toContain(
      '<guid isPermaLink="true">https://example.test/post/1</guid>',
    );
    expect(xml).toContain("<dc:creator>alice</dc:creator>");
    expect(xml).toContain(
      '<media:content url="https://example.test/media/thumb.jpg" type="image/jpeg"/>',
    );
    expect(xml).toContain(
      '<enclosure url="https://example.test/media/thumb.jpg" type="image/jpeg" length="0"/>',
    );
  });

  it("omits media and creator when they are not provided", () => {
    const xml = rssXml({
      title: "Empty",
      link: "https://example.test/empty",
      description: "No items",
      items: [],
    });
    expect(xml).not.toContain("<item>");
    expect(xml).not.toContain("<enclosure");
    expect(xml).not.toContain("<dc:creator>");
    expect(xml).toContain("</channel>");
  });
});
