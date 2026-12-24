import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "f0ck.org Project Hub",
  description:
    "Project-native hub page for changelog, releases, and upcoming f0ck.org platform sections.",
  alternates: {
    canonical: "https://f0ck.org/f0ck",
  },
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    title: "f0ck.org Project Hub",
    description:
      "Project-native hub page for changelog, releases, and upcoming f0ck.org platform sections.",
    type: "website",
    url: "https://f0ck.org/f0ck",
    images: [
      {
        url: "https://f0ck.org/default-og.png",
        width: 1200,
        height: 630,
        alt: "f0ck.org Project Hub",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "f0ck.org Project Hub",
    description:
      "Central entry point for project-native pages and release updates.",
    images: ["https://f0ck.org/default-og.png"],
  },
};

export default function F0ckHubPage() {
  return (
    <div className="container mx-auto px-4 py-8">
      <div className="max-w-3xl mx-auto rounded-xl border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-900/50 backdrop-blur-sm p-6 md:p-8 mt-2">
        <h1 className="text-2xl md:text-3xl font-semibold text-gray-900 dark:text-gray-100">
          f0ck Project Hub
        </h1>
        <p className="mt-3 text-gray-600 dark:text-gray-400">
          This area is the base for project-native pages like changelog, blog
          and tickets.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/f0ck/changelog"
            className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white transition-colors text-sm font-medium"
          >
            Open Changelog
          </Link>
        </div>
      </div>
    </div>
  );
}
