import dbConnect from "@/lib/db/mongodb";
import Blog from "@/models/Blog";
import { rssResponse, rssServerError, rssXml, type RssItem } from "@/lib/rss";
import { getBaseUrl } from "@/app/metadata";

export const dynamic = "force-dynamic";

const MAX_ITEMS = 50;

/** Blog feed - same content as before, built with the shared RSS helpers. */
export async function GET() {
  try {
    await dbConnect();
    const posts = await Blog.find({ published: true })
      .sort({ createdAt: -1 })
      .limit(MAX_ITEMS)
      .populate("author", "username")
      .lean();

    const base = getBaseUrl();

    const items: RssItem[] = posts.map((post) => ({
      title: post.title,
      link: `${base}/f0ck/blog/${post.slug}`,
      description: post.excerpt || "",
      pubDate: post.createdAt,
      author: (post.author as unknown as { username?: string } | null)?.username,
    }));

    return rssResponse(
      rssXml({
        title: "f0ck.org Blog",
        link: `${base}/f0ck/blog`,
        selfUrl: `${base}/api/blog/rss`,
        description:
          "Project announcements, changelog highlights, and community updates from f0ck.org.",
        items,
      }),
    );
  } catch (error) {
    console.error("RSS feed error:", error);
    return rssServerError();
  }
}
