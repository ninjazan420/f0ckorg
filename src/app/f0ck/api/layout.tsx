import { siteConfig, generateMetadata as buildMetadata } from "../../metadata";

export const metadata = buildMetadata({
  title: "Public API Documentation & Endpoints",
  description:
    "Build bots and tools on f0ck.org with the public REST API: safe posts, tags, pools and uploads, API-key auth, rate limits and code examples.",
  keywords: [
    "f0ck.org API",
    "imageboard API",
    "REST API",
    "API documentation",
    "X-API-Key",
    "public API",
  ],
  canonicalUrl: `${siteConfig.url}/f0ck/api`,
});

export default function ApiLayout({ children }: { children: React.ReactNode }) {
  return children;
}
