import type { Metadata } from "next";
import { siteConfig } from "./metadata";
import HomeClient from "./HomeClient";

// The homepage itself is a client component (interactive sections), so metadata
// lives here in a thin server wrapper. The root layout intentionally has NO
// canonical (that is what canonicalized the whole site to "/"), therefore the
// homepage declares its own canonical explicitly.
export const metadata: Metadata = {
  alternates: {
    canonical: `${siteConfig.url}/`,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function Home() {
  return <HomeClient />;
}
