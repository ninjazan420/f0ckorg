"use client";

import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { HelpContent } from "./HelpContent";

export function HelpPageClient() {
  return (
    <div className="flex flex-col">
      <div className="flex w-full justify-center pt-6 pb-2">
        <RandomLogo />
      </div>

      <main className="flex-1">
        <div className="container mx-auto max-w-6xl px-4 py-6">
          <HelpContent />
        </div>
      </main>

      <Footer />
    </div>
  );
}
