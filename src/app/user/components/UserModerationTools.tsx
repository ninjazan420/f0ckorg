"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import {
  ChevronDown,
  ImageOff,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  UserRoundX,
} from "lucide-react";

import {
  canModerateUser,
  describeRestriction,
  isStaffRole,
  RESTRICTION_DURATIONS,
  type RestrictionDuration,
  type RestrictionKind,
  type RestrictionStatus,
} from "@/lib/user-restrictions";

/**
 * Staff-only, collapsible panel for the time-boxed pipelines on a profile:
 * upload suspension, comment ban, staff rename, banner/avatar removal.
 *
 * The panel is presentation only — every rule (hierarchy, durations, wording)
 * comes from `@/lib/user-restrictions`, the same module the API route uses, so
 * the UI never offers an action the server would refuse.
 */

interface UserModerationToolsProps {
  targetUsername: string;
  targetRole: string;
  /** Called after a successful action, e.g. to refresh the profile. */
  onChanged?: () => void;
}

type RestrictionMap = Record<RestrictionKind, RestrictionStatus>;

type PanelState = "idle" | "loading" | "ready" | "error";

interface StatusMessage {
  type: "success" | "error";
  text: string;
}

const INACTIVE_RESTRICTIONS: RestrictionMap = {
  uploads: { active: false, permanent: false, until: null },
  comments: { active: false, permanent: false, until: null },
};

const DURATION_LABELS: Record<RestrictionDuration, string> = {
  "1d": "1 day",
  "7d": "7 days",
  "30d": "30 days",
  permanent: "Permanent",
};

const ACTION_LABELS: Record<string, string> = {
  suspend_uploads: "Upload suspension applied",
  lift_upload_suspension: "Upload suspension lifted",
  ban_comments: "Comment ban applied",
  lift_comment_ban: "Comment ban lifted",
  change_nickname: "Username changed",
  remove_banner: "Profile banner removed",
  remove_avatar: "Avatar removed",
};

const CARD_CLASS =
  "rounded-2xl border border-zinc-200 bg-white/50 p-4 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50 sm:p-6";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-900";

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500/50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";

const SECONDARY_BUTTON_CLASS = `inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-transparent px-3 py-2 text-xs font-medium text-gray-700 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:text-gray-200 dark:hover:bg-zinc-800 ${FOCUS_RING}`;

const PRIMARY_BUTTON_CLASS = `inline-flex items-center justify-center gap-2 rounded-xl bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

const DANGER_BUTTON_CLASS = `inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,16}$/;

function restrictionBadge(status: RestrictionStatus): {
  label: string;
  className: string;
} {
  if (!status.active) {
    return {
      label: "Not restricted",
      className:
        "border-emerald-500/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300",
    };
  }
  if (status.permanent) {
    return {
      label: "Permanently restricted",
      className:
        "border-red-500/40 bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300",
    };
  }
  return {
    label: "Suspended",
    className:
      "border-amber-500/40 bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300",
  };
}

export function UserModerationTools({
  targetUsername,
  targetRole,
  onChanged,
}: UserModerationToolsProps) {
  const { data: session } = useSession();
  const viewerRole = session?.user?.role;
  const viewerId = session?.user?.id;
  const viewerUsername = session?.user?.username;

  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<PanelState>("idle");
  const [restrictions, setRestrictions] =
    useState<RestrictionMap>(INACTIVE_RESTRICTIONS);
  const [serverBlockedReason, setServerBlockedReason] = useState<string | null>(
    null,
  );
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState<RestrictionDuration>("7d");
  const [newUsername, setNewUsername] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<
    "remove_banner" | "remove_avatar" | null
  >(null);
  const [message, setMessage] = useState<StatusMessage | null>(null);

  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const reasonId = `${baseId}-reason`;
  const durationId = `${baseId}-duration`;
  const nicknameId = `${baseId}-nickname`;

  const isStaff = isStaffRole(viewerRole);

  // Mirror of the server-side hierarchy (same helper the route uses).
  const permission = useMemo(() => {
    const viewer = { id: viewerId, role: viewerRole };
    if (!isStaff) {
      return { allowed: false, reason: "Only moderators and admins can use this panel." };
    }
    if (viewerUsername && viewerUsername.toLowerCase() === targetUsername.toLowerCase()) {
      return { allowed: false, reason: "You cannot moderate your own account." };
    }
    return canModerateUser(viewer, { id: "target", role: targetRole });
  }, [isStaff, viewerId, viewerRole, viewerUsername, targetUsername, targetRole]);

  const blockedReason = serverBlockedReason ?? permission.reason;
  const canAct = permission.allowed && !serverBlockedReason;

  // Switching profiles must not leak the previous target's state.
  useEffect(() => {
    setExpanded(false);
    setState("idle");
    setRestrictions(INACTIVE_RESTRICTIONS);
    setServerBlockedReason(null);
    setReason("");
    setDuration("7d");
    setNewUsername("");
    setBusy(null);
    setPendingConfirm(null);
    setMessage(null);
  }, [targetUsername]);

  // `/user/<name>#restrictions` opens the panel directly.
  useEffect(() => {
    if (typeof window !== "undefined" && window.location.hash === "#restrictions") {
      setExpanded(true);
    }
  }, []);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const response = await fetch(
        `/api/moderation/users/${encodeURIComponent(targetUsername)}/restrictions`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const payload = data?.restrictions;
      if (payload) {
        setRestrictions({
          uploads: payload.uploads ?? INACTIVE_RESTRICTIONS.uploads,
          comments: payload.comments ?? INACTIVE_RESTRICTIONS.comments,
        });
      }
      setServerBlockedReason(data?.capabilities?.blockedReason ?? null);
      setState("ready");
    } catch (error) {
      console.warn("Failed to load moderation restrictions:", error);
      setState("error");
    }
  }, [targetUsername]);

  useEffect(() => {
    if (!isStaff || !expanded) return;
    void load();
  }, [isStaff, expanded, load]);

  const submit = async (
    action: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setMessage({
        type: "error",
        text: "A reason is required for every moderation action.",
      });
      return;
    }

    setBusy(action);
    setMessage(null);
    try {
      const response = await fetch(
        `/api/moderation/users/${encodeURIComponent(targetUsername)}/restrictions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, reason: trimmed, ...extra }),
        },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok || data?.success !== true) {
        setMessage({
          type: "error",
          text:
            typeof data?.error === "string"
              ? data.error
              : `The action failed (HTTP ${response.status}).`,
        });
        return;
      }

      if (data?.restrictions) {
        setRestrictions({
          uploads: data.restrictions.uploads ?? INACTIVE_RESTRICTIONS.uploads,
          comments: data.restrictions.comments ?? INACTIVE_RESTRICTIONS.comments,
        });
      }

      const label = ACTION_LABELS[action] ?? "Action applied";
      const renamed =
        action === "change_nickname" && typeof data?.newUsername === "string"
          ? ` — the profile now lives at /user/${data.newUsername}`
          : "";

      setMessage({ type: "success", text: `${label}${renamed}.` });
      setReason("");
      setPendingConfirm(null);
      if (action === "change_nickname") setNewUsername("");

      // Only the media actions change what the surrounding page renders. A
      // rename must NOT reload — the current URL stops resolving to this user.
      if (action === "remove_banner" || action === "remove_avatar") {
        onChanged?.();
      }
    } catch (error) {
      console.warn("Moderation action failed:", error);
      setMessage({
        type: "error",
        text: "The action could not be sent. Please try again.",
      });
    } finally {
      setBusy(null);
    }
  };

  if (!isStaff) return null;

  const uploads = restrictions.uploads;
  const comments = restrictions.comments;
  const busyAny = busy !== null;

  return (
    <section className={CARD_CLASS} aria-labelledby={`${baseId}-heading`}>
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className={`flex w-full items-center justify-between gap-3 text-left ${FOCUS_RING} rounded-xl`}
      >
        <span className="flex items-center gap-2">
          <ShieldAlert
            className="h-4 w-4 text-purple-600 dark:text-purple-400"
            aria-hidden="true"
          />
          <span
            id={`${baseId}-heading`}
            className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-300"
          >
            Restriction tools
          </span>
        </span>
        <span className="flex items-center gap-2 text-[11px] font-medium tracking-wide text-gray-500 uppercase dark:text-gray-400">
          Staff only
          <ChevronDown
            className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {expanded && (
        <div id={panelId} className="mt-4 space-y-4">
          {!canAct && blockedReason && (
            <p className="rounded-lg border border-yellow-300/40 bg-yellow-50/70 p-3 text-sm text-yellow-800 dark:bg-yellow-900/10 dark:text-yellow-300">
              {blockedReason}
            </p>
          )}

          {state === "loading" && (
            <p className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Loading current restrictions…
            </p>
          )}

          {state === "error" && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-red-700 dark:text-red-300">
              <span>Could not load the current restrictions.</span>
              <button
                type="button"
                onClick={() => void load()}
                className={SECONDARY_BUTTON_CLASS}
              >
                Retry
              </button>
            </div>
          )}

          {state === "ready" && (
            <>
              {/* Current state */}
              <dl className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    { kind: "uploads" as const, label: "Uploads", status: uploads },
                    { kind: "comments" as const, label: "Comments", status: comments },
                  ]
                ).map((row) => {
                  const badge = restrictionBadge(row.status);
                  return (
                    <div
                      key={row.kind}
                      className="rounded-xl border border-zinc-200/80 bg-white/60 p-3 dark:border-zinc-800 dark:bg-zinc-950/30"
                    >
                      <dt className="text-[10px] font-semibold tracking-wider text-gray-500 uppercase dark:text-gray-400">
                        {row.label}
                      </dt>
                      <dd className="mt-1 space-y-1">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <p className="text-xs text-gray-600 dark:text-gray-400">
                          {describeRestriction(row.status)}
                        </p>
                      </dd>
                    </div>
                  );
                })}
              </dl>

              {/* Shared reason + duration */}
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <div>
                  <label
                    htmlFor={reasonId}
                    className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400"
                  >
                    Reason (required, max 500 characters)
                  </label>
                  <input
                    id={reasonId}
                    type="text"
                    value={reason}
                    maxLength={500}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="e.g. repeated spam uploads"
                    disabled={!canAct || busyAny}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label
                    htmlFor={durationId}
                    className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400"
                  >
                    Duration
                  </label>
                  <select
                    id={durationId}
                    value={duration}
                    onChange={(event) =>
                      setDuration(event.target.value as RestrictionDuration)
                    }
                    disabled={!canAct || busyAny}
                    className={INPUT_CLASS}
                  >
                    {RESTRICTION_DURATIONS.map((value) => (
                      <option key={value} value={value}>
                        {DURATION_LABELS[value]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Upload / comment pipelines */}
              <div className="flex flex-wrap gap-2">
                {uploads.active ? (
                  <button
                    type="button"
                    onClick={() => void submit("lift_upload_suspension")}
                    disabled={!canAct || busyAny}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    {busy === "lift_upload_suspension" && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    Lift upload suspension
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void submit("suspend_uploads", { duration })}
                    disabled={!canAct || busyAny}
                    className={PRIMARY_BUTTON_CLASS}
                  >
                    {busy === "suspend_uploads" && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    Suspend uploads
                  </button>
                )}

                {comments.active ? (
                  <button
                    type="button"
                    onClick={() => void submit("lift_comment_ban")}
                    disabled={!canAct || busyAny}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    {busy === "lift_comment_ban" && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    Lift comment ban
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void submit("ban_comments", { duration })}
                    disabled={!canAct || busyAny}
                    className={PRIMARY_BUTTON_CLASS}
                  >
                    {busy === "ban_comments" && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    Ban comments
                  </button>
                )}
              </div>

              {/* Staff rename */}
              <div className="rounded-xl border border-zinc-200/80 bg-white/60 p-3 dark:border-zinc-800 dark:bg-zinc-950/30">
                <label
                  htmlFor={nicknameId}
                  className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400"
                >
                  Change username (3-16 characters: letters, numbers, _ and -)
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id={nicknameId}
                    type="text"
                    value={newUsername}
                    maxLength={16}
                    onChange={(event) => setNewUsername(event.target.value)}
                    placeholder={targetUsername}
                    disabled={!canAct || busyAny}
                    className={INPUT_CLASS}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void submit("change_nickname", {
                        newUsername: newUsername.trim(),
                      })
                    }
                    disabled={
                      !canAct ||
                      busyAny ||
                      !USERNAME_PATTERN.test(newUsername.trim()) ||
                      newUsername.trim() === targetUsername
                    }
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    {busy === "change_nickname" && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    Rename
                  </button>
                </div>
              </div>

              {/* Destructive media removal */}
              <div className="flex flex-wrap gap-2">
                {pendingConfirm === "remove_banner" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void submit("remove_banner")}
                      disabled={!canAct || busyAny}
                      className={DANGER_BUTTON_CLASS}
                    >
                      {busy === "remove_banner" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      )}
                      Confirm banner removal
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingConfirm(null)}
                      className={SECONDARY_BUTTON_CLASS}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPendingConfirm("remove_banner")}
                    disabled={!canAct || busyAny}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove banner
                  </button>
                )}

                {pendingConfirm === "remove_avatar" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void submit("remove_avatar")}
                      disabled={!canAct || busyAny}
                      className={DANGER_BUTTON_CLASS}
                    >
                      {busy === "remove_avatar" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      )}
                      Confirm avatar removal
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingConfirm(null)}
                      className={SECONDARY_BUTTON_CLASS}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPendingConfirm("remove_avatar")}
                    disabled={!canAct || busyAny}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    <UserRoundX className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove avatar
                  </button>
                )}
              </div>
            </>
          )}

          <div aria-live="polite" className="min-h-[1.25rem]">
            {message && (
              <p
                className={
                  message.type === "success"
                    ? "flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300"
                    : "flex items-center gap-2 text-sm text-red-700 dark:text-red-300"
                }
              >
                {message.type === "success" ? (
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                )}
                {message.text}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
