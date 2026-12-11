import PremiumClient from "./PremiumClient";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Premium",
  description: "Upgrade to premium membership on f0ck.org",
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
