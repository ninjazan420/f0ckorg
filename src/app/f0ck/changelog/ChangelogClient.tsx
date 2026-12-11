"use client";

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ReactNode } from "react";
import { Footer } from "@/components/Footer";
import { Search, ChevronDown, ChevronRight, ArrowUp } from "lucide-react";
import clsx from "clsx";

interface VersionBlock {
  id: string;
  version: string;
  date: string;
  content: string;
}

interface Subsection {
  label: string;
  items: string[];
}

interface ParsedVersion {
  id: string;
  version: string;
  date: string;
  content: string;
  subsections: Subsection[];
  totalChanges: number;
}

const BADGE_COLORS: Record<string, string> = {
  added:
    "border-emerald-300/60 bg-emerald-50 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-900/30 dark:text-emerald-300",
  changed:
    "border-sky-300/60 bg-sky-50 text-sky-800 dark:border-sky-700/60 dark:bg-sky-900/30 dark:text-sky-300",
  fixed:
    "border-amber-300/60 bg-amber-50 text-amber-800 dark:border-amber-700/60 dark:bg-amber-900/30 dark:text-amber-300",
  security:
    "border-rose-300/60 bg-rose-50 text-rose-800 dark:border-rose-700/60 dark:bg-rose-900/30 dark:text-rose-300",
  deprecated:
    "border-orange-300/60 bg-orange-50 text-orange-800 dark:border-orange-700/60 dark:bg-orange-900/30 dark:text-orange-300",
  removed:
    "border-red-300/60 bg-red-50 text-red-800 dark:border-red-700/60 dark:bg-red-900/30 dark:text-red-300",
  notes:
    "border-violet-300/60 bg-violet-50 text-violet-800 dark:border-violet-700/60 dark:bg-violet-900/30 dark:text-violet-300",
};

function getBadgeClass(label: string): string {
  return (
    BADGE_COLORS[label.toLowerCase()] ||
    "border-gray-300/60 bg-gray-50 text-gray-800 dark:border-gray-700/60 dark:bg-gray-800/40 dark:text-gray-300"
  );
}

function parseSubsections(content: string): Subsection[] {
  const lines = content.split("\n");
  const subsections: Subsection[] = [];
  let current: Subsection | null = null;

  for (const line of lines) {
    const h3Match = line.match(/^###\s+(.+)$/);
    if (h3Match) {
      if (current) subsections.push(current);
      current = { label: h3Match[1].trim(), items: [] };
      continue;
    }
    if (current && line.trim()) {
      current.items.push(line);
    }
  }
  if (current) subsections.push(current);

  return subsections.filter((s) => s.items.length > 0);
}

function parseVersion(entry: VersionBlock): ParsedVersion {
  const subsections = parseSubsections(entry.content);
  const totalChanges = subsections.reduce((sum, s) => sum + s.items.length, 0);
  return { ...entry, subsections, totalChanges };
}

function buildSummary(subsections: Subsection[]): string {
  const parts: string[] = [];
  for (const s of subsections) {
    const count = s.items.length;
    if (count > 0) {
      parts.push(`${count} ${s.label.toLowerCase()}`);
    }
  }
  return parts.join(", ");
}

function CollapsibleSection({
  label,
  items,
  defaultOpen,
}: {
  label: string;
  items: string[];
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(
    defaultOpen ? undefined : 0,
  );

  useEffect(() => {
    if (!contentRef.current) return;
    if (open) {
      setHeight(contentRef.current.scrollHeight);
      const timer = setTimeout(() => setHeight(undefined), 300);
      return () => clearTimeout(timer);
    } else {
      setHeight(contentRef.current.scrollHeight);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setHeight(0));
      });
    }
  }, [open]);

  if (items.length === 0) return null;

  const markdownContent = items.join("\n");

  return (
    <div className="mb-4 last:mb-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 w-full text-left group py-2 px-3 -mx-3 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors duration-200"
      >
        <span className="text-gray-400 dark:text-gray-400 transition-transform duration-200 group-hover:text-gray-600 dark:group-hover:text-gray-300">
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </span>
        <span
          className={clsx(
            "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-mono font-semibold uppercase tracking-wide",
            getBadgeClass(label),
          )}
        >
          {label}
        </span>
        <span className="text-xs text-gray-400 dark:text-gray-400 font-mono">
          ({items.length})
        </span>
      </button>
      <div
        ref={contentRef}
        style={{ height: height === undefined ? "auto" : height }}
        className="overflow-hidden transition-[height] duration-300 ease-in-out"
      >
        <div className="pl-9 pt-2 pb-1">
          <div className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                p: ({ children }) => (
                  <p className="my-2 leading-relaxed">{children}</p>
                ),
                ul: ({ children }) => (
                  <ul className="my-2 pl-5 list-disc space-y-1 marker:text-gray-400">
                    {children}
                  </ul>
                ),
                ol: ({ children }) => (
                  <ol className="my-2 pl-5 list-decimal space-y-1 marker:text-gray-400">
                    {children}
                  </ol>
                ),
                li: ({ children }) => (
                  <li className="leading-relaxed">{children}</li>
                ),
                h4: ({ children }) => (
                  <h4 className="mt-3 mb-1 text-sm font-semibold text-gray-900 dark:text-gray-100">
                    {children}
                  </h4>
                ),
                strong: ({ children }) => (
                  <strong className="font-semibold text-gray-900 dark:text-gray-100">
                    {children}
                  </strong>
                ),
                a: ({ href, children }) => (
                  <a
                    href={href}
                    className="text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:text-blue-700 dark:hover:text-blue-300"
                  >
                    {children}
                  </a>
                ),
                hr: () => (
                  <hr className="my-3 border-gray-200 dark:border-gray-700" />
                ),
              }}
            >
              {markdownContent}
            </ReactMarkdown>
          </div>
        </div>
      </div>
    </div>
  );
}

function VersionCard({
  entry,
  defaultOpen,
  searchQuery,
}: {
  entry: ParsedVersion;
  defaultOpen: boolean;
  searchQuery: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(
    defaultOpen ? undefined : 0,
  );

  useEffect(() => {
    if (!contentRef.current) return;
    if (open) {
      setHeight(contentRef.current.scrollHeight);
      const timer = setTimeout(() => setHeight(undefined), 300);
      return () => clearTimeout(timer);
    } else {
      setHeight(contentRef.current.scrollHeight);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setHeight(0));
      });
    }
  }, [open]);

  const summary = buildSummary(entry.subsections);

  const matchesSearch = useMemo(() => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    if (entry.version.toLowerCase().includes(q)) return true;
    if (entry.date.toLowerCase().includes(q)) return true;
    // Prose releases carry no subsections — search the raw content too
    if (entry.content.toLowerCase().includes(q)) return true;
    for (const sub of entry.subsections) {
      if (sub.label.toLowerCase().includes(q)) return true;
      for (const item of sub.items) {
        if (item.toLowerCase().includes(q)) return true;
      }
    }
    return false;
  }, [entry, searchQuery]);

  if (!matchesSearch) return null;

  return (
    <article
      id={entry.id}
      className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/60 shadow-sm transition-shadow duration-300 hover:shadow-md"
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full text-left p-5 md:p-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 rounded-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 mb-1">
              <h2 className="text-lg md:text-xl font-[family-name:var(--font-space-grotesk)] font-semibold tracking-tight text-gray-900 dark:text-gray-100 truncate">
                {entry.version}
              </h2>
              <span className="text-xs font-mono text-gray-400 dark:text-gray-400 whitespace-nowrap">
                {entry.date}
              </span>
            </div>
            {summary && (
              <p className="text-xs text-gray-500 dark:text-gray-400 font-mono">
                {entry.totalChanges} changes: {summary}
              </p>
            )}
          </div>
          <span
            className={clsx(
              "mt-1 flex-shrink-0 text-gray-400 dark:text-gray-400 transition-transform duration-300",
              open && "rotate-180",
            )}
          >
            <ChevronDown size={20} />
          </span>
        </div>
      </button>

      <div
        ref={contentRef}
        style={{ height: height === undefined ? "auto" : height }}
        className="overflow-hidden transition-[height] duration-300 ease-in-out"
      >
        <div className="px-5 md:px-6 pb-5 md:pb-6 pt-2 border-t border-gray-100 dark:border-gray-800">
          {entry.subsections.length === 0 ? (
            /* Prose-style release notes (no ### subsections): render markdown directly */
            <div className="text-sm leading-relaxed text-gray-700 dark:text-gray-300">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  p: ({ children }) => (
                    <p className="my-2.5 leading-relaxed">{children}</p>
                  ),
                  ul: ({ children }) => (
                    <ul className="my-2 pl-5 list-disc space-y-1 marker:text-gray-400">
                      {children}
                    </ul>
                  ),
                  ol: ({ children }) => (
                    <ol className="my-2 pl-5 list-decimal space-y-1 marker:text-gray-400">
                      {children}
                    </ol>
                  ),
                  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
                  strong: ({ children }) => (
                    <strong className="font-semibold text-gray-900 dark:text-gray-100">
                      {children}
                    </strong>
                  ),
                  a: ({ href, children }) => (
                    <a
                      href={href}
                      className="text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:text-blue-700 dark:hover:text-blue-300"
                    >
                      {children}
                    </a>
                  ),
                  hr: () => <hr className="my-3 border-gray-200 dark:border-gray-700" />,
                }}
              >
                {entry.content}
              </ReactMarkdown>
            </div>
          ) : (
            entry.subsections.map((sub) => (
              <CollapsibleSection
                key={sub.label}
                label={sub.label}
                items={sub.items}
                defaultOpen={defaultOpen}
              />
            ))
          )}
        </div>
      </div>
    </article>
  );
}

function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 400);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  return (
    <button
      type="button"
      onClick={scrollToTop}
      aria-label="Back to top"
      className={clsx(
        "fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-full",
        "bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900",
        "shadow-lg hover:shadow-xl transition-all duration-300",
        "hover:scale-105 active:scale-95",
        visible
          ? "opacity-100 translate-y-0"
          : "opacity-0 translate-y-4 pointer-events-none",
      )}
    >
      <ArrowUp size={16} />
      <span className="text-sm font-medium">Top</span>
    </button>
  );
}

export default function ChangelogClient({
  versions,
}: {
  versions: VersionBlock[];
}) {
  const [searchQuery, setSearchQuery] = useState("");

  const parsedVersions = useMemo(() => versions.map(parseVersion), [versions]);

  const filteredVersions = useMemo(() => {
    if (!searchQuery.trim()) return parsedVersions;
    const q = searchQuery.toLowerCase();
    return parsedVersions.filter((v) => {
      if (v.version.toLowerCase().includes(q)) return true;
      if (v.date.toLowerCase().includes(q)) return true;
      if (v.content.toLowerCase().includes(q)) return true;
      for (const sub of v.subsections) {
        if (sub.label.toLowerCase().includes(q)) return true;
        for (const item of sub.items) {
          if (item.toLowerCase().includes(q)) return true;
        }
      }
      return false;
    });
  }, [parsedVersions, searchQuery]);

  return (
    <div className="min-h-screen flex flex-col">
      <div className="container mx-auto px-4 py-8 md:py-12 flex-grow">
        <div className="max-w-4xl mx-auto">
          <header className="mb-8">
            <h1 className="text-3xl md:text-4xl font-[family-name:var(--font-space-grotesk)] font-semibold tracking-tight text-gray-900 dark:text-gray-100">
              Changelog
            </h1>
            <p className="mt-2 text-sm md:text-base text-gray-500 dark:text-gray-400 max-w-2xl">
              Release notes, security updates, and feature milestones.
            </p>
          </header>

          <div className="relative mb-8">
            <Search
              size={18}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-400 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search versions, features, fixes..."
              className={clsx(
                "w-full pl-10 pr-4 py-3 rounded-xl border text-sm",
                "bg-white dark:bg-gray-900/60",
                "border-gray-200 dark:border-gray-700",
                "text-gray-900 dark:text-gray-100",
                "placeholder:text-gray-400 dark:placeholder:text-gray-500",
                "focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400 dark:focus:border-blue-500",
                "transition-all duration-200",
              )}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
              >
                Clear
              </button>
            )}
          </div>

          <div className="space-y-5">
            {versions.length === 0 ? (
              <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/60 p-8 text-center">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">
                  Changelog data not loaded
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  The changelog file could not be loaded. Please check the server
                  console for path details.
                </p>
              </div>
            ) : filteredVersions.length === 0 ? (
              <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/60 p-8 text-center">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">
                  No matching versions
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  No versions match your search.
                </p>
              </div>
            ) : (
              filteredVersions.map((entry, index) => (
                <VersionCard
                  key={entry.id}
                  entry={entry}
                  defaultOpen={index < 2}
                  searchQuery={searchQuery}
                />
              ))
            )}
          </div>

          <div className="mt-12 pt-6 border-t border-gray-200 dark:border-gray-700">
            <p className="text-xs text-gray-400 dark:text-gray-400 text-center">
              Showing {filteredVersions.length} of {parsedVersions.length}{" "}
              versions
              {searchQuery && ` · Filtered by "${searchQuery}"`}
            </p>
          </div>
        </div>
      </div>

      <Footer />
      <BackToTop />
    </div>
  );
}
