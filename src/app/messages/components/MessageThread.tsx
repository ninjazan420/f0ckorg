import { useEffect, useRef } from "react";
import Link from "next/link";
import { Avatar, LoadingRows, StateCard } from "./ui";
import { MessageBubble } from "./MessageBubble";
import { groupByDay, isPendingMessage } from "./helpers";
import type { ChatMessage, OtherUser, PendingMessage } from "./types";

export function MessageThread({
  otherUser,
  messages,
  pending,
  viewerId,
  loading,
  error,
  hasMore,
  loadingOlder,
  activeConversationId,
  confirmDeleteId,
  deletingConvId,
  deletingMsgId,
  onLoadOlder,
  onRetry,
  onBack,
  onRequestDeleteMessage,
  onCancelDelete,
  onDeleteMessage,
  onRetrySend,
  onRequestDeleteConversation,
  onConfirmDeleteConversation,
  children,
}: {
  otherUser: OtherUser | null;
  messages: ChatMessage[];
  pending: PendingMessage[];
  viewerId: string;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  loadingOlder: boolean;
  activeConversationId: string | null;
  confirmDeleteId: string | null;
  deletingConvId: string | null;
  deletingMsgId: string | null;
  onLoadOlder: () => void;
  onRetry: () => void;
  onBack: () => void;
  onRequestDeleteMessage: (id: string) => void;
  onCancelDelete: () => void;
  onDeleteMessage: (id: string) => void;
  onRetrySend: (id: string) => void;
  onRequestDeleteConversation: (id: string) => void;
  onConfirmDeleteConversation: (id: string) => void;
  children: React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastIdRef = useRef<string | null>(null);

  const combined: Array<ChatMessage | PendingMessage> = [...messages, ...pending];
  const groups = groupByDay(combined);
  const lastId = combined[combined.length - 1]?.id ?? null;

  // Jump to the newest message only when the thread is (re)opened or the user
  // is already near the bottom — never yank them out of history they read.
  useEffect(() => {
    if (lastId === lastIdRef.current) return;
    const freshThread = lastIdRef.current === null;
    lastIdRef.current = lastId;
    const el = scrollRef.current;
    if (!el || lastId === null) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 180;
    if (freshThread || nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastId]);

  const conversationDeleteArmed = activeConversationId
    ? confirmDeleteId === activeConversationId
    : false;

  return (
    <section
      aria-label="Message thread"
      className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 backdrop-blur-md flex flex-col min-h-[52vh] h-[calc(100dvh-13rem)] md:h-[calc(100vh-15rem)] overflow-hidden"
    >
      <header className="shrink-0 flex items-center gap-3 px-4 py-3 border-b border-zinc-200/70 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/70 backdrop-blur-md">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="md:hidden shrink-0 h-8 w-8 grid place-items-center rounded-lg border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300"
        >
          <span aria-hidden>←</span>
        </button>
        <Avatar user={otherUser} size={34} />
        <div className="min-w-0 flex-1">
          {otherUser ? (
            <Link
              href={`/user/${otherUser.username}`}
              className="block font-medium text-sm text-zinc-900 dark:text-zinc-100 hover:text-purple-600 dark:hover:text-purple-400 truncate"
            >
              {otherUser.username}
            </Link>
          ) : (
            <span className="block text-sm font-medium text-zinc-500 dark:text-zinc-400">
              Unknown user
            </span>
          )}
          <span className="flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span aria-hidden>🔒</span>
            Encrypted at rest · HTTPS transport
          </span>
        </div>

        {activeConversationId &&
          (conversationDeleteArmed ? (
            <span className="shrink-0 flex items-center gap-1">
              <button
                type="button"
                onClick={() => onConfirmDeleteConversation(activeConversationId)}
                disabled={deletingConvId === activeConversationId}
                className="px-2 py-1 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingConvId === activeConversationId ? "…" : "Delete?"}
              </button>
              <button
                type="button"
                onClick={onCancelDelete}
                className="px-2 py-1 text-xs rounded-lg border border-zinc-300 dark:border-zinc-600 text-zinc-600 dark:text-zinc-300"
              >
                No
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onRequestDeleteConversation(activeConversationId)}
              aria-label="Delete this conversation"
              title="Delete conversation"
              className="shrink-0 p-1.5 rounded-lg text-xs text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              <span aria-hidden>🗑</span>
            </button>
          ))}
      </header>

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
      >
        {hasMore && (
          <div className="text-center pb-1">
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={loadingOlder}
              className="text-xs font-medium text-purple-600 dark:text-purple-400 hover:underline disabled:opacity-50"
            >
              {loadingOlder ? "Loading…" : "Load older messages"}
            </button>
          </div>
        )}

        {loading && messages.length === 0 ? (
          <LoadingRows />
        ) : error ? (
          <StateCard
            tone="error"
            icon="⚠️"
            title={error}
            description="The conversation could not be loaded."
            actionLabel="Retry"
            onAction={onRetry}
          />
        ) : messages.length === 0 && pending.length === 0 ? (
          <div className="text-center py-10 px-4">
            <div className="text-3xl mb-2" aria-hidden>
              👋
            </div>
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Say hello to {otherUser?.username ?? "them"}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              No messages here yet — the first one is yours.
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.key || group.label} className="space-y-2.5">
              <div className="flex items-center gap-3 py-1.5">
                <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" aria-hidden />
                <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 dark:text-zinc-500">
                  {group.label}
                </span>
                <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" aria-hidden />
              </div>
              {group.items.map((m) => (
                <MessageBubble
                  key={m.id}
                  message={m}
                  // Optimistic bubbles are always the viewer's own.
                  mine={isPendingMessage(m) ? true : m.sender?.id === viewerId}
                  senderName={
                    isPendingMessage(m) ? "" : (m.sender?.username ?? "")
                  }
                  deleting={deletingMsgId === m.id}
                  confirmDelete={confirmDeleteId === m.id}
                  onRequestDelete={onRequestDeleteMessage}
                  onCancelDelete={onCancelDelete}
                  onDelete={onDeleteMessage}
                  onRetry={onRetrySend}
                />
              ))}
            </div>
          ))
        )}
      </div>

      {children}
    </section>
  );
}
