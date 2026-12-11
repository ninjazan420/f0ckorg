import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { generateMetadata } from "@/app/metadata";

export const metadata = generateMetadata({
  title: "Community Guidelines",
  description:
    "f0ck.org community guidelines, rules, and moderation philosophy — how we keep our space safe and open.",
  canonicalUrl: "https://f0ck.org/f0ck/community",
});

const rules = [
  {
    rule: "Respect Anonymity",
    description:
      "Do not attempt to discover, share, or threaten to share another user's personal information. Doxxing is an immediate and permanent ban.",
  },
  {
    rule: "No Illegal Content",
    description:
      "Do not upload or share content that violates applicable law. This includes but is not limited to child sexual abuse material, revenge porn, and content promoting violence.",
  },
  {
    rule: "No Harassment",
    description:
      "Harassment, stalking, and targeted abuse are not tolerated. Disagreement is fine; personal attacks are not.",
  },
  {
    rule: "Tag and Rate Honestly",
    description:
      "Properly tag and rate your uploads. Accurate metadata helps everyone filter content appropriately and keeps the platform usable.",
  },
  {
    rule: "No Spam",
    description:
      "Do not spam the platform with repetitive content, advertisements, or automated posts. Respect the community's feed.",
  },
  {
    rule: "Respect Moderation",
    description:
      "Moderators act in the interest of the community and legal compliance. If you disagree with a decision, use the appeals process. Do not harangue moderators.",
  },
];

const moderationPhilosophy = [
  {
    title: "Transparency",
    description:
      "Moderation actions are logged and reviewable. When content is removed, the reason is clearly stated. Our moderation policy is documented and accessible.",
  },
  {
    title: "Proportionality",
    description:
      "Penalties scale with the severity of the violation. First offenses typically result in warnings. We escalate only when necessary to protect the community.",
  },
  {
    title: "Appeals Process",
    description:
      "Every moderation decision can be appealed. Appeals are reviewed by a different moderator to ensure fairness. Use the contact form at /contact with the category \"Moderation appeal\" and include the ticket or action you disagree with.",
  },
  {
    title: "Minimum Moderation",
    description:
      "We believe in minimal intervention. Content is only removed when it violates our rules or applicable law. We do not moderate based on opinion or ideology.",
  },
];

export default function CommunityPage() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] mb-2 text-center text-gray-900 dark:text-gray-100">
          Community Guidelines
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-10 text-center max-w-2xl mx-auto">
          Our rules exist to protect the community, not to restrict it. Read
          them, respect them.
        </p>

        {/* Rules */}
        <section className="mb-10">
          <h2 className="text-2xl font-[family-name:var(--font-space-grotesk)] mb-6 text-gray-900 dark:text-gray-100">
            Rules
          </h2>
          <div className="space-y-4">
            {rules.map((r, i) => (
              <div key={i} className="settings-card">
                <div className="flex items-start gap-3">
                  <span className="shrink-0 flex items-center justify-center w-7 h-7 rounded-full bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 text-xs font-bold">
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="font-semibold text-gray-900 dark:text-gray-100 text-sm">
                      {r.rule}
                    </h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                      {r.description}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Moderation Philosophy */}
        <section className="mb-10">
          <h2 className="text-2xl font-[family-name:var(--font-space-grotesk)] mb-6 text-gray-900 dark:text-gray-100">
            Moderation Philosophy
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {moderationPhilosophy.map((item) => (
              <div key={item.title} className="settings-card">
                <h3 className="font-semibold text-gray-900 dark:text-gray-100 text-sm">
                  {item.title}
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Contact */}
        <section className="p-6 rounded-xl bg-blue-50/50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800/30">
          <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] mb-2 text-blue-900 dark:text-blue-300">
            Report a Violation
          </h2>
          <p className="text-sm text-blue-800 dark:text-blue-200">
            If you see content that violates our rules or applicable law, please
            report it. Use the in-platform reporting feature on every post, or the{" "}
            <a href="/contact" className="underline hover:no-underline">
              contact form
            </a>{" "}
            with the category &quot;Abuse / rule violation&quot; — including the
            URL keeps the report actionable.
          </p>
        </section>
      </div>

      <Footer />
    </div>
  );
}
