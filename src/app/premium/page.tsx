import PremiumClient from "./PremiumClient";
import { siteConfig, generateMetadata as buildMetadata } from "../metadata";

export const metadata = buildMetadata({
  title: "Premium Membership & Features",
  description:
    "Support f0ck.org and unlock extras: larger uploads, auto-tagging, profile banners, pools, API keys and original video quality. See plans and perks.",
  keywords: [
    "f0ck.org premium",
    "premium membership",
    "imageboard premium",
    "unlimited uploads",
    "api key",
    "profile banner",
  ],
  canonicalUrl: `${siteConfig.url}/premium`,
});

export default function Premium() {
  return <PremiumClient />;
}
