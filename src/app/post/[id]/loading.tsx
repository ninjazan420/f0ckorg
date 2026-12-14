export default function PostLoading() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-4" role="status" aria-label="Loading post">
      <span className="sr-only">Loading post…</span>
      <div className="flex flex-col lg:flex-row gap-6" aria-hidden="true">
        <div className="flex-1 min-w-0">
          <div className="aspect-[4/3] w-full rounded-xl bg-gray-200 dark:bg-zinc-800 animate-pulse" />
          <div className="mt-4 h-6 w-2/3 rounded bg-gray-200 dark:bg-zinc-800 animate-pulse" />
          <div className="mt-2 h-4 w-1/3 rounded bg-gray-200 dark:bg-zinc-800 animate-pulse" />
        </div>
        <div className="w-full lg:w-80 space-y-6">
          <div className="rounded-xl border border-gray-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 p-4">
            <div className="flex gap-3">
              <div className="h-16 w-16 rounded-lg bg-gray-200 dark:bg-zinc-800 animate-pulse" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-24 rounded bg-gray-200 dark:bg-zinc-800 animate-pulse" />
                <div className="h-3 w-40 rounded bg-gray-200 dark:bg-zinc-800 animate-pulse" />
                <div className="h-3 w-32 rounded bg-gray-200 dark:bg-zinc-800 animate-pulse" />
              </div>
            </div>
          </div>
          <div className="h-40 rounded-xl bg-gray-200 dark:bg-zinc-800 animate-pulse" />
        </div>
      </div>
    </div>
  );
}
