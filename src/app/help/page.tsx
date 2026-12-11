import { HelpPageClient } from "./components/HelpPageClient";
import type { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  // The root layout template already appends "| f0ck.org".
  title: "Help",
  description: "Help, FAQ and guides for f0ck.org",
  alternates: { canonical: `${siteConfig.url}/help` },
  robots: { index: true, follow: true },
};

export default function Help() {
  return <HelpPageClient />;
}
