import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "API Documentation",
  description:
    "Public f0ck.org REST API documentation: authentication via X-API-Key, posts, tags, pools, comments, uploads, moderation activity, rate limits and live examples.",
  alternates: { canonical: "https://f0ck.org/f0ck/api" },
  openGraph: {
    title: "f0ck.org API Documentation",
    description:
      "Build on f0ck.org: public REST endpoints, API key auth, rate limits, code examples and an interactive tester.",
    url: "https://f0ck.org/f0ck/api",
    type: "article",
    images: [
      {
        url: "https://f0ck.org/default-og.png",
        width: 1200,
        height: 630,
        alt: "f0ck.org API Documentation",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "f0ck.org API Documentation",
    description:
      "Build on f0ck.org: public REST endpoints, API key auth, rate limits, code examples and an interactive tester.",
    images: ["https://f0ck.org/default-og.png"],
  },
};

export default function ApiLayout({ children }: { children: React.ReactNode }) {
  return children;
}
