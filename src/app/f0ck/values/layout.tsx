import type { Metadata } from "next";
import { siteConfig } from "@/app/metadata";

// The page itself is a client component, so metadata lives in this server layout.
export const metadata: Metadata = {
  title: "Values",
  description: "The values and principles behind f0ck.org",
  alternates: { canonical: `${siteConfig.url}/f0ck/values` },
  robots: { index: true, follow: true },
};

export default function ValuesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
