import { HelpPageClient } from "./components/HelpPageClient";
import { siteConfig, generateMetadata as buildMetadata } from "../metadata";

export const metadata = buildMetadata({
  title: "Help & FAQ: Uploads, Tags, Accounts & API",
  description:
    "Answers to common questions about f0ck.org: anonymous uploads, tags and ratings, accounts, pools, API keys and troubleshooting. Get started in minutes.",
  keywords: [
    "f0ck.org help",
    "imageboard FAQ",
    "upload guide",
    "anonymous imageboard help",
    "account help",
  ],
  canonicalUrl: `${siteConfig.url}/help`,
});

export default function Help() {
  return <HelpPageClient />;
}
