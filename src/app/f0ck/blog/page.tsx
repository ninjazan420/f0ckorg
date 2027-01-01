import {
  generateMetadata as generateBaseMetadata,
  getBaseUrl,
  generateCollectionPageJsonLd,
} from "@/app/metadata";
import { getBlogListJsonLd } from "@/lib/list-jsonld";
import { JsonLdScript } from "@/components/JsonLdScript";
import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import BlogListClient from "./BlogListClient";
import BlogSubscribe from "./components/BlogSubscribe";

export const metadata = generateBaseMetadata({
  title: "Blog: Updates, Guides & Announcements",
  description:
    "News, release notes and guides from the f0ck.org project: new features, how the platform works and what's coming next.",
  canonicalUrl: "https://f0ck.org/f0ck/blog",
  rssUrl: "https://f0ck.org/api/blog/rss",
});

// ISR: die ItemList im JSON-LD soll nicht seit dem Deploy einfrieren.
export const revalidate = 3600;

const LIST_DESCRIPTION =
  "News, release notes and guides from the f0ck.org project: new features, how the platform works and what's coming next.";

export default async function BlogListingPage() {
  const data = await getBlogListJsonLd();
  const jsonLd = generateCollectionPageJsonLd({
    name: "Blog | f0ck.org",
    description: LIST_DESCRIPTION,
    url: `${getBaseUrl()}/f0ck/blog`,
    items: data.items,
    numberOfItems: data.numberOfItems,
  });

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <JsonLdScript id="json-ld-blog" data={jsonLd} />
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>
      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] mb-2 text-center text-gray-900 dark:text-gray-100">
          Blog
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-10 text-center max-w-2xl mx-auto">
          Project announcements, changelog highlights, and community updates.
        </p>

        <BlogSubscribe className="mb-8" />

        <BlogListClient />
      </div>

      <Footer />
    </div>
  );
}
