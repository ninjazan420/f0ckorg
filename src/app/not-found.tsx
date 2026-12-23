import { Metadata } from "next";
import { siteConfig } from "./metadata";
import Link from "next/link";

export const metadata: Metadata = {
  title: { absolute: `Not found | ${siteConfig.name}` },
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 text-center">
      <h1 className="text-3xl font-bold mb-2">Not found</h1>
      <p className="text-gray-500 dark:text-gray-400 mb-6">
        This page doesn't exist or has been removed.
      </p>
      <Link
        href="/"
        className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-medium transition-colors text-sm"
      >
        Back to f0ck.org
      </Link>
    </div>
  );
}
