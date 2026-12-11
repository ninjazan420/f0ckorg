import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { generateMetadata } from "@/app/metadata";

export const metadata = generateMetadata({
  title: "Project History",
  description:
    "The complete version history, major milestones, and release timeline of f0ck.org.",
  canonicalUrl: "https://f0ck.org/f0ck/history",
});

const milestones = [
  {
    version: "1.0.0",
    date: "January 2024",
    title: "Initial Launch",
    description:
      "f0ck.org launches as a minimal anonymous imageboard with basic upload and commenting functionality.",
  },
  {
    version: "2.0.0",
    date: "March 2024",
    title: "Tagging & Rating System",
    description:
      "Introduction of the comprehensive tagging system and content ratings (safe, sketchy, unsafe). User registration and profile management added.",
  },
  {
    version: "3.0.0",
    date: "June 2024",
    title: "Discord Integration",
    description:
      "Discord OAuth authentication, account linking, and the FCKR Discord bot integration for community management.",
  },
  {
    version: "4.0.0",
    date: "September 2024",
    title: "Feature Expansion",
    description:
      "ShareX server integration, premium features, team management, enhanced moderation tools, and performance improvements.",
  },
  {
    version: "5.0.0-beta",
    date: "December 2024",
    title: "Rewrite & Open Source",
    description:
      "Complete platform rewrite with Next.js, improved architecture, open source release on GitHub, and comprehensive security hardening.",
  },
];

const timeline = [
  { date: "2024 Q1", event: "Initial concept and prototype development" },
  { date: "2024 Q1", event: "v1.0.0 launch with basic imageboard features" },
  {
    date: "2024 Q2",
    event: "Tagging system, ratings, and user profiles (v2.0.0)",
  },
  { date: "2024 Q2", event: "Performance optimization and CDN integration" },
  { date: "2024 Q3", event: "Discord OAuth and FCKR bot integration (v3.0.0)" },
  { date: "2024 Q3", event: "Community growth to 1000+ active users" },
  {
    date: "2024 Q4",
    event: "ShareX, premium features, and team management (v4.0.0)",
  },
  { date: "2024 Q4", event: "Security audit and penetration testing" },
  { date: "2025 Q1", event: "Full rewrite with Next.js (v5.0.0-beta)" },
  { date: "2025 Q1", event: "Open source publication on GitHub" },
  {
    date: "2025 Q2",
    event: "CSP hardening, rate limiting, and input sanitization",
  },
  {
    date: "2025 Q2",
    event: "Blog system, changelog, and project documentation",
  },
];

export default function HistoryPage() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] mb-2 text-center text-gray-900 dark:text-gray-100">
          Project History
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-10 text-center max-w-2xl mx-auto">
          The evolution of f0ck.org from concept to community-driven platform.
        </p>

        {/* Milestones */}
        <section className="mb-12">
          <h2 className="text-2xl font-[family-name:var(--font-space-grotesk)] mb-6 text-gray-900 dark:text-gray-100">
            Major Milestones
          </h2>
          <div className="relative">
            <div className="absolute left-4 top-0 bottom-0 w-px bg-gray-200 dark:bg-gray-700" />
            <div className="space-y-8">
              {milestones.map((m, i) => (
                <div key={i} className="relative pl-10">
                  <div className="absolute left-2.5 top-1.5 w-3 h-3 rounded-full bg-purple-500 border-2 border-white dark:border-gray-900" />
                  <div className="settings-card">
                    <div className="flex items-baseline justify-between gap-4 mb-1">
                      <h3 className="font-semibold text-gray-900 dark:text-gray-100">
                        {m.title}
                      </h3>
                      <span className="shrink-0 text-xs font-mono text-purple-600 dark:text-purple-400">
                        v{m.version}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                      {m.date}
                    </p>
                    <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                      {m.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Timeline */}
        <section className="mb-10">
          <h2 className="text-2xl font-[family-name:var(--font-space-grotesk)] mb-6 text-gray-900 dark:text-gray-100">
            Release Timeline
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <th className="text-left py-3 px-4 font-semibold text-gray-900 dark:text-gray-100">
                    Date
                  </th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-900 dark:text-gray-100">
                    Event
                  </th>
                </tr>
              </thead>
              <tbody>
                {timeline.map((t, i) => (
                  <tr
                    key={i}
                    className="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 text-gray-500 dark:text-gray-400 font-mono text-xs whitespace-nowrap">
                      {t.date}
                    </td>
                    <td className="py-3 px-4 text-gray-700 dark:text-gray-300">
                      {t.event}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <Footer />
    </div>
  );
}
