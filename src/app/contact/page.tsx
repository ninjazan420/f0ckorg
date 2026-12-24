import type { Metadata } from "next";
import { siteConfig } from "../metadata";
import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import ContactTicketClient from "./ContactTicketClient";

export const metadata: Metadata = {
  title: "Contact, Support & DMCA Tickets",
  description:
    "Contact the f0ck.org moderation team: support questions, bug reports, abuse reports, DMCA takedown requests and moderation appeals. No public email address - every request gets a ticket number and a private reply link.",
  keywords: [
    "contact",
    "support",
    "bug report",
    "abuse report",
    "DMCA",
    "takedown request",
    "appeal",
    "f0ck.org",
  ],
  alternates: { canonical: `${siteConfig.url}/contact` },
  robots: { index: true, follow: true },
  openGraph: {
    title: "Contact",
    description:
      "Reach the f0ck.org team through the encrypted contact ticket system.",
    type: "website",
    url: `${siteConfig.url}/contact`,
    images: [
      {
        url: `${siteConfig.url}${siteConfig.ogImage}`,
        width: 1200,
        height: 630,
        alt: "Contact f0ck.org support",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Contact",
    description:
      "Reach the f0ck.org team through the encrypted contact ticket system.",
    images: [`${siteConfig.url}${siteConfig.ogImage}`],
  },
  icons: { icon: [{ url: siteConfig.icon, type: "image/x-icon" }] },
};

export default function ContactPage() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-2xl flex-grow">
        <header className="text-center mb-8">
          <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100">
            Contact &amp; Support
          </h1>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            Bug reports, abuse reports, DMCA requests, appeals and general
            questions — everything lands in one queue and gets a ticket number.
          </p>
        </header>

        <ContactTicketClient />

        <section className="mt-8 p-4 rounded-2xl bg-white/50 dark:bg-gray-800/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30">
          <h2 className="text-xs font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-2">
            How this works
          </h2>
          <ul className="space-y-1.5 text-xs text-gray-600 dark:text-gray-400">
            <li>
              You get a <strong className="text-gray-800 dark:text-gray-200">ticket number</strong>{" "}
              (e.g. <code className="font-mono">F0CK-7F3K9Q</code>) and a one-time{" "}
              <strong className="text-gray-800 dark:text-gray-200">reply token</strong>{" "}
              with a private access link. Keep both - the token unlocks the
              conversation and lets you reply.
            </li>
            <li>
              A moderator reviews your request and answers inside the ticket.
              If you left an e-mail address, replies are also mailed to you;
              without an address use the private link to read them here.
            </li>
            <li>
              Message and e-mail address are stored{" "}
              <strong className="text-gray-800 dark:text-gray-200">encrypted</strong>{" "}
              (AES-256-GCM). Your IP is never stored in plaintext.
            </li>
            <li>
              Limit: 3 new tickets per hour. Everything else belongs into a reply
              on an existing ticket.
            </li>
          </ul>
        </section>
      </div>

      <Footer />
    </div>
  );
}
