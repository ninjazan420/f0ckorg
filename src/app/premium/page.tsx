import PremiumClient from "./PremiumClient";
import { siteConfig, generateMetadata as buildMetadata } from "../metadata";

export const metadata = buildMetadata({
  title: "Premium Membership & Features",
  description:
    "Support f0ck.org and unlock extras: nickname styles, avatar frames, larger uploads, auto-tagging, pools, API keys and original video quality. Profile banners and GIF avatars are free.",
  keywords: [
    "f0ck.org premium",
    "premium membership",
    "imageboard premium",
    "unlimited uploads",
    "api key",
    "avatar frames",
  ],
  canonicalUrl: `${siteConfig.url}/premium`,
});

export default function Premium() {
  return <PremiumClient />;
}
