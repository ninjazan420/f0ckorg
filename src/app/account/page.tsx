import { AccountCard } from "./components/AccountCard";
import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Account",
  description: "Manage your f0ck.org account",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

export default function Account() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <AccountCard />
      </div>

      <Footer />
    </div>
  );
}
