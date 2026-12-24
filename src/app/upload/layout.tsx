import type { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Upload Images, GIFs & Videos Anonymously",
  description:
    "Upload safe images, GIFs and videos to f0ck.org without an account. Add tags, choose a content rating, import from a URL with Premium and share your media with the anonymous imageboard community.",
  keywords: [
    "anonymous upload",
    "image upload",
    "gif upload",
    "video upload",
    "image hosting",
    "anonymous imageboard",
    "f0ck.org upload",
  ],
  alternates: {
    canonical: `${siteConfig.url}/upload`,
  },
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    title: "Upload Images, GIFs & Videos Anonymously | f0ck.org",
    description:
      "Upload safe images, GIFs and videos to f0ck.org without an account. Tag, rate and share on the anonymous imageboard.",
    type: "website",
    url: `${siteConfig.url}/upload`,
    siteName: siteConfig.name,
    images: [
      {
        url: `${siteConfig.url}${siteConfig.ogImage}`,
        width: 1200,
        height: 630,
        alt: "Upload Images, GIFs & Videos Anonymously on f0ck.org",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Upload Images, GIFs & Videos Anonymously | f0ck.org",
    description:
      "Upload safe images, GIFs and videos to f0ck.org without an account. Tag, rate and share on the anonymous imageboard.",
    images: [`${siteConfig.url}${siteConfig.ogImage}`],
  },
};

export default function UploadLayout({ children }: { children: React.ReactNode }) {
  return children;
}
