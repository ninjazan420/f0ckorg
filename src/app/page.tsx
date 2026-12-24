import type { Metadata } from "next";
import { siteConfig } from "./metadata";
import HomeClient from "./HomeClient";

// The homepage itself is a client component (interactive sections), so metadata
// lives here in a thin server wrapper. The root layout intentionally has NO
// canonical (that is what canonicalized the whole site to "/"), therefore the
// homepage declares its own canonical explicitly.
export const metadata: Metadata = {
  title: {
    absolute:
      "f0ck.org — Anonymous Imageboard: Free Image, GIF & Video Sharing",
  },
  description:
    "f0ck.org is a free anonymous imageboard. Browse images, GIFs and videos by tag, upload safe content without an account, comment, collect pools and explore the public API. 18+ only, no third-party trackers.",
  keywords: [
    "anonymous imageboard",
    "imageboard",
    "anonymous image hosting",
    "free image hosting",
    "gif hosting",
    "video sharing",
    "memes",
    "f0ck",
    "f0ck.org",
    "public API",
  ],
  alternates: {
    canonical: `${siteConfig.url}/`,
  },
  openGraph: {
    type: "website",
    url: `${siteConfig.url}/`,
    siteName: siteConfig.name,
    title: "f0ck.org - Anonymous Imageboard",
    description:
      "Browse and share images, GIFs and videos anonymously. Tag-based discovery, pools, comments, no account required for safe content.",
    images: [
      {
        url: `${siteConfig.url}${siteConfig.ogImage}`,
        width: 1200,
        height: 630,
        alt: "f0ck.org - Anonymous Imageboard",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    site: siteConfig.twitterHandle,
    creator: siteConfig.twitterHandle,
    title: "f0ck.org - Anonymous Imageboard",
    description:
      "Browse and share images, GIFs and videos anonymously. Tag-based discovery, pools, comments, no account required for safe content.",
    images: [`${siteConfig.url}${siteConfig.ogImage}`],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function Home() {
  return <HomeClient />;
}
