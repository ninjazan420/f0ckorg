import { Avatar, LoadingConversations, StateCard } from "./ui";
import type { Conversation } from "./types";
import { previewText, relativeTime } from "./helpers";

export function ConversationList({
  conversations,
  activeId,
  loading,
  error,
  onOpen,
  onRetry,
  onRequestDelete,
  confirmDeleteId,
  deletingId,
  onConfirmDelete,
  onCancelDelete,
  children,
}: {
  conversations: Conversation[];
  activeId: string | null;
  loading: boolean;
  error: string | null;
  onOpen: (id: string) => void;
  onRetry: () => void;
  onRequestDelete: (id: string) => void;
  confirmDeleteId: string | null;
  deletingId: string | null;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
  children?: React.ReactNode;
}) {
  return (
    <section
      aria-label="Conversations"
      className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 backdrop-blur-md p-4 flex flex-col max-h-[70vh] md:max-h-none overflow-hidden"
    >
      {children}

      <div className="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
        {loading ? (
          <LoadingConversations />
        ) : error ? (
          <StateCard
            tone="error"
            icon="⚠️"
            title={error}
            description="Check your connection and try again."
            actionLabel="Retry"
            onAction={onRetry}
          />
        ) : conversations.length === 0 ? (
          <div className="text-center py-10 px-4">
            <div className="text-4xl mb-3" aria-hidden>
              💬
            </div>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              No conversations yet
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
              Search a username above to start your first chat.
            </p>
          </div>
        ) : (
          <ul className="space-y-1">
            {conversations.map((c) => {
              const username = c.otherUser?.username ?? "Unknown user";
              const isActive = activeId === c.id;
              return (
                <li key={c.id}>
                  <div
                    className={[
                      "group flex items-center gap-2 p-2.5 rounded-xl border transition-colors",
                      isActive
                        ? "border-purple-300 dark:border-purple-800 bg-purple-50/70 dark:bg-purple-950/25"
                        : "border-transparent hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60",
                    ].join(" ")}
                  >
                    <button
                      type="button"
                      onClick={() => onOpen(c.id)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left"
                      aria-label={`Open conversation with ${username}`}
                      aria-current={isActive ? "true" : undefined}
                    >
                      <Avatar user={c.otherUser} />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="font-medium text-sm truncate text-zinc-900 dark:text-zinc-100">
                            {username}
                          </span>
                          {c.unreadCount > 0 && (
                            <span className="shrink-0 text-[11px] font-bold bg-purple-600 text-white min-w-5 h-5 px-1.5 inline-flex items-center justify-center rounded-full">
                              {c.unreadCount > 99 ? "99+" : c.unreadCount}
                              <span className="sr-only"> unread</span>
                            </span>
                          )}
                        </span>
                        <span className="flex items-baseline justify-between gap-2 mt-0.5">
                          <span
                            className={`text-xs truncate ${
                              c.unreadCount > 0
                                ? "text-zinc-700 dark:text-zinc-200 font-medium"
                                : "text-zinc-500 dark:text-zinc-400"
                            }`}
                          >
                            {previewText(
                              c.lastMessage?.content ?? "",
                              c.lastMessage?.attachmentCount ?? 0,
                            )}
                          </span>
                          {c.lastMessage && (
                            <span className="shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                              {relativeTime(c.lastMessage.createdAt)}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>

                    {confirmDeleteId === c.id ? (
                      <span className="shrink-0 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onConfirmDelete(c.id)}
                          disabled={deletingId === c.id}
                          aria-label={`Confirm delete conversation with ${username}`}
                          className="px-2 py-1 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          {deletingId === c.id ? "…" : "Delete?"}
                        </button>
                        <button
                          type="button"
                          onClick={onCancelDelete}
                          aria-label="Cancel delete"
                          className="px-2 py-1 text-xs rounded-lg border border-zinc-300 dark:border-zinc-600 text-zinc-600 dark:text-zinc-300"
                        >
                          No
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onRequestDelete(c.id)}
                        aria-label={`Delete conversation with ${username}`}
                        title="Delete conversation"
                        className="shrink-0 p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                      >
                        <span aria-hidden>🗑</span>
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
