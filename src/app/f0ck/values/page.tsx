"use client";

import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import {
  Shield,
  Eye,
  Lock,
  Heart,
  Code,
  Globe,
  Users,
  MessageCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

interface Value {
  title: string;
  description: string;
  icon: LucideIcon;
}

const values: Value[] = [
  {
    title: "Freedom of Expression",
    description:
      "We believe in the right to speak and share ideas without censorship. Our platform provides a space where diverse perspectives can coexist, moderated only to prevent harm.",
    icon: MessageCircle,
  },
  {
    title: "Privacy First",
    description:
      "Your data belongs to you. We collect the minimum necessary to operate and never share, sell, or exploit your personal information. No tracking, no profiling.",
    icon: Lock,
  },
  {
    title: "Anonymity by Default",
    description:
      "You don't need an identity to participate. No email required for basic features. We protect anonymous speech as a cornerstone of digital freedom.",
    icon: Eye,
  },
  {
    title: "Open Source",
    description:
      "Transparency builds trust. Every line of our code is publicly available on GitHub for audit, contribution, and fork. No hidden logic, no proprietary lock-in.",
    icon: Code,
  },
  {
    title: "Community Governance",
    description:
      "The platform is shaped by its users. Feedback, contributions, and community discussions drive our roadmap. We build with you, not for you.",
    icon: Users,
  },
  {
    title: "Anti-Censorship",
    description:
      "We resist arbitrary content removal and algorithmic shadowbanning. Our moderation is transparent, appeals-based, and focused on legal compliance rather than ideological conformity.",
    icon: Shield,
  },
  {
    title: "Decentralization",
    description:
      "Centralized power is a vulnerability. We advocate for federated protocols, self-hosted infrastructure, and tools that reduce dependence on any single entity.",
    icon: Globe,
  },
  {
    title: "Community Care",
    description:
      "A healthy community requires empathy and mutual respect. We foster an environment where users look out for each other and contribute positively.",
    icon: Heart,
  },
];

export default function ValuesPage() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-5xl flex-grow">
        <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] mb-2 text-center text-gray-900 dark:text-gray-100">
          Our Values
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-10 text-center max-w-2xl mx-auto">
          The principles that guide every decision we make as a platform and as
          a community.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {values.map((value) => {
            const Icon = value.icon;
            return (
              <div key={value.title} className="settings-card">
                <div className="flex items-start gap-4">
                  <div className="shrink-0 p-2.5 rounded-lg bg-purple-50 dark:bg-purple-900/30 border border-purple-100 dark:border-purple-800/30">
                    <Icon className="w-5 h-5 text-purple-600 dark:text-purple-400" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                      {value.title}
                    </h3>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                      {value.description}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <Footer />
    </div>
  );
}
