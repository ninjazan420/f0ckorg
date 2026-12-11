"use client";

import { useEffect, useState } from "react";

const manifestSections = [
  {
    id: "anonymity",
    title: "Anonymity as a Safe Space",
    content: (
      <p>
        Anonymity is not a shield for wrongdoing — it is a fundamental
        prerequisite for free thought. f0ck.org believes that true freedom of
        expression requires the ability to speak without fear of reprisal,
        doxxing, or social punishment. We provide a space where ideas stand on
        their own merit, disconnected from the identity, reputation, or status
        of the person sharing them. In an age of pervasive surveillance and
        algorithmic judgment, anonymous speech is an act of resistance. We
        protect it fiercely.
      </p>
    ),
  },
  {
    id: "no-doxxing",
    title: "No Doxxing Policy",
    content: (
      <p>
        Revealing someone&apos;s real identity without their explicit consent is
        a violation of their safety and trust. f0ck.org has a zero-tolerance
        policy toward doxxing. Any attempt to uncover, share, or threaten to
        share personal information about another user will result in immediate
        and permanent exclusion from the platform. We do not debate this policy.
        Your identity is yours alone to disclose.
      </p>
    ),
  },
  {
    id: "old-school-hacker",
    title: "Old School Hacker Values",
    content: (
      <p>
        We embrace the hacker ethic: information wants to be free, hands-on
        exploration drives understanding, and decentralization prevents tyranny.
        Our code is open source. Our infrastructure is self-hosted. We reject
        walled gardens, proprietary lock-in, and the idea that users should be
        passive consumers. We build tools that empower, not extract. Every
        commit, every deploy, every feature is a step toward a more open and
        resilient web.
      </p>
    ),
  },
  {
    id: "anti-surveillance",
    title: "Anti-Surveillance Stance",
    content: (
      <p>
        We do not track you. We do not profile you. We do not sell your data.
        f0ck.org operates with no third-party analytics, no advertising
        trackers, and no hidden telemetry. Our servers log minimal technical
        data required for operation, and those logs are rotated regularly. We
        believe surveillance is a threat to liberty, whether practiced by
        corporations or governments. Our platform is designed from the ground up
        to minimize the collection of personal information.
      </p>
    ),
  },
];

function ReadingProgress() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    function handleScroll() {
      const scrollTop = window.scrollY;
      const docHeight =
        document.documentElement.scrollHeight - window.innerHeight;
      if (docHeight > 0) {
        setProgress(Math.min((scrollTop / docHeight) * 100, 100));
      }
    }

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <div className="fixed top-0 left-0 w-full h-1 z-50 bg-gray-200 dark:bg-gray-800">
      <div
        className="h-full bg-purple-600 transition-all duration-150 ease-out"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

export function ManifestContent() {
  const [activeSection, setActiveSection] = useState<string>("");

  useEffect(() => {
    function handleScroll() {
      const offsets = manifestSections.map((section) => {
        const el = document.getElementById(section.id);
        return { id: section.id, top: el?.getBoundingClientRect().top ?? 0 };
      });
      const current =
        offsets.find((o) => o.top > 0) ?? offsets[offsets.length - 1];
      setActiveSection(current?.id ?? "");
    }

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <>
      <ReadingProgress />

      <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] mb-2 text-gray-900 dark:text-gray-100">
        f0ck.org Manifesto
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-10">
        The principles that guide our community and our code.
      </p>

      {/* Sidebar navigation for desktop */}
      <nav
        className="hidden lg:block fixed left-4 top-1/2 -translate-y-1/2 space-y-2"
        aria-label="Manifest sections"
      >
        {manifestSections.map((section) => (
          <a
            key={section.id}
            href={`#${section.id}`}
            className={`block text-xs px-3 py-1.5 rounded-lg transition-colors ${
              activeSection === section.id
                ? "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300"
                : "text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
            }`}
          >
            {section.title}
          </a>
        ))}
      </nav>

      <div className="space-y-12">
        {manifestSections.map((section) => (
          <section key={section.id} id={section.id} className="scroll-mt-20">
            <h2 className="text-2xl font-[family-name:var(--font-space-grotesk)] mb-4 text-gray-900 dark:text-gray-100">
              {section.title}
            </h2>
            <div className="text-gray-700 dark:text-gray-300 leading-relaxed">
              {section.content}
            </div>
          </section>
        ))}
      </div>

      <div className="mt-16 p-6 rounded-xl bg-purple-50/50 dark:bg-purple-900/20 border border-purple-100 dark:border-purple-800/30 print:bg-gray-100 print:border-gray-300">
        <p className="text-sm text-purple-900 dark:text-purple-200 font-medium">
          This manifesto is a living document. It evolves with our community. If
          you believe in these values, you belong here.
        </p>
      </div>
    </>
  );
}
