import { writeFileSync } from 'fs';

const a = String.fromCharCode(38);
const amp = a + 'amp;';
const lt = a + 'lt;';
const gt = a + 'gt;';
const quot = a + 'quot;';
const apos = a + 'apos;';

const content = `import blogPosts from "@/data/blog-posts.json";

interface BlogPost {
  title: string;
  description: string;
  slug: string;
  publishedAt: string;
  coverImage?: string;
  content: string;
}

function escapeXml(str: string): string {
  let result = "";
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    switch (char) {
      case "&":
        result += "${amp}";
        break;
      case "<":
        result += "${lt}";
        break;
      case ">":
        result += "${gt}";
        break;
      case '"':
        result += "${quot}";
        break;
      case "'":
        result += "${apos}";
        break;
      default:
        result += char;
    }
  }
  return result;
}

export async function GET() {
  const siteUrl = "https://f0ck.org";
  const typedPosts = blogPosts as unknown as BlogPost[];

  const items = typedPosts
    .map(
      (post) => \`
    <item>
      <title>\${escapeXml(post.title)}</title>
      <description>\${escapeXml(post.description)}</description>
      <link>\${siteUrl}/f0ck/blog/\${escapeXml(post.slug)}</link>
      <guid isPermaLink="true">\${siteUrl}/f0ck/blog/\${escapeXml(post.slug)}</guid>
      <pubDate>\${new Date(post.publishedAt).toUTCString()}</pubDate>
    </item>\`,
    )
    .join("");

  const rss = \`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>f0ck.org Blog</title>
    <description>Project announcements, changelog highlights, and community updates from f0ck.org.</description>
    <link>\${siteUrl}/f0ck/blog</link>
    <language>en-us</language>
    <lastBuildDate>\${new Date().toUTCString()}</lastBuildDate>
    <atom:link href="\${siteUrl}/api/blog/rss" rel="self" type="application/rss+xml"/>
    \${items}
  </channel>
</rss>\`;

  return new Response(rss, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
`;

writeFileSync("src/app/api/blog/rss/route.ts", content, "utf-8");
console.log("File written successfully");
