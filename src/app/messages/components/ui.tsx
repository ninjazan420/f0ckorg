import type { OtherUser } from "./types";

export function Avatar({ user, size = 40 }: { user: OtherUser | null; size?: number }) {
  if (user?.avatar) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={user.avatar}
        alt={`${user.username}'s avatar`}
        width={size}
        height={size}
        loading="lazy"
        className="rounded-full object-cover shrink-0 bg-zinc-200 dark:bg-zinc-700"
        style={{ width: size, height: size }}
      />
    );
  }
  const letter = (user?.username?.[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden
      className="rounded-full shrink-0 flex items-center justify-center font-semibold bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-200"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {letter}
    </span>
  );
}

/** Shared error/empty panel with an optional retry action. */
export function StateCard({
  tone = "neutral",
  icon,
  title,
  description,
  actionLabel,
  onAction,
  actionDisabled = false,
}: {
  tone?: "neutral" | "error";
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
}) {
  const error = tone === "error";
  return (
    <div
      className={`text-center py-10 px-4 rounded-2xl border ${
        error
          ? "border-red-200 dark:border-red-900/50 bg-red-50/60 dark:bg-red-950/20"
          : "border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/40"
      }`}
      role={error ? "alert" : undefined}
    >
      {icon && (
        <div className="text-3xl mb-2" aria-hidden>
          {icon}
        </div>
      )}
      <p
        className={`text-sm font-medium ${
          error
            ? "text-red-700 dark:text-red-300"
            : "text-zinc-700 dark:text-zinc-300"
        }`}
      >
        {title}
      </p>
      {description && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-xs mx-auto leading-relaxed">
          {description}
        </p>
      )}
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          disabled={actionDisabled}
          className={`mt-4 px-4 py-2 text-sm font-semibold rounded-xl border transition-colors disabled:opacity-50 ${
            error
              ? "border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/40"
              : "border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          }`}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 py-2" role="status" aria-busy="true">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className={`animate-pulse flex ${i % 2 ? "justify-end" : "justify-start"}`}
        >
          <div className="h-10 w-2/3 max-w-xs bg-zinc-200 dark:bg-zinc-800 rounded-2xl" />
        </div>
      ))}
    </div>
  );
}

export function LoadingConversations() {
  return (
    <div className="space-y-2 py-2" role="status" aria-busy="true">
      <span className="sr-only">Loading conversations…</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="animate-pulse flex items-center gap-3 p-3 rounded-2xl">
          <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-zinc-800" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-2/5 bg-zinc-200 dark:bg-zinc-800 rounded" />
            <div className="h-3 w-4/5 bg-zinc-100 dark:bg-zinc-800/60 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}
