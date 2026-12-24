"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import {
  AlertTriangle,
  CheckCircle2,
  Inbox,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
} from "lucide-react";

type Priority = "low" | "normal" | "high" | "urgent";
type Status = "open" | "claimed" | "closed";

interface QueueRow {
  id: string;
  ticketNumber: string;
  category: string;
  status: Status;
  priority: Priority;
  subject: string | null;
  preview: string | null;
  hasEmail: boolean;
  claimedBy: string | null;
  claimedByName: string | null;
  claimedAt: string | null;
  closedAt: string | null;
  replyCount: number;
  userAgent: string;
  createdAt: string;
  updatedAt: string;
  canModify: boolean;
  isMine: boolean;
  handledBy: string | null;
}

interface DetailReply {
  id: string;
  author: "reporter" | "staff";
  body: string | null;
  staffName: string | null;
  createdAt: string;
  unavailable: boolean;
}

interface Detail {
  id: string;
  ticketNumber: string;
  category: string;
  status: Status;
  priority: Priority;
  subject: string | null;
  message: string | null;
  email: string | null;
  userAgent: string;
  createdAt: string;
  updatedAt: string;
  claimedBy: string | null;
  claimedByName: string | null;
  claimedAt: string | null;
  closedAt: string | null;
  replyCount: number;
  canModify: boolean;
  canRelease: boolean;
  viewerRole: string;
  replies: DetailReply[];
  assignHistory: Array<{
    action: string;
    userName: string;
    note?: string;
    createdAt: string;
  }>;
}

const PRIORITY_STYLE: Record<Priority, string> = {
  low: "bg-gray-500/15 text-gray-600 dark:text-gray-400 border-gray-500/30",
  normal: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
  high: "bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30",
  urgent: "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30",
};

const STATUS_STYLE: Record<Status, string> = {
  open: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-yellow-500/30",
  claimed: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
  closed: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
};

const CATEGORY_LABEL: Record<string, string> = {
  general: "General",
  bug: "Bug report",
  abuse: "Abuse",
  dmca: "DMCA",
  appeal: "Appeal",
  other: "Other",
};

const REPLY_MIN = 20;
const REPLY_MAX = 5000;

function Badge({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase tracking-wide ${className}`}
    >
      {children}
    </span>
  );
}

function fmt(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ContactTicketsPanel({
  initialTicketId = null,
}: {
  /** Set from `?ticket=<id>` deep links in staff mails. */
  initialTicketId?: string | null;
}) {
  const { data: session } = useSession();
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [counts, setCounts] = useState({ open: 0, claimed: 0, closed: 0, total: 0 });
  const [statusFilter, setStatusFilter] = useState<Status | "all">(
    initialTicketId ? "all" : "open",
  );
  const [priorityFilter, setPriorityFilter] = useState<Priority | "all">("all");
  const [onlyMine, setOnlyMine] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(initialTicketId);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [replyText, setReplyText] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const role = session?.user?.role;
  const isStaff = !!role && ["moderator", "admin"].includes(role);
  const isAdmin = role === "admin";
  const requestedDeepLink = useRef<string | null>(initialTicketId);

  const loadQueue = useCallback(async () => {
    if (!isStaff) return;
    try {
      setListError(null);
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (priorityFilter !== "all") params.set("priority", priorityFilter);
      if (onlyMine) params.set("mine", "true");
      const response = await fetch(
        `/api/moderation/contact-tickets?${params.toString()}&_cache=${Date.now()}`,
      );
      if (!response.ok) throw new Error(`Error ${response.status}`);
      const data = await response.json();
      setRows(data.tickets ?? []);
      setCounts(data.counts ?? { open: 0, claimed: 0, closed: 0, total: 0 });
    } catch (error) {
      console.error("Failed to load contact tickets:", error);
      setListError("Could not load the contact queue.");
    } finally {
      setLoading(false);
    }
  }, [isStaff, statusFilter, priorityFilter, onlyMine]);

  useEffect(() => {
    if (!isStaff) return;
    void loadQueue();
    const interval = setInterval(loadQueue, 45000);
    return () => clearInterval(interval);
  }, [isStaff, loadQueue]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch(
        `/api/moderation/contact-tickets/${id}?_cache=${Date.now()}`,
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || `Error ${response.status}`);
      }
      setDetail(data.ticket as Detail);
      setReplyText("");
    } catch (error) {
      setDetail(null);
      setActionError(error instanceof Error ? error.message : "Could not load the ticket.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // Deep link from a staff mail: select the row once the queue has loaded.
  useEffect(() => {
    const wanted = requestedDeepLink.current;
    if (!wanted || rows.length === 0) return;
    const found = rows.find((r) => r.id === wanted);
    if (found) {
      setSelectedId(wanted);
      setStatusFilter("all");
      requestedDeepLink.current = null;
    }
  }, [rows]);

  const runAction = useCallback(
    async (
      id: string,
      action: "claim" | "close" | "reply" | "release" | "delete",
      body?: Record<string, unknown>,
      successMessage?: string,
    ) => {
      setBusy(action);
      setActionError(null);
      setActionSuccess(null);
      try {
        const response = await fetch(
          `/api/moderation/contact-tickets/${id}/${action}`,
          {
            method: action === "delete" ? "DELETE" : "POST",
            headers: { "Content-Type": "application/json" },
            body: action === "delete" ? undefined : JSON.stringify(body ?? {}),
          },
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(
            data.error || `${action} failed (${response.status})`,
          );
        }
        if (data.warning) setActionError(data.warning);
        setActionSuccess(data.message ?? successMessage ?? "Done.");
        await Promise.all([loadQueue(), loadDetail(id)]);
      } catch (error) {
        setActionError(error instanceof Error ? error.message : "Action failed.");
      } finally {
        setBusy(null);
      }
    },
    [loadQueue, loadDetail],
  );

  if (!isStaff) {
    return (
      <div className="p-6 rounded-xl bg-red-50 dark:bg-red-900/20">
        <h2 className="text-lg font-semibold text-red-800 dark:text-red-200 mb-1">
          Access denied
        </h2>
        <p className="text-sm text-red-600 dark:text-red-300">
          You do not have permission to see contact tickets.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
      {/* ---------------- Queue ---------------- */}
      <div className="lg:col-span-2 space-y-4">
        <div className="p-4 rounded-2xl bg-white/50 dark:bg-gray-800/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 flex items-center gap-2">
              <Inbox className="w-4 h-4" /> Queue
            </h2>
            <span className="text-[11px] text-gray-500 dark:text-gray-400">
              {counts.open} open · {counts.claimed} claimed · {counts.closed} closed
            </span>
          </div>

          <div className="flex flex-wrap gap-2 mb-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as Status | "all")}
              className="text-xs p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-900/40 text-gray-700 dark:text-gray-300"
              aria-label="Filter by status"
            >
              <option value="open">Open</option>
              <option value="claimed">Claimed</option>
              <option value="closed">Closed</option>
              <option value="all">All statuses</option>
            </select>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as Priority | "all")}
              className="text-xs p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-900/40 text-gray-700 dark:text-gray-300"
              aria-label="Filter by priority"
            >
              <option value="all">All priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High (DMCA, abuse)</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
              <input
                type="checkbox"
                checked={onlyMine}
                onChange={(e) => setOnlyMine(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-gray-300 dark:border-gray-600"
              />
              Only mine
            </label>
          </div>

          {loading ? (
            <div className="flex justify-center p-6">
              <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
            </div>
          ) : listError ? (
            <p className="text-sm text-red-600 dark:text-red-400">{listError}</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400 p-2">
              No tickets match this filter. Nothing to do.
            </p>
          ) : (
            <ul className="space-y-2 max-h-[32rem] overflow-y-auto pr-1">
              {rows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(row.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors ${
                      selectedId === row.id
                        ? "border-purple-500/50 bg-purple-500/10"
                        : "border-gray-200 dark:border-gray-700/40 bg-white/60 dark:bg-gray-900/30 hover:bg-gray-50 dark:hover:bg-gray-800/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-purple-600 dark:text-purple-400">
                        {row.ticketNumber}
                      </span>
                      <span className="flex items-center gap-1">
                        {row.priority !== "normal" && (
                          <Badge className={PRIORITY_STYLE[row.priority]}>{row.priority}</Badge>
                        )}
                        <Badge className={STATUS_STYLE[row.status]}>{row.status}</Badge>
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                      {row.subject ?? "(subject unavailable)"}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                      <span>{CATEGORY_LABEL[row.category] ?? row.category}</span>
                      <span>·</span>
                      <span>{fmt(row.createdAt)}</span>
                      {row.replyCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <MessageSquare className="w-3 h-3" />
                            {row.replyCount}
                          </span>
                        </>
                      )}
                      {row.hasEmail && (
                        <>
                          <span>·</span>
                          <Mail className="w-3 h-3" aria-label="reporter left an e-mail" />
                        </>
                      )}
                    </div>
                    {row.status === "claimed" && (
                      <div className="mt-1 text-[11px] text-blue-600 dark:text-blue-400 flex items-center gap-1">
                        {row.isMine ? (
                          <>
                            <UserCheck className="w-3 h-3" /> yours
                          </>
                        ) : (
                          <>
                            <Lock className="w-3 h-3" /> handled by {row.handledBy ?? "another mod"}
                          </>
                        )}
                      </div>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* ---------------- Detail ---------------- */}
      <div className="lg:col-span-3 space-y-4">
        {!selectedId || !detail ? (
          <div className="p-8 rounded-2xl bg-white/50 dark:bg-gray-800/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30 text-center text-sm text-gray-500 dark:text-gray-400">
            {detailLoading ? (
              <Loader2 className="w-6 h-6 animate-spin mx-auto" />
            ) : (
              "Pick a ticket from the queue. Claiming a ticket makes it read-only for everybody else — that is the point."
            )}
          </div>
        ) : (
          <>
            <div className="p-5 rounded-2xl bg-white/60 dark:bg-gray-800/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-mono text-lg font-bold text-purple-600 dark:text-purple-400 tracking-wider">
                      {detail.ticketNumber}
                    </h2>
                    <Badge className={STATUS_STYLE[detail.status]}>{detail.status}</Badge>
                    <Badge className={PRIORITY_STYLE[detail.priority]}>{detail.priority}</Badge>
                    <Badge className="bg-gray-500/10 text-gray-600 dark:text-gray-400 border-gray-500/30">
                      {CATEGORY_LABEL[detail.category] ?? detail.category}
                    </Badge>
                  </div>
                  <h3 className="mt-2 text-base font-semibold text-gray-900 dark:text-gray-100">
                    {detail.subject ?? "(subject unavailable)"}
                  </h3>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    created {fmt(detail.createdAt)} · updated {fmt(detail.updatedAt)}
                    {detail.userAgent ? ` · ${detail.userAgent.slice(0, 80)}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {detail.status === "open" && (
                    <button
                      type="button"
                      onClick={() => runAction(detail.id, "claim")}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold transition disabled:opacity-50"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {busy === "claim" ? "Claiming..." : "Claim"}
                    </button>
                  )}

                  {detail.canModify && (
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          detail.id,
                          "close",
                          {},
                          "Ticket closed — the reporter can no longer reply.",
                        )
                      }
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {busy === "close" ? "Closing..." : "Close"}
                    </button>
                  )}

                  {detail.canRelease && (
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          detail.id,
                          "release",
                          {},
                          "Ticket returned to the queue (logged).",
                        )
                      }
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 text-xs font-semibold transition disabled:opacity-50"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      {busy === "release" ? "Releasing..." : "Release"}
                    </button>
                  )}

                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Delete ticket ${detail.ticketNumber} permanently? This cannot be undone.`,
                          )
                        ) {
                          void runAction(
                            detail.id,
                            "delete",
                            undefined,
                            "Ticket deleted (logged).",
                          );
                        }
                      }}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600/90 hover:bg-red-600 text-white text-xs font-semibold transition disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </div>

              {detail.status === "claimed" && !detail.canModify && (
                <div className="mt-3 p-2.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-700 dark:text-blue-300 flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  Read-only — handled by {detail.claimedByName ?? "another moderator"}
                  {detail.canRelease ? " (you can release it as admin)" : ""}
                </div>
              )}

              {actionError && (
                <div className="mt-3 p-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  {actionError}
                </div>
              )}
              {actionSuccess && (
                <div className="mt-3 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-300">
                  {actionSuccess}
                </div>
              )}

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/40">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                    Reporter e-mail
                  </div>
                  {detail.email ? (
                    <a
                      href={`mailto:${detail.email}`}
                      className="text-sm text-purple-600 dark:text-purple-400 hover:underline break-all"
                    >
                      {detail.email}
                    </a>
                  ) : (
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                      No address given — check the status page yourself.
                    </span>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/40">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                    Assignment
                  </div>
                  <p className="text-sm text-gray-700 dark:text-gray-300">
                    {detail.claimedByName ?? "unassigned"}
                    {detail.claimedAt ? ` · since ${fmt(detail.claimedAt)}` : ""}
                    {detail.closedAt ? ` · closed ${fmt(detail.closedAt)}` : ""}
                  </p>
                </div>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white/60 dark:bg-gray-800/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30">
              <h3 className="text-xs font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-3">
                Conversation
              </h3>
              {detail.message === null ? (
                <p className="text-sm text-red-600 dark:text-red-400">
                  The message could not be decrypted — the encryption key is
                  missing or was rotated.
                </p>
              ) : (
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/40 text-sm text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words">
                  {detail.message}
                </div>
              )}

              <div className="mt-4 space-y-3">
                {detail.replies.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    No replies yet.
                  </p>
                ) : (
                  detail.replies.map((reply) => (
                    <div
                      key={reply.id}
                      className={`p-3 rounded-xl border text-sm ${
                        reply.author === "staff"
                          ? "bg-purple-500/5 border-purple-500/20"
                          : "bg-gray-50 dark:bg-gray-900/50 border-gray-200 dark:border-gray-700/40"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400">
                        <span>
                          {reply.author === "staff"
                            ? `Staff · ${reply.staffName ?? "moderator"}`
                            : "Reporter"}
                        </span>
                        <span>{fmt(reply.createdAt)}</span>
                      </div>
                      {reply.unavailable ? (
                        <p className="mt-1 text-red-600 dark:text-red-400">
                          This reply could not be decrypted.
                        </p>
                      ) : (
                        <p className="mt-1 text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words">
                          {reply.body}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>

              {detail.canModify ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (replyText.trim().length < REPLY_MIN) {
                      setActionError(`A reply needs at least ${REPLY_MIN} characters.`);
                      return;
                    }
                    void runAction(
                      detail.id,
                      "reply",
                      { message: replyText.trim() },
                      "Reply stored.",
                    );
                  }}
                  className="mt-4 space-y-2"
                >
                  <label
                    htmlFor={`reply-${detail.id}`}
                    className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400"
                  >
                    Answer the reporter
                  </label>
                  <textarea
                    id={`reply-${detail.id}`}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    rows={4}
                    maxLength={REPLY_MAX}
                    placeholder={
                      detail.email
                        ? "This answer is mailed to the reporter."
                        : "No e-mail address — post the answer where the reporter can see it, or ask for an address in a closing note."
                    }
                    className="w-full p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 text-sm text-gray-900 dark:text-gray-100"
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-gray-500 dark:text-gray-400">
                      {replyText.length}/{REPLY_MAX}
                      {detail.email ? " · mailed to reporter" : " · no reporter address"}
                    </span>
                    <button
                      type="submit"
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white text-xs font-semibold transition disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {busy === "reply" ? "Sending..." : "Send reply"}
                    </button>
                  </div>
                </form>
              ) : (
                <p className="mt-4 text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  {detail.status === "closed"
                    ? "Closed tickets cannot be answered."
                    : "Claim this ticket to answer. Until then it is read-only for you."}
                </p>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-white/50 dark:bg-gray-800/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30">
              <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                Audit trail
              </h3>
              <ul className="space-y-1">
                {detail.assignHistory.map((entry, index) => (
                  <li
                    key={`${entry.action}-${entry.createdAt}-${index}`}
                    className="flex flex-wrap items-baseline gap-2 text-[11px] text-gray-600 dark:text-gray-400"
                  >
                    <span className="font-semibold text-gray-800 dark:text-gray-200">
                      {entry.action}
                    </span>
                    <span>{entry.userName}</span>
                    {entry.note && <span className="italic">{entry.note}</span>}
                    <span className="ml-auto">{fmt(entry.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
