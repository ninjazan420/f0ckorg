import Link from "next/link";
import { AdBanner } from "@/components/AdBanner";

export const Footer = () => {
  return (
    <footer className="w-full py-8 mt-auto" role="contentinfo">
      <div className="container mx-auto px-4">
        <AdBanner position="bottom" />

        <nav aria-label="Footer navigation">
          <ul className="flex flex-wrap justify-center gap-4 text-sm font-[family-name:var(--font-space-grotesk)] text-gray-700 dark:text-gray-300">
            <li>
              <Link
                href="/"
                className="bg-gradient-to-r from-purple-400 via-pink-500 to-purple-600 bg-clip-text text-transparent hover:opacity-80 transition-opacity font-medium"
              >
                Home
              </Link>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <Link
                href="/f0ck/blog"
                className="hover:opacity-80 transition-opacity"
              >
                Blog
              </Link>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <Link href="/terms" className="hover:opacity-80 transition-opacity">
                Terms
              </Link>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <Link href="/help" className="hover:opacity-80 transition-opacity">
                Help
              </Link>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <Link href="/contact" className="hover:opacity-80 transition-opacity">
                Contact
              </Link>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <Link href="/f0ck/changelog" className="hover:opacity-80 transition-opacity">
                Changelog
              </Link>
            </li>
          </ul>
        </nav>

        <nav aria-label="External services">
          <ul className="flex flex-wrap justify-center gap-4 text-sm font-[family-name:var(--font-space-grotesk)] text-gray-600 dark:text-gray-300 mt-3">
            <li>
              <a
                href="https://discord.gg/7J4mgSyB8n"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:opacity-80 transition-opacity"
              >
                Discord
                <span className="sr-only"> (opens in a new tab)</span>
                <span aria-hidden="true" className="ml-0.5">↗</span>
              </a>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <Link href="/f0ck/api" className="hover:opacity-80 transition-opacity">
                API Docs
              </Link>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <Link href="/moderation/public" className="hover:opacity-80 transition-opacity">
                Mod View
              </Link>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <a
                href="https://sx.f0ck.org"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:opacity-80 transition-opacity"
              >
                Free ShareX &amp; Flameshot Host
                <span className="sr-only"> (opens in a new tab)</span>
                <span aria-hidden="true" className="ml-0.5">↗</span>
              </a>
            </li>
            <li aria-hidden="true">·</li>
            <li>
              <a
                href="teamspeak://ts.f0ck.org"
                rel="noopener noreferrer"
                className="hover:opacity-80 transition-opacity"
              >
                TeamSpeak
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
};
