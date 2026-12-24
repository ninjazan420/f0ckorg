import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import Link from "next/link";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Terms of Service & Privacy",
  description:
    "Terms of Service and privacy summary for f0ck.org: account data, uploads, content rights, 18+ policy, DMCA takedowns, moderation and how to delete your account.",
  keywords: [
    "f0ck.org terms",
    "privacy",
    "imageboard terms",
    "DMCA",
    "account deletion",
    "data export",
  ],
  alternates: {
    canonical: `${siteConfig.url}/terms`,
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

export default function Terms() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-3xl flex-grow">
        <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] font-bold mb-2 text-center text-gray-900 dark:text-gray-100">
          Terms of Service
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 text-center mb-10">
          Last updated: June 8, 2026
        </p>

        <div className="space-y-8 text-sm text-gray-700 dark:text-gray-300 leading-relaxed font-[family-name:var(--font-space-grotesk)]">
          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Service
            </h2>
            <p>
              f0ck.org is a media sharing platform. You can upload, share, and discover content
              with a tagging and rating system. Browse without an account; register for full features.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Data We Collect
            </h2>
            <ul className="list-disc list-inside space-y-1 text-gray-600 dark:text-gray-400">
              <li><span className="text-gray-900 dark:text-gray-100 font-medium">Account:</span> username, optional email, hashed password, optional bio/avatar, timestamps, role</li>
              <li><span className="text-gray-900 dark:text-gray-100 font-medium">Content:</span> uploaded media with metadata, tags, ratings, views, likes, comments</li>
              <li><span className="text-gray-900 dark:text-gray-100 font-medium">Usage:</span> notification preferences, activity for moderation, no third-party trackers</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Your Rights
            </h2>
            <ul className="list-disc list-inside space-y-1 text-gray-600 dark:text-gray-400">
              <li>Download or delete your content and account</li>
              <li>Request a data export via the{" "}
                <Link href="/contact" className="text-purple-600 dark:text-purple-400 hover:underline">contact form</Link>
              </li>
              <li>Appeal moderation decisions</li>
              <li>Use the platform without mandatory email registration</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Your Responsibilities
            </h2>
            <ul className="list-disc list-inside space-y-1 text-gray-600 dark:text-gray-400">
              <li>Only upload content you own or have permission to share</li>
              <li>Properly tag and rate your uploads</li>
              <li>Follow the{" "} <a href="/rules" className="text-purple-600 dark:text-purple-400 hover:underline">community rules</a></li>
              <li>Maintain account security</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Account Recovery
            </h2>
            <ul className="list-disc list-inside space-y-1 text-gray-600 dark:text-gray-400">
              <li>Password reset via email (requires registered email)</li>
              <li>Reset tokens expire after 1 hour</li>
              <li>No recovery without email — choose wisely when registering</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Legal
            </h2>
            <ul className="list-disc list-inside space-y-1 text-gray-600 dark:text-gray-400">
              <li><span className="text-red-600 dark:text-red-400 font-medium">18+ only.</span> Accounts suspected of belonging to minors will be suspended</li>
              <li>Users are responsible for their uploaded content</li>
              <li>We may remove content without notice; illegal content is reported to authorities</li>
              <li>DMCA takedown requests:{" "}
                <Link href="/contact" className="text-purple-600 dark:text-purple-400 hover:underline">
                  open a contact ticket with category &quot;DMCA / legal takedown&quot;
                </Link>
                . Include the work, the infringing URL and your contact details. DMCA tickets are handled with priority.
              </li>
              <li>No third-party analytics or advertising</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Changes
            </h2>
            <p>
              Significant changes are announced on the platform.
              Continued use means acceptance of updated terms.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100 mb-2">
              Contact
            </h2>
            <p>
              We do not publish a contact e-mail address. Use the{" "}
              <Link href="/contact" className="text-purple-600 dark:text-purple-400 hover:underline">
                contact ticket system
              </Link>
              . You receive a ticket number, and a moderator answers by e-mail
              if you leave an address. DMCA requests and abuse reports are
              handled with priority.
            </p>
          </section>
        </div>
      </div>

      <Footer />
    </div>
  );
}
