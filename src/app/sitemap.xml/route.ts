import { getIndexSitemapEntries, buildSitemapIndexXml } from "@/lib/sitemap";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const entries = await getIndexSitemapEntries();
    const xml = buildSitemapIndexXml(entries);

    return new Response(xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Sitemap index generation error:", error);

    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
</sitemapindex>`,
      {
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Content-Type-Options": "nosniff",
        },
        status: 200,
      },
    );
  }
}
