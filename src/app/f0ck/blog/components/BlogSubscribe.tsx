import { Rss } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Compact RSS entry point for the blog.
 *
 * There is deliberately no e-mail subscription here: the blog is followed via
 * the RSS feed at /api/blog/rss. The subscribe API route still exists for
 * later use, it is just no longer surfaced in the UI.
 *
 * Server component on purpose — no client JS, no state, no API calls.
 */

interface BlogSubscribeProps {
  className?: string;
}

export default function BlogSubscribe({ className }: BlogSubscribeProps) {
  return (
    <div className={cn("flex items-center justify-center", className)}>
      {/* API route (feed), not an app page - a plain <a> is the correct element. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a
        href="/api/blog/rss"
        aria-label="Follow the f0ck.org blog via RSS feed"
        className="glass inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:text-purple-700 dark:text-gray-400 dark:hover:text-purple-300"
      >
        <Rss
          aria-hidden="true"
          className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400"
        />
        RSS
      </a>
    </div>
  );
}
