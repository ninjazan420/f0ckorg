import fs from "node:fs/promises";
import path from "node:path";
import { Footer } from "@/components/Footer";
import { siteConfig, generateMetadata as buildMetadata } from "../../metadata";
import ChangelogClient from "./ChangelogClient";

interface VersionBlock {
  id: string;
  version: string;
  date: string;
  content: string;
}

function stripEmoji(input: string) {
  return input
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\uFE0F/g, "");
}

function normalizeVersionToId(version: string) {
  return `v-${version.toLowerCase().replace(/[^a-z0-9.-]+/g, "-")}`;
}

function parseVersions(raw: string): VersionBlock[] {
  // Tolerate CRLF checkouts (Windows): a trailing \r made the version header
  // regex miss every line, so the changelog rendered as "temporarily
  // unavailable" after a local build while Linux builds worked.
  const lines = raw.split(/\r?\n/);
  const versions: VersionBlock[] = [];
  let current:
    | (Omit<VersionBlock, "content"> & { contentLines: string[] })
    | null = null;

  for (const line of lines) {
    // `## [5.9.0] - 2026-10-12` and `## [Unreleased]` (no date) are both
    // version headers; the date group is optional.
    const match = line.match(/^##\s*\[([^\]]+)\]\s*(?:-\s*(.+))?$/);
    if (match) {
      if (current) {
        versions.push({
          id: current.id,
          version: current.version,
          date: current.date,
          content: stripEmoji(current.contentLines.join("\n")).trim(),
        });
      }
      const version = stripEmoji(match[1]).trim();
      const date = stripEmoji(match[2] ?? "").trim() || "not yet released";
      const id = normalizeVersionToId(version);
      current = { id, version, date, contentLines: [] };
      continue;
    }
    if (current) {
      current.contentLines.push(line);
    }
  }
  if (current) {
    versions.push({
      id: current.id,
      version: current.version,
      date: current.date,
      content: stripEmoji(current.contentLines.join("\n")).trim(),
    });
  }

  return versions;
}

async function readChangelog(): Promise<string> {
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, "CHANGELOG.md"),
    path.join(cwd, "..", "CHANGELOG.md"),
    path.join(cwd, "..", "..", "CHANGELOG.md"),
    path.join(cwd, "..", "..", "..", "CHANGELOG.md"),
  ];
  const errors: string[] = [];
  for (const p of candidates) {
    try {
      const content = await fs.readFile(p, "utf-8");
      if (content.trim().length > 0) return content;
      errors.push(`${p}: empty file`);
    } catch (err) {
      errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`CHANGELOG.md not found. Tried:\n${errors.join("\n")}`);
}

export const metadata = buildMetadata({
  title: "Changelog & Release Notes",
  description:
    "See what changed on f0ck.org: new features, fixes, performance and security updates across every release. Follow the project's version history.",
  keywords: [
    "f0ck.org changelog",
    "release notes",
    "version history",
    "updates",
    "imageboard releases",
  ],
  canonicalUrl: `${siteConfig.url}/f0ck/changelog`,
});

export default async function ChangelogPage() {
  let versions: VersionBlock[] = [];
  let loadError: string | null = null;
  try {
    const raw = await readChangelog();
    versions = parseVersions(raw);
    if (versions.length === 0) {
      loadError = "CHANGELOG.md was read but no version entries were parsed.";
      console.warn(loadError);
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error);
    console.warn("Failed to load changelog:", error);
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col">
        <div className="mx-auto w-full max-w-6xl px-4 pt-4">
        </div>
        <div className="container mx-auto px-4 py-8 md:py-12 flex-grow">
          <div className="max-w-4xl mx-auto">
            <div className="rounded-2xl border border-yellow-300/60 bg-yellow-50/60 dark:bg-yellow-900/10 dark:border-yellow-700/40 p-6 text-center">
              <h2 className="text-lg font-semibold text-yellow-800 dark:text-yellow-200 mb-1">
                Changelog temporarily unavailable
              </h2>
              <p className="text-sm text-yellow-700 dark:text-yellow-300">
                The changelog file could not be loaded on the server. Check the
                server console for path details.
              </p>
              <p className="mt-2 text-xs text-yellow-600 dark:text-yellow-400 font-mono break-all whitespace-pre-wrap">
                {loadError}
              </p>
            </div>
          </div>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <ChangelogClient versions={versions} />
    </>
  );
}
