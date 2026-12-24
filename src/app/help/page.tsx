import { HelpPageClient } from "./components/HelpPageClient";
import type { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  // The root layout template already appends "| f0ck.org".
  title: "Help, FAQ & Guides",
  description:
    "Help centre for the f0ck.org anonymous imageboard: upload limits, tags, content ratings, accounts, favorites, pools, premium features, API keys, privacy and troubleshooting.",
  keywords: [
    "f0ck.org help",
    "imageboard FAQ",
    "upload guide",
    "anonymous imageboard help",
    "account help",
  ],
  alternates: { canonical: `${siteConfig.url}/help` },
  robots: { index: true, follow: true },
};

export default function Help() {
  return <HelpPageClient />;
}
