import { MoneroPageClient } from "./MoneroPageClient";
import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import { Metadata } from "next";
import { siteConfig } from "../../metadata";

export const metadata: Metadata = {
  title: "Pay with Monero | Premium",
  description: "Pay for f0ck.org Premium on-chain with Monero (XMR).",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

export default function MoneroPremiumPage() {
  return (
    <>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>
      <MoneroPageClient />
      <Footer />
    </>
  );
}
