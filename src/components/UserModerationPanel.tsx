"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ban,
  ChevronDown,
  History,
  KeyRound,
  Loader2,
  LogOut,
  MailX,
  Pencil,
  ShieldOff,
  Unlock,
} from "lucide-react";

interface UserModerationPanelProps {
  targetUsername: string;
  targetRole: string;
  onUserUpdate?: () => void;
}

/** Actions the /api/moderation/actions endpoint accepts for a user target. */
type ModerationActionId =
  | "ban"
  | "unban"
  | "warn"
  | "nickname_change"
  | "email_delete"
  | "password_reset"
  | "force_logout"
  | "role_change";

/** Duration presets plus the two special cases handled client-side. */
type BanDuration = "1d" | "7d" | "30d" | "permanent" | "custom";

type StatusMessage = { type: "success" | "error"; text: string };

interface PendingConfirm {
  action: ModerationActionId;
  title: string;
  description: string;
  confirmLabel: string;
  extra: Record<string, unknown>;
}

interface HistoryEntry {
  id?: string;
  action?: string;
  reason?: string | null;
  createdAt?: string | null;
  moderator?: { username?: string | null } | null;
  metadata?: {
    duration?: string | null;
    bannedUntil?: string | null;
    newUsername?: string | null;
  } | null;
}

const DURATION_PRESETS: { id: BanDuration; label: string; hint: string }[] = [
  { id: "1d", label: "1 day", hint: "24 hours" },
  { id: "7d", label: "7 days", hint: "One week" },
  { id: "30d", label: "30 days", hint: "One month" },
  { id: "permanent", label: "Permanent", hint: "No expiry" },
  { id: "custom", label: "Custom", hint: "Pick an end date" },
];

const DURATION_MS: Record<"1d" | "7d" | "30d", number> = {
  "1d": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const ACTION_LABELS: Record<string, string> = {
  ban: "Ban applied",
  unban: "Unban applied",
  warn: "Warning sent",
  nickname_change: "Nickname changed",
  email_delete: "E-mail deleted",
  password_reset: "Password reset sent",
  force_logout: "Sessions invalidated",
  role_change: "Role updated",
};

const USERNAME_REGEX = /^[a-zA-Z0-9_-]{3,16}$/;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const CARD_CLASS =
  "rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-900";

const QUICK_BUTTON_CLASS = `inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white/70 px-3 py-2 text-xs font-medium text-gray-700 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-gray-200 dark:hover:bg-zinc-800 ${FOCUS_RING}`;

const DESTRUCTIVE_BUTTON_CLASS = `inline-flex items-center gap-2 rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

const SECONDARY_BUTTON_CLASS = `inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-xs font-medium text-gray-700 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:text-gray-200 dark:hover:bg-zinc-800 ${FOCUS_RING}`;

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500/50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";

/* ------------------------------------------------------------------ */
/* Pure helpers (exported so they are unit-testable)                   */
/* ------------------------------------------------------------------ */

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * "5 Dec 2026, 14:00 UTC" — built from UTC getters instead of Intl so the
 * string is byte-identical on the server and in every browser.
 */
export function formatUtcDateTime(
  value: Date | string | number | null | undefined,
): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${pad2(
    date.getUTCHours(),
  )}:${pad2(date.getUTCMinutes())} UTC`;
}

/** Short relative time used by the history list ("3 d ago", "in 2 h"). */
export function formatRelativeTime(
  value: Date | string | number | null | undefined,
  now: number = Date.now(),
): string {
  if (value === null || value === undefined || value === "") return "unknown";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";

  const diffMs = date.getTime() - now;
  const absMinutes = Math.round(Math.abs(diffMs) / 60000);
  if (absMinutes < 1) return "just now";

  let text: string;
  if (absMinutes < 60) text = `${absMinutes} min`;
  else if (absMinutes < 60 * 24) text = `${Math.round(absMinutes / 60)} h`;
  else if (absMinutes < 60 * 24 * 30)
    text = `${Math.round(absMinutes / (60 * 24))} d`;
  else if (absMinutes < 60 * 24 * 365)
    text = `${Math.round(absMinutes / (60 * 24 * 30))} mo`;
  else text = `${Math.round(absMinutes / (60 * 24 * 365))} y`;

  return diffMs > 0 ? `in ${text}` : `${text} ago`;
}

/**
 * Turns the selected duration into the instant the ban ends, or `null` for a
 * permanent ban. `customValue` is the raw `datetime-local` string (local time).
 */
export function resolveBanUntil(
  duration: BanDuration,
  now: Date,
  customValue?: string,
): Date | null {
  if (duration === "permanent") return null;
  if (duration === "custom") {
    if (!customValue) return null;
    const parsed = new Date(customValue);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return new Date(now.getTime() + DURATION_MS[duration]);
}

/** Summary line shown above the ban confirm button. */
export function describeBan(
  duration: BanDuration,
  banUntil: Date | null,
): string {
  if (duration === "permanent") return "Permanent ban — no expiry date.";
  if (!banUntil) return "Pick a date and time for the ban to end.";
  return `Ban until ${formatUtcDateTime(banUntil)}`;
}

/** Value for a `<input type="datetime-local">` in the viewer's local time. */
export function toLocalDateTimeInput(value: Date): string {
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(
    value.getDate(),
  )}T${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
}

export interface ModerationCapabilities {
  blockedReason: string | null;
  canAct: boolean;
  canBan: boolean;
  canUnban: boolean;
  canWarn: boolean;
  canForceLogout: boolean;
  canChangeNickname: boolean;
  canDeleteEmail: boolean;
  canSendPasswordReset: boolean;
  canManagePremium: boolean;
  canManageRoles: boolean;
}

/**
 * Mirrors the server-side hierarchy so the UI never offers an action that
 * would come back as a 403:
 *   moderator -> user, premium
 *   admin     -> user, premium, moderator
 *   nobody    -> admin, own account
 */
export function computeCapabilities(
  viewerRole: string | undefined,
  targetUsername: string,
  targetRole: string,
  viewerUsername?: string,
): ModerationCapabilities {
  const isAdmin = viewerRole === "admin";
  const isStaff = isAdmin || viewerRole === "moderator";
  const isBanned = targetRole === "banned";
  const isSelf =
    !!viewerUsername &&
    viewerUsername.toLowerCase() === targetUsername.toLowerCase();

  let blockedReason: string | null = null;
  if (!isStaff) {
    blockedReason = "Only moderators and admins can use this panel.";
  } else if (isSelf) {
    blockedReason = "You cannot moderate your own account.";
  } else if (
    targetRole === "admin" ||
    targetRole === "owner" ||
    targetRole === "superadmin"
  ) {
    blockedReason = "Admin accounts cannot be moderated.";
  } else if (targetRole === "moderator" && !isAdmin) {
    blockedReason =
      "Moderators cannot act on other moderators — that requires an admin.";
  }

  const canAct = blockedReason === null;

  return {
    blockedReason,
    canAct,
    canBan: canAct && !isBanned,
    canUnban: canAct && isBanned,
    canWarn: canAct && !isBanned,
    canForceLogout: canAct,
    canChangeNickname: canAct && !isBanned,
    canDeleteEmail: canAct && !isBanned,
    canSendPasswordReset: canAct && !isBanned,
    canManagePremium: canAct && isStaff,
    canManageRoles: canAct && isAdmin,
  };
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export function UserModerationPanel({
  targetUsername,
  targetRole,
  onUserUpdate,
}: UserModerationPanelProps) {
  const { data: session } = useSession();
  const viewerRole = session?.user?.role;
  const viewerUsername = session?.user?.username;

  const [isExpanded, setIsExpanded] = useState(false);
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState<BanDuration>("7d");
  const [customUntil, setCustomUntil] = useState("");
  const [banPending, setBanPending] = useState(false);
  /** ISO end instant captured when the ban was reviewed (permanent -> null). */
  const [pendingBanUntil, setPendingBanUntil] = useState<string | null>(null);
  const [pendingBanSummary, setPendingBanSummary] = useState("");
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(
    null,
  );
  const [showNicknameForm, setShowNicknameForm] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [busy, setBusy] = useState<ModerationActionId | null>(null);
  const [statusMessage, setStatusMessage] = useState<StatusMessage | null>(
    null,
  );

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyState, setHistoryState] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);

  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const baseId = useId();
  const reasonId = `${baseId}-reason`;
  const customId = `${baseId}-custom-until`;
  const nicknameId = `${baseId}-nickname`;
  const historyPanelId = `${baseId}-history`;

  // Deep link: /user/<name>#moderation expands the panel directly,
  // so an admin reaches role management in 2 clicks (user -> manage).
  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      window.location.hash === "#moderation"
    ) {
      setIsExpanded(true);
    }
  }, []);

  // Switching to another profile must not leak the previous target's state.
  useEffect(() => {
    setReason("");
    setDuration("7d");
    setCustomUntil("");
    setBanPending(false);
    setPendingBanUntil(null);
    setPendingBanSummary("");
    setPendingConfirm(null);
    setShowNicknameForm(false);
    setNewUsername("");
    setStatusMessage(null);
    setHistoryEntries([]);
    setHistoryState("idle");
  }, [targetUsername]);

  // Lazily load the notification history the first time it is opened.
  useEffect(() => {
    if (!historyOpen || historyState !== "idle") return;
    let cancelled = false;
    setHistoryState("loading");
    (async () => {
      try {
        const response = await fetch(
          `/api/moderation/users/${encodeURIComponent(targetUsername)}/history`,
          { cache: "no-store" },
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (cancelled) return;
        setHistoryEntries(Array.isArray(data?.entries) ? data.entries : []);
        setHistoryState("ready");
      } catch (error) {
        if (cancelled) return;
        console.warn("Failed to load moderation history:", error);
        setHistoryState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [historyOpen, historyState, targetUsername]);

  // Move focus to the destructive confirm so keyboard users do not hunt for it.
  useEffect(() => {
    if (banPending || pendingConfirm) confirmButtonRef.current?.focus();
  }, [banPending, pendingConfirm]);

  const banUntil = useMemo(
    () => resolveBanUntil(duration, new Date(), customUntil),
    [duration, customUntil],
  );

  if (!viewerRole || !["moderator", "admin"].includes(viewerRole)) {
    return null;
  }

  const capabilities = computeCapabilities(
    viewerRole,
    targetUsername,
    targetRole,
    viewerUsername,
  );
  const isSelf =
    !!viewerUsername &&
    viewerUsername.toLowerCase() === targetUsername.toLowerCase();
  const summary = describeBan(duration, banUntil);
  const minCustomValue = toLocalDateTimeInput(new Date(Date.now() + 120000));

  const requireReason = (): boolean => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setStatusMessage({
        type: "error",
        text: "A reason is required for every moderation action.",
      });
      return false;
    }
    if (trimmed.length > 500) {
      setStatusMessage({
        type: "error",
        text: "Reason too long (max 500 characters).",
      });
      return false;
    }
    return true;
  };

  const postAction = async (
    action: ModerationActionId,
    extra: Record<string, unknown> = {},
  ): Promise<boolean> => {
    setBusy(action);
    setStatusMessage(null);
    try {
      const response = await fetch("/api/moderation/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetType: "user",
          targetId: targetUsername,
          action,
          reason: reason.trim(),
          ...extra,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message =
          typeof data?.error === "string"
            ? data.error
            : "The moderation action failed.";
        throw new Error(message);
      }
      const label = ACTION_LABELS[action] ?? action;
      setStatusMessage({ type: "success", text: `${label} for ${targetUsername}.` });
      toast.success(`${label} for ${targetUsername}`);
      setReason("");
      setBanPending(false);
      setPendingBanUntil(null);
      setPendingConfirm(null);
      setShowNicknameForm(false);
      setNewUsername("");
      setHistoryEntries([]);
      setHistoryState("idle");
      onUserUpdate?.();
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Network error occurred.";
      setStatusMessage({ type: "error", text: message });
      toast.error(message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const handleReviewBan = () => {
    if (!requireReason()) return;
    const now = new Date();
    const until = resolveBanUntil(duration, now, customUntil);
    if (duration !== "permanent") {
      if (!until) {
        setStatusMessage({
          type: "error",
          text: "Pick a date and time for the ban to end.",
        });
        return;
      }
      if (until.getTime() <= now.getTime() + 60000) {
        setStatusMessage({
          type: "error",
          text: "The ban must end at least a minute in the future.",
        });
        return;
      }
    }
    setStatusMessage(null);
    setPendingConfirm(null);
    setPendingBanUntil(until ? until.toISOString() : null);
    setPendingBanSummary(describeBan(duration, until));
    setBanPending(true);
  };

  const handleConfirmBan = () => {
    if (duration === "custom" && !pendingBanUntil) return;
    const extra: Record<string, unknown> =
      duration === "permanent"
        ? {} // no duration + no until = indefinite ban
        : duration === "custom"
          ? { duration: "custom", until: pendingBanUntil }
          : { duration };
    void postAction("ban", extra);
  };

  const handleQuickAction = (action: ModerationActionId) => {
    if (action === "nickname_change") {
      setShowNicknameForm((open) => !open);
      return;
    }
    if (!requireReason()) return;

    // Only one confirmation strip at a time.
    setBanPending(false);
    setPendingBanUntil(null);

    if (action === "unban") {
      void postAction("unban");
      return;
    }
    if (action === "warn") {
      void postAction("warn");
      return;
    }
    if (action === "force_logout") {
      setPendingConfirm({
        action,
        title: `Sign ${targetUsername} out everywhere?`,
        description:
          "Every active session token is invalidated. The account stays usable, they just have to sign in again.",
        confirmLabel: "Force logout",
        extra: {},
      });
      return;
    }
    if (action === "email_delete") {
      setPendingConfirm({
        action,
        title: `Delete ${targetUsername}'s e-mail address?`,
        description:
          "The address is removed from the account and e-mail sign-in stops working. This cannot be undone from here.",
        confirmLabel: "Delete e-mail",
        extra: {},
      });
      return;
    }
    if (action === "password_reset") {
      setPendingConfirm({
        action,
        title: `Send ${targetUsername} a password reset?`,
        description:
          "A reset link is generated for the address on file. They keep their current password until the link is used.",
        confirmLabel: "Send reset",
        extra: {},
      });
    }
  };

  const handleNicknameSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!requireReason()) return;
    const candidate = newUsername.trim();
    if (!USERNAME_REGEX.test(candidate)) {
      setStatusMessage({
        type: "error",
        text: "Nicknames must be 3–16 characters: letters, numbers, underscore or hyphen.",
      });
      return;
    }
    if (candidate.toLowerCase() === targetUsername.toLowerCase()) {
      setStatusMessage({
        type: "error",
        text: "Pick a nickname that differs from the current one.",
      });
      return;
    }
    void postAction("nickname_change", { newUsername: candidate });
  };

  const requestRoleChange = (newRole: string, label: string) => {
    if (!requireReason()) return;
    setBanPending(false);
    setPendingBanUntil(null);
    setPendingConfirm({
      action: "role_change",
      title: `Change ${targetUsername}'s role?`,
      description: `Role changes from “${targetRole}” to “${newRole}”. This is written to the mod log.`,
      confirmLabel: label,
      extra: { newRole },
    });
  };

  const quickActions: {
    id: ModerationActionId;
    label: string;
    icon: React.ReactNode;
    enabled: boolean;
    disabledHint?: string;
    destructive?: boolean;
  }[] = [
    {
      id: "unban",
      label: "Unban",
      icon: <Unlock className="h-3.5 w-3.5" aria-hidden="true" />,
      enabled: capabilities.canUnban,
      disabledHint: targetRole === "banned"
        ? capabilities.blockedReason ?? undefined
        : "This account is not banned.",
    },
    {
      id: "warn",
      label: "Warn",
      icon: <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />,
      enabled: capabilities.canWarn,
      disabledHint: targetRole === "banned"
        ? "Unban the account first."
        : capabilities.blockedReason ?? undefined,
    },
    {
      id: "force_logout",
      label: "Force logout",
      icon: <LogOut className="h-3.5 w-3.5" aria-hidden="true" />,
      enabled: capabilities.canForceLogout,
      disabledHint: capabilities.blockedReason ?? undefined,
    },
    {
      id: "nickname_change",
      label: showNicknameForm ? "Cancel rename" : "Change nickname",
      icon: <Pencil className="h-3.5 w-3.5" aria-hidden="true" />,
      enabled: capabilities.canChangeNickname,
      disabledHint: targetRole === "banned"
        ? "Unban the account first."
        : capabilities.blockedReason ?? undefined,
    },
    {
      id: "email_delete",
      label: "Delete e-mail",
      icon: <MailX className="h-3.5 w-3.5" aria-hidden="true" />,
      enabled: capabilities.canDeleteEmail,
      disabledHint: targetRole === "banned"
        ? "Unban the account first."
        : capabilities.blockedReason ?? undefined,
      destructive: true,
    },
    {
      id: "password_reset",
      label: "Send password reset",
      icon: <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />,
      enabled: capabilities.canSendPasswordReset,
      disabledHint: targetRole === "banned"
        ? "Unban the account first."
        : capabilities.blockedReason ?? undefined,
    },
  ];

  const roleButtons: {
    label: string;
    newRole: string;
    className: string;
  }[] = [];
  if (capabilities.canManagePremium && targetRole === "user") {
    roleButtons.push({
      label: "Make Premium",
      newRole: "premium",
      className: "bg-purple-600 hover:bg-purple-700 text-white",
    });
  }
  if (capabilities.canManagePremium && targetRole === "premium") {
    roleButtons.push({
      label: "Remove Premium",
      newRole: "user",
      className: "bg-zinc-600 hover:bg-zinc-700 text-white",
    });
  }
  if (capabilities.canManageRoles && ["user", "premium"].includes(targetRole)) {
    roleButtons.push({
      label: "Make Moderator",
      newRole: "moderator",
      className: "bg-blue-600 hover:bg-blue-700 text-white",
    });
    roleButtons.push({
      label: "Make Admin",
      newRole: "admin",
      className: "bg-amber-500 hover:bg-amber-600 text-white",
    });
  }
  if (capabilities.canManageRoles && targetRole === "moderator") {
    roleButtons.push({
      label: "Remove Privileges",
      newRole: "user",
      className: "bg-amber-500 hover:bg-amber-600 text-white",
    });
  }

  return (
    <div id="moderation" className={`w-full overflow-hidden scroll-mt-24 ${CARD_CLASS}`}>
      <button
        type="button"
        onClick={() => setIsExpanded((open) => !open)}
        aria-expanded={isExpanded}
        aria-controls={`${baseId}-body`}
        className={`flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 ${FOCUS_RING}`}
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-zinc-200">
          <span className="text-base" aria-hidden="true">
            🛡️
          </span>
          Moderation
          <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/40 dark:text-purple-300">
            {targetRole}
          </span>
          {isSelf && (
            <span className="rounded-full border border-zinc-300 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:border-zinc-700 dark:text-zinc-400">
              you
            </span>
          )}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`h-4 w-4 text-gray-400 transition-transform ${isExpanded ? "rotate-180" : ""}`}
        />
      </button>

      {isExpanded && (
        <div
          id={`${baseId}-body`}
          className="space-y-5 border-t border-zinc-200 px-4 pb-4 pt-4 dark:border-zinc-800"
        >
          {capabilities.blockedReason && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-xl border border-amber-300/60 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200"
            >
              <ShieldOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {capabilities.blockedReason} All actions are disabled.
              </span>
            </div>
          )}

          {/* Reason is shared by the ban form and every quick action. */}
          <div>
            <label
              htmlFor={reasonId}
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400"
            >
              Reason <span className="text-red-500">*</span>
            </label>
            <textarea
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Why is this action being taken? It is written to the mod log."
              aria-describedby={`${reasonId}-counter`}
              className={`${INPUT_CLASS} min-h-[64px] resize-y`}
            />
            <p
              id={`${reasonId}-counter`}
              className="mt-1 text-right text-[11px] text-gray-400 dark:text-zinc-500"
            >
              {reason.length}/500
            </p>
          </div>

          {/* ------------------------------------------------------- */}
          {/* Ban section                                             */}
          {/* ------------------------------------------------------- */}
          <section aria-label="Ban user" className="space-y-3">
            <h3 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-red-600 dark:text-red-400">
              <Ban className="h-3.5 w-3.5" aria-hidden="true" /> Ban
            </h3>

            <fieldset disabled={!capabilities.canBan || busy !== null}>
              <legend className="mb-2 text-xs font-medium text-gray-600 dark:text-zinc-300">
                Duration
              </legend>
              <div className="flex flex-wrap gap-2">
                {DURATION_PRESETS.map((preset) => {
                  const selected = duration === preset.id;
                  return (
                    <label
                      key={preset.id}
                      className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-purple-500/70 has-[:focus-visible]:ring-offset-2 ${
                        selected
                          ? "border-purple-500 bg-purple-600 text-white shadow-sm"
                          : "border-zinc-200 bg-white/70 text-gray-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      } ${capabilities.canBan ? "" : "cursor-not-allowed opacity-50"}`}
                      title={preset.hint}
                    >
                      <input
                        type="radio"
                        name={`${baseId}-ban-duration`}
                        value={preset.id}
                        checked={selected}
                        onChange={() => {
                          setDuration(preset.id);
                          setBanPending(false);
                          setPendingBanUntil(null);
                        }}
                        className="sr-only"
                      />
                      {preset.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {duration === "custom" && (
              <div>
                <label
                  htmlFor={customId}
                  className="mb-1 block text-xs font-medium text-gray-600 dark:text-zinc-300"
                >
                  Ban ends (your local time)
                </label>
                <input
                  id={customId}
                  type="datetime-local"
                  value={customUntil}
                  min={minCustomValue}
                  onChange={(event) => {
                    setCustomUntil(event.target.value);
                    setBanPending(false);
                    setPendingBanUntil(null);
                  }}
                  disabled={!capabilities.canBan || busy !== null}
                  className={`${INPUT_CLASS} max-w-xs`}
                />
              </div>
            )}

            <p
              aria-live="polite"
              className="rounded-lg border border-purple-200/70 bg-purple-50/70 px-3 py-2 text-xs font-medium text-purple-700 dark:border-purple-900/50 dark:bg-purple-950/20 dark:text-purple-300"
            >
              {summary}
            </p>

            {banPending ? (
              <div
                role="group"
                aria-label="Confirm ban"
                className="space-y-2 rounded-xl border border-red-300 bg-red-50/80 p-3 dark:border-red-900/60 dark:bg-red-950/30"
              >
                <p className="text-sm font-semibold text-red-800 dark:text-red-200">
                  Ban {targetUsername}?
                </p>
                <p className="text-xs text-red-700/90 dark:text-red-300/90">
                  {pendingBanSummary} They lose access immediately. This is logged
                  in the mod log.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBanPending(false);
                      setPendingBanUntil(null);
                    }}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    Cancel
                  </button>
                  <button
                    ref={confirmButtonRef}
                    type="button"
                    onClick={handleConfirmBan}
                    disabled={busy !== null}
                    className={DESTRUCTIVE_BUTTON_CLASS}
                  >
                    {busy === "ban" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Confirm ban
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleReviewBan}
                disabled={!capabilities.canBan || busy !== null}
                className={DESTRUCTIVE_BUTTON_CLASS}
              >
                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                Ban user
              </button>
            )}
          </section>

          {/* ------------------------------------------------------- */}
          {/* Quick actions                                          */}
          {/* ------------------------------------------------------- */}
          <section aria-label="Quick moderation actions" className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400">
              Quick actions
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {quickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => handleQuickAction(action.id)}
                  disabled={!action.enabled || busy !== null}
                  title={action.disabledHint}
                  className={
                    action.destructive && action.enabled
                      ? DESTRUCTIVE_BUTTON_CLASS
                      : QUICK_BUTTON_CLASS
                  }
                >
                  {busy === action.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    action.icon
                  )}
                  {action.label}
                </button>
              ))}
            </div>

            {targetRole === "banned" && !capabilities.blockedReason && (
              <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                This account is banned — lift the ban before applying the other
                actions.
              </p>
            )}

            {showNicknameForm && capabilities.canChangeNickname && (
              <form
                onSubmit={handleNicknameSubmit}
                className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-white/70 p-3 sm:flex-row sm:items-end dark:border-zinc-700 dark:bg-zinc-900/60"
              >
                <div className="flex-1">
                  <label
                    htmlFor={nicknameId}
                    className="mb-1 block text-xs font-medium text-gray-600 dark:text-zinc-300"
                  >
                    New nickname (3–16 characters)
                  </label>
                  <input
                    id={nicknameId}
                    value={newUsername}
                    onChange={(event) => setNewUsername(event.target.value)}
                    maxLength={16}
                    placeholder={targetUsername}
                    className={INPUT_CLASS}
                    autoComplete="off"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className={DESTRUCTIVE_BUTTON_CLASS}
                >
                  {busy === "nickname_change" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Save nickname
                </button>
              </form>
            )}

            {pendingConfirm && (
              <div
                role="group"
                aria-label="Confirm moderation action"
                className="space-y-2 rounded-xl border border-red-300 bg-red-50/80 p-3 dark:border-red-900/60 dark:bg-red-950/30"
              >
                <p className="text-sm font-semibold text-red-800 dark:text-red-200">
                  {pendingConfirm.title}
                </p>
                <p className="text-xs text-red-700/90 dark:text-red-300/90">
                  {pendingConfirm.description}
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingConfirm(null)}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    Cancel
                  </button>
                  <button
                    ref={confirmButtonRef}
                    type="button"
                    onClick={() =>
                      void postAction(
                        pendingConfirm.action,
                        pendingConfirm.extra,
                      )
                    }
                    disabled={busy !== null}
                    className={DESTRUCTIVE_BUTTON_CLASS}
                  >
                    {busy !== null ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : null}
                    {pendingConfirm.confirmLabel}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* ------------------------------------------------------- */}
          {/* Role management (existing feature)                      */}
          {/* ------------------------------------------------------- */}
          {roleButtons.length > 0 && (
            <section aria-label="Role management" className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400">
                Role management
              </h3>
              <div className="flex flex-wrap gap-2">
                {roleButtons.map((button) => (
                  <button
                    key={button.label}
                    type="button"
                    onClick={() =>
                      requestRoleChange(button.newRole, button.label)
                    }
                    disabled={busy !== null}
                    className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${button.className} ${FOCUS_RING}`}
                  >
                    {busy === "role_change" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : null}
                    {button.label}
                  </button>
                ))}
              </div>
            </section>
          )}

          {statusMessage && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl border p-2.5 text-xs ${
                statusMessage.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                  : "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          {/* ------------------------------------------------------- */}
          {/* Notification history (lazy)                             */}
          {/* ------------------------------------------------------- */}
          <section aria-label="Moderation history">
            <button
              type="button"
              onClick={() => setHistoryOpen((open) => !open)}
              aria-expanded={historyOpen}
              aria-controls={historyPanelId}
              className={`inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 transition-colors hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 ${FOCUS_RING}`}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              Moderation history
              <ChevronDown
                aria-hidden="true"
                className={`h-3.5 w-3.5 transition-transform ${historyOpen ? "rotate-180" : ""}`}
              />
            </button>

            {historyOpen && (
              <div id={historyPanelId} className="mt-2 space-y-2">
                {historyState === "loading" && (
                  <p className="flex items-center gap-2 text-xs text-gray-500 dark:text-zinc-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Loading history…
                  </p>
                )}
                {historyState === "error" && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-red-600 dark:text-red-400">
                    <span>Could not load the moderation history.</span>
                    <button
                      type="button"
                      onClick={() => setHistoryState("idle")}
                      className={`font-semibold underline ${FOCUS_RING}`}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {historyState === "ready" && historyEntries.length === 0 && (
                  <p className="text-xs text-gray-500 dark:text-zinc-400">
                    No moderation actions recorded for this account yet.
                  </p>
                )}
                {historyState === "ready" &&
                  historyEntries.map((entry, index) => {
                    const action = entry.action ?? "unknown";
                    const isDestructive = ["ban", "email_delete"].includes(
                      action,
                    );
                    return (
                      <div
                        key={entry.id ?? `${action}-${entry.createdAt ?? index}`}
                        className="rounded-xl border border-zinc-200 bg-white/60 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/50"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                              isDestructive
                                ? "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                                : "bg-purple-100 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300"
                            }`}
                          >
                            {ACTION_LABELS[action] ?? action.replace(/_/g, " ")}
                          </span>
                          <time
                            dateTime={entry.createdAt ?? undefined}
                            title={formatUtcDateTime(entry.createdAt)}
                            className="text-[11px] text-gray-500 dark:text-zinc-400"
                          >
                            {formatRelativeTime(entry.createdAt)}
                          </time>
                        </div>
                        {entry.reason && (
                          <p className="mt-1 break-words text-xs text-gray-700 dark:text-zinc-300">
                            {entry.reason}
                          </p>
                        )}
                        <p className="mt-1 text-[11px] text-gray-500 dark:text-zinc-400">
                          by{" "}
                          <span className="font-medium text-gray-700 dark:text-zinc-200">
                            {entry.moderator?.username ?? "unknown"}
                          </span>
                          {entry.metadata?.bannedUntil
                            ? ` · until ${formatUtcDateTime(entry.metadata.bannedUntil)}`
                            : entry.metadata?.duration === "permanent"
                              ? " · permanent"
                              : ""}
                          {entry.metadata?.newUsername
                            ? ` · renamed to ${entry.metadata.newUsername}`
                            : ""}
                        </p>
                      </div>
                    );
                  })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
