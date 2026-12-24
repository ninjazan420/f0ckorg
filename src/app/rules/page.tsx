import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import Link from "next/link";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Community Rules & Content Ratings",
  description:
    "Community rules and content rating system for f0ck.org: safe, sketchy and unsafe ratings, upload tagging, privacy, reporting, appeals and moderation transparency.",
  keywords: [
    "imageboard rules",
    "community guidelines",
    "content rating",
    "safe sketchy unsafe",
    "f0ck.org rules",
  ],
  alternates: {
    canonical: `${siteConfig.url}/rules`,
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: { icon: [{ url: siteConfig.icon, type: "image/x-icon" }] },
};

const rules = [
  { num: 1, title: "No illegal content", desc: "CSAM, non-consensual material, real violence, or animal abuse will be reported to authorities.", color: "red" },
  { num: 2, title: "No doxxing", desc: "Never share someone's private information without their consent.", color: "red" },
  { num: 3, title: "Tag your uploads", desc: "Minimum 3 descriptive tags. No misleading or troll tags.", color: "purple" },
  { num: 4, title: "Rate correctly", desc: "Use Safe / Sketchy / Unsafe according to actual content.", color: "purple" },
  { num: 5, title: "Be respectful", desc: "No hate speech, harassment, or targeted insults.", color: "blue" },
  { num: 6, title: "No spam", desc: "No chain letters, ad bots, or mass advertising.", color: "blue" },
  { num: 7, title: "Upload your own content", desc: "Only share content you own or have permission to post.", color: "purple" },
  { num: 8, title: "One account per person", desc: "No account sharing, selling, or alt abuse.", color: "blue" },
  { num: 9, title: "18+ only", desc: "You must be at least 18 years old to use this platform.", color: "red", special: true },
  { num: 10, title: "Use the report button", desc: "Flag violations instead of engaging. Reports are reviewed within 24-48h.", color: "blue" },
];

const colorMap: Record<string, string> = {
  red: "border-red-500/30 bg-red-500/5",
  purple: "border-purple-500/30 bg-purple-500/5",
  blue: "border-blue-500/30 bg-blue-500/5",
};

const numColorMap: Record<string, string> = {
  red: "bg-red-500/20 text-red-400",
  purple: "bg-purple-500/20 text-purple-400",
  blue: "bg-blue-500/20 text-blue-400",
};

const ratings = [
  { label: "SAFE", color: "bg-green-500/20 text-green-400 border-green-500/30", desc: "All audiences" },
  { label: "SKETCHY", color: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30", desc: "Suggestive (18+ recommended)" },
  { label: "UNSAFE", color: "bg-red-500/20 text-red-400 border-red-500/30", desc: "Explicit (18+ only)" },
];

export default function Rules() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-3xl flex-grow">
        <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] font-bold mb-2 text-center text-gray-900 dark:text-gray-100">
          Rules
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-8 text-center">
          Read before posting. Breaking these rules may result in account suspension.
        </p>

        {/* Rules Grid */}
        <div className="space-y-2 mb-10">
          {rules.map((rule) => (
            <div
              key={rule.num}
              className={`flex items-start gap-3 p-3.5 rounded-xl border ${colorMap[rule.color]} backdrop-blur-sm transition-colors hover:bg-white/5 dark:hover:bg-white/5`}
            >
              <span className={`flex-shrink-0 w-6 h-6 rounded-lg text-xs font-bold flex items-center justify-center ${numColorMap[rule.color]}`}>
                {rule.num}
              </span>
              <div className="min-w-0">
                <h2 className="font-medium text-gray-900 dark:text-gray-100 text-sm">
                  {rule.title}
                  {rule.special && (
                    <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30">
                      18+
                    </span>
                  )}
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{rule.desc}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Content Ratings */}
        <div className="mb-10">
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 mb-3">Content Ratings</h2>
          <div className="flex flex-wrap gap-2">
            {ratings.map((r) => (
              <div key={r.label} className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm ${r.color}`}>
                <span className="font-bold text-xs">{r.label}</span>
                <span className="text-xs opacity-70">{r.desc}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Consequences */}
        <div className="mb-10">
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 mb-3">Consequences</h2>
          <div className="grid grid-cols-2 gap-2 text-sm">
            {[
              { label: "Warning", desc: "First-time minor violations", color: "text-yellow-500" },
              { label: "Temp ban", desc: "Repeated violations", color: "text-orange-500" },
              { label: "Permanent ban", desc: "Severe or illegal content", color: "text-red-500" },
              { label: "Immediate removal", desc: "Illegal content → authorities", color: "text-red-400" },
            ].map((c) => (
              <div key={c.label} className="p-3 rounded-lg bg-white/50 dark:bg-white/5 border border-zinc-200 dark:border-zinc-800">
                <span className={`font-medium ${c.color}`}>{c.label}</span>
                <span className="text-gray-500 dark:text-gray-400 ml-2 text-xs">— {c.desc}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="text-center text-sm text-gray-500 dark:text-gray-400">
          Questions?{" "}
          <Link
            href="/contact"
            className="text-purple-600 dark:text-purple-400 hover:underline"
          >
            Open a contact ticket
          </Link>{" "}
          — bug reports, abuse, DMCA and appeals all go through it. Or check the{" "}
          <a href="/help" className="text-purple-600 dark:text-purple-400 hover:underline">Help page</a>.
        </div>
      </div>
      <Footer />
    </div>
  );
}
