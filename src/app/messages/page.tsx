"use client";

import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useSession } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { toast } from "react-hot-toast";
import { ConversationList } from "./components/ConversationList";
import { MessageThread } from "./components/MessageThread";
import { MessageComposer } from "./components/MessageComposer";
import { NewConversationBox } from "./components/NewConversationBox";
import type {
  Attachment,
  ChatMessage,
  Conversation,
  OtherUser,
  PendingMessage,
} from "./components/types";

const POLL_INTERVAL_MS = 15000;

function PageSkeleton() {
  return (
    <div className="container mx-auto px-4 py-8 max-w-5xl">
      <div className="animate-pulse space-y-3" role="status" aria-busy="true">
        <span className="sr-only">Loading messages…</span>
        <div className="h-8 w-56 bg-zinc-200 dark:bg-zinc-800 rounded-lg" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="h-64 bg-zinc-100 dark:bg-zinc-800/50 rounded-2xl" />
          <div className="h-64 bg-zinc-100 dark:bg-zinc-800/50 rounded-2xl md:col-span-2" />
        </div>
      </div>
    </div>
  );
}

export default function MessagesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <MessagesContent />
    </Suspense>
  );
}

function MessagesContent() {
  const { data: session, status } = useSession();
  const searchParams = useSearchParams();
  const viewerId = session?.user?.id ?? "";

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [isPremium, setIsPremium] = useState(false);
  const [deletingConvId, setDeletingConvId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingMsgId, setDeletingMsgId] = useState<string | null>(null);
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage[]>([]);

  // Deep-linked conversation that is not in the list (e.g. just created).
  const [deepLinkedUser, setDeepLinkedUser] = useState<OtherUser | null>(null);

  const pendingSeqRef = useRef(0);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  const fetchConversations = useCallback(async () => {
    setListError(null);
    try {
      const res = await fetch("/api/conversations", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load conversations");
      const data = await res.json();
      setConversations(data.conversations ?? []);
    } catch {
      setListError("Could not load conversations.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  const fetchMessages = useCallback(
    async (conversationId: string, pageNum = 1, append = false) => {
      if (append) setLoadingOlder(true);
      else {
        setLoadingThread(true);
        setThreadError(null);
      }
      try {
        const res = await fetch(
          `/api/conversations/${conversationId}/messages?limit=30&page=${pageNum}`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error("Failed to load messages");
        const data = await res.json();
        // API returns newest-first; display oldest-first.
        const ordered = [...(data.messages ?? [])].reverse() as ChatMessage[];
        setMessages((prev) => (append ? [...ordered, ...prev] : ordered));
        setHasMore(data.pagination?.hasMore ?? false);
        setPage(pageNum);
      } catch {
        if (!append) setThreadError("Could not load messages.");
        else toast.error("Could not load older messages");
      } finally {
        setLoadingThread(false);
        setLoadingOlder(false);
      }
    },
    [],
  );

  const markRead = useCallback(async (conversationId: string) => {
    try {
      await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markRead: true }),
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)),
      );
    } catch {
      /* best effort */
    }
  }, []);

  // Initial load + premium flag.
  useEffect(() => {
    if (status !== "authenticated") return;
    fetchConversations();
    fetch("/api/user/premium")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setIsPremium(!!d?.isPremium))
      .catch(() => {});
  }, [status, fetchConversations]);

  // Deep-link: /messages?c=<conversationId>
  useEffect(() => {
    const c = searchParams?.get("c");
    if (c) setActiveId(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Header of a deep-linked conversation resolves via the thread endpoint
  // when it is not (yet) part of the list.
  useEffect(() => {
    if (!activeId || status !== "authenticated") return;
    if (conversations.some((c) => c.id === activeId)) {
      setDeepLinkedUser(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/conversations/${activeId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.conversation?.otherUser) {
          setDeepLinkedUser(d.conversation.otherUser);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeId, status, conversations]);

  // Thread load + polling while a conversation is open.
  useEffect(() => {
    if (!activeId || status !== "authenticated") return;
    fetchMessages(activeId, 1, false);
    markRead(activeId);
    const t = setInterval(() => {
      fetchMessages(activeId, 1, false);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(t);
  }, [activeId, status, fetchMessages, markRead]);

  const openConversation = (id: string) => {
    setActiveId(id);
    setMessages([]);
    setPage(1);
    setThreadError(null);
    setConfirmDeleteMsgId(null);
    setConfirmDeleteId(null);
    setPending([]);
    setDraft("");
    setFiles([]);
  };

  const startConversation = async (username: string) => {
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || "Could not start conversation");
        return;
      }
      await fetchConversations();
      openConversation(data.conversation.id);
    } catch {
      toast.error("Could not start conversation");
    }
  };

  const deleteConversation = async (id: string) => {
    if (deletingConvId) return;
    setDeletingConvId(id);
    try {
      const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || "Could not delete conversation");
        return;
      }
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
        setPending([]);
      }
      setConfirmDeleteId(null);
      toast.success("Conversation deleted");
    } catch {
      toast.error("Could not delete conversation");
    } finally {
      setDeletingConvId(null);
    }
  };

  const deleteMessage = async (messageId: string) => {
    if (!activeId || deletingMsgId) return;
    setDeletingMsgId(messageId);
    try {
      const res = await fetch(
        `/api/conversations/${activeId}/messages?messageId=${encodeURIComponent(messageId)}`,
        { method: "DELETE" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || "Could not delete message");
        return;
      }
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      setPending((prev) => prev.filter((m) => m.id !== messageId));
      setConfirmDeleteMsgId(null);
      fetchConversations();
      toast.success("Message deleted");
    } catch {
      toast.error("Could not delete message");
    } finally {
      setDeletingMsgId(null);
    }
  };

  /** Sends one optimistic entry; on failure it stays visible as "Not sent". */
  const dispatch = useCallback(
    async (entry: PendingMessage) => {
      const conversationId = activeIdRef.current;
      if (!conversationId) return;

      try {
        let res: Response;
        if (entry.files.length > 0) {
          const form = new FormData();
          form.set("content", entry.content);
          for (const f of entry.files) form.append("files", f);
          res = await fetch(`/api/conversations/${conversationId}/messages`, {
            method: "POST",
            body: form,
          });
        } else {
          res = await fetch(`/api/conversations/${conversationId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: entry.content }),
          });
        }

        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not send message");

        setPending((prev) => prev.filter((m) => m.id !== entry.id));
        setDraft((current) => (current === entry.content ? "" : current));
        setFiles((current) =>
          current.length === entry.files.length &&
          current.every((f, i) => f === entry.files[i])
            ? []
            : current,
        );
        await fetchMessages(conversationId, 1, false);
        fetchConversations();
      } catch (error) {
        setPending((prev) =>
          prev.map((m) => (m.id === entry.id ? { ...m, status: "failed" } : m)),
        );
        toast.error(
          error instanceof Error && error.message
            ? `Message not sent: ${error.message}`
            : "Message not sent — use Retry",
        );
      } finally {
        setSending(false);
      }
    },
    [fetchConversations, fetchMessages],
  );

  const sendMessage = () => {
    const conversationId = activeId;
    if (!conversationId || sending) return;
    if (!draft.trim() && files.length === 0) {
      toast.error("Write a message or attach a file");
      return;
    }
    const entry: PendingMessage = {
      id: `pending-${++pendingSeqRef.current}`,
      content: draft.trim(),
      attachments: files.map((f) => ({
        url: "",
        name: f.name,
        size: f.size,
        mime: f.type || "application/octet-stream",
      })),
      createdAt: new Date().toISOString(),
      status: "sending",
      files,
    };
    setSending(true);
    setPending((prev) => [...prev, entry]);
    void dispatch(entry);
  };

  const retrySend = (id: string) => {
    const entry = pending.find((m) => m.id === id);
    if (!entry || sending) return;
    setSending(true);
    setPending((prev) => prev.map((m) => (m.id === id ? { ...m, status: "sending" } : m)));
    void dispatch(entry);
  };

  if (status === "loading") return <PageSkeleton />;

  if (status !== "authenticated" || !session?.user) {
    return (
      <div className="container mx-auto px-4 py-16 text-center max-w-md">
        <div className="p-8 rounded-2xl bg-white/60 dark:bg-zinc-900/60 backdrop-blur-md border border-zinc-200 dark:border-zinc-800">
          <div className="text-5xl mb-4" aria-hidden>
            ✉️
          </div>
          <h1 className="text-2xl font-semibold mb-2 text-zinc-900 dark:text-zinc-100">
            Messages
          </h1>
          <p className="text-zinc-500 dark:text-zinc-400 mb-6 text-sm">
            Sign in to read and send private messages.
          </p>
          <Link
            href="/login"
            className="inline-block px-6 py-2 rounded-xl bg-purple-600 text-white text-sm font-semibold hover:bg-purple-700"
          >
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  const active =
    conversations.find((c) => c.id === activeId) ??
    (activeId && deepLinkedUser
      ? {
          id: activeId,
          otherUser: deepLinkedUser,
          lastMessage: null,
          unreadCount: 0,
          updatedAt: "",
        }
      : null);
  const totalUnread = conversations.reduce((n, c) => n + (c.unreadCount || 0), 0);
  const showThreadOnMobile = !!activeId;

  return (
    <div className="container mx-auto px-4 py-6 sm:py-8 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
          Messages
          {totalUnread > 0 && (
            <span className="ml-2 align-middle text-xs font-bold bg-purple-600 text-white px-2 py-1 rounded-full">
              {totalUnread} unread
            </span>
          )}
        </h1>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          {isPremium
            ? "Premium: unlimited conversations & messages"
            : `${conversations.length}/10 conversations · 50 messages/day (free)`}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className={`${showThreadOnMobile ? "hidden md:block" : "block"}`}>
          <ConversationList
            conversations={conversations}
            activeId={activeId}
            loading={loadingList}
            error={listError}
            onOpen={openConversation}
            onRetry={() => {
              setLoadingList(true);
              fetchConversations();
            }}
            onRequestDelete={(id) => setConfirmDeleteId(id)}
            confirmDeleteId={confirmDeleteId}
            deletingId={deletingConvId}
            onConfirmDelete={deleteConversation}
            onCancelDelete={() => setConfirmDeleteId(null)}
          >
            <NewConversationBox
              onStarted={startConversation}
              currentUsername={
                session.user.username ?? (session.user as { name?: string }).name
              }
            />
          </ConversationList>
        </div>

        <div className={`md:col-span-2 ${showThreadOnMobile ? "block" : "hidden md:block"}`}>
          {active ? (
            <MessageThread
              otherUser={active.otherUser}
              messages={messages}
              pending={pending}
              viewerId={viewerId}
              loading={loadingThread}
              error={threadError}
              hasMore={hasMore}
              loadingOlder={loadingOlder}
              activeConversationId={active.id}
              confirmDeleteId={confirmDeleteMsgId}
              deletingConvId={deletingConvId}
              deletingMsgId={deletingMsgId}
              onLoadOlder={() => fetchMessages(active.id, page + 1, true)}
              onRetry={() => fetchMessages(active.id, 1, false)}
              onBack={() => setActiveId(null)}
              onRequestDeleteMessage={(id) => setConfirmDeleteMsgId(id)}
              onCancelDelete={() => setConfirmDeleteMsgId(null)}
              onDeleteMessage={deleteMessage}
              onRetrySend={retrySend}
              onRequestDeleteConversation={(id) => setConfirmDeleteId(id)}
              onConfirmDeleteConversation={deleteConversation}
            >
              <MessageComposer
                draft={draft}
                onDraftChange={setDraft}
                files={files}
                onFilesChange={setFiles}
                sending={sending}
                isPremium={isPremium}
                onSend={sendMessage}
                disabled={!activeId}
              />
            </MessageThread>
          ) : (
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 backdrop-blur-md flex flex-col items-center justify-center text-center py-16 px-6 min-h-[52vh] h-[calc(100dvh-13rem)] md:h-[calc(100vh-15rem)]">
              <div className="text-4xl mb-3" aria-hidden>
                💭
              </div>
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                Select a conversation
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-xs leading-relaxed">
                Pick a chat on the left to read and reply — or start a new one
                with a username.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
