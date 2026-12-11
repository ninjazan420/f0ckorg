import { Metadata } from "next";
import { Suspense } from "react";
import { siteConfig } from "../../metadata";
import SuccessClient from "./SuccessClient";

export const metadata: Metadata = {
  title: "Premium Status",
  description: "Check the status of your premium membership",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

export default function PremiumSuccess() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-12 w-12 border-b-2 border-purple-600"></div></div>}>
      <SuccessClient />
    </Suspense>
  );
}
