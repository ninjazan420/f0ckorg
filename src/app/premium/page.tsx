import PremiumClient from "./PremiumClient";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Premium Membership & Features",
  description:
    "Compare f0ck.org Premium plans: larger uploads, automatic tags, profile banners, unlimited pools, tag categories, private messages, API keys, ad-free browsing and original video quality.",
  keywords: [
    "f0ck.org premium",
    "premium membership",
    "imageboard premium",
    "unlimited uploads",
    "api key",
    "profile banner",
  ],
  alternates: {
    canonical: `${siteConfig.url}/premium`,
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

export default function Premium() {
  return <PremiumClient />;
}
