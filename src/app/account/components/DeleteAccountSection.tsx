"use client";

import { useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";

interface DeleteAccountSectionProps {
  username: string;
}

/**
 * Username display inside the delete dialog: visible but not selectable or
 * copyable, so the confirmation username really has to be typed by hand.
 */
function UncopyableUsername({ username }: { username: string }) {
  return (
    <span
      className="select-none font-mono font-semibold text-gray-900 dark:text-gray-100"
      onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {username}
    </span>
  );
}

export function DeleteAccountSection({ username }: DeleteAccountSectionProps) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exactMatch =
    !!username && confirmation.trim().toLowerCase() === username.trim().toLowerCase();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting]);

  const closeDialog = () => {
    if (submitting) return;
    setOpen(false);
    setStep(1);
    setAcknowledged(false);
    setConfirmation("");
    setError(null);
  };

  const handleDelete = async () => {
    if (submitting || !exactMatch) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/user/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmUsername: confirmation.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Could not delete your account.");
      }
      toast.success("Your account has been deleted.");
      setOpen(false);
      await signOut({ callbackUrl: "/" });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not delete your account.";
      setError(message);
      toast.error(message);
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        id="section-danger-zone"
        className="mb-8 rounded-2xl border border-red-500/30 bg-red-500/5 p-6 scroll-mt-24"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-red-700 dark:text-red-300">
              Delete account
            </h3>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-gray-600 dark:text-gray-400">
              Permanently remove your profile and personal account data. Your
              uploads and comments stay on f0ck.org as{" "}
              <strong className="text-gray-800 dark:text-gray-200">Anonymous</strong>.
              This action cannot be undone and your username cannot be recovered.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setStep(1);
              setAcknowledged(false);
              setConfirmation("");
              setError(null);
            }}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-600/90 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-600"
          >
            <Trash2 className="h-4 w-4" />
            Delete account
          </button>
        </div>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeDialog();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 text-left shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-500/15 text-red-600 dark:text-red-400">
                  <AlertTriangle className="h-5 w-5" />
                </span>
                <div>
                  <h2
                    id="delete-account-title"
                    className="text-lg font-semibold text-gray-900 dark:text-gray-100"
                  >
                    {step === 1
                      ? "Delete your account permanently?"
                      : "Final confirmation"}
                  </h2>
                  <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                    {step === 1 ? (
                      "Read what happens before you continue."
                    ) : (
                      <>
                        This cannot be undone. Type{" "}
                        <UncopyableUsername username={username} /> to confirm.
                      </>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeDialog}
                disabled={submitting}
                aria-label="Close delete account dialog"
                className="rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50 dark:text-gray-400 dark:hover:bg-zinc-800 dark:hover:text-gray-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {step === 1 ? (
              <div className="mt-5 space-y-4">
                <div className="rounded-xl border border-red-500/25 bg-red-500/5 p-4">
                  <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                    This action is irreversible.
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-gray-700 dark:text-gray-300">
                    <li>Your profile, username, bio, avatar, banner and login connections are deleted.</li>
                    <li>Your uploads are kept on the site, but shown as Anonymous and no longer count as your uploads.</li>
                    <li>Your comments are kept, but shown as Anonymous.</li>
                    <li>Likes, favorites, follows, pools ownership, tags, API keys and private messages are removed or anonymized.</li>
                    <li>An active Premium subscription is cancelled and existing access ends immediately.</li>
                    <li>You cannot restore the account or recover the same username later.</li>
                  </ul>
                </div>

                <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(event) => setAcknowledged(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500 dark:border-zinc-600 dark:bg-zinc-800"
                  />
                  <span>
                    I understand that deleting my account is permanent and cannot be undone.
                  </span>
                </label>

                {error && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                    {error}
                  </p>
                )}

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="rounded-xl border border-zinc-300 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-zinc-700 dark:text-gray-200 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!acknowledged}
                    onClick={() => {
                      setError(null);
                      setStep(2);
                    }}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    I understand, continue
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="rounded-xl border border-red-500/25 bg-red-500/5 p-4 text-xs leading-relaxed text-gray-700 dark:text-gray-300">
                  Last warning: deleting{" "}
                  <UncopyableUsername username={username} /> is final.
                  Your profile will be gone immediately and can never be
                  restored. All uploads and comments become anonymous.
                </div>

                <div>
                  <label
                    htmlFor="delete-account-confirmation"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400"
                  >
                    Type your username to confirm
                  </label>
                  <input
                    id="delete-account-confirmation"
                    autoFocus
                    value={confirmation}
                    onChange={(event) => {
                      setConfirmation(event.target.value);
                      if (error) setError(null);
                    }}
                    onPaste={(event) => {
                      event.preventDefault();
                      setError(
                        "Pasting is disabled — type your username manually.",
                      );
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      setError(
                        "Dropping text is disabled — type your username manually.",
                      );
                    }}
                    onDragOver={(event) => event.preventDefault()}
                    onKeyDown={(event) => {
                      if (
                        (event.ctrlKey || event.metaKey) &&
                        event.key.toLowerCase() === "v"
                      ) {
                        event.preventDefault();
                        setError(
                          "Pasting is disabled — type your username manually.",
                        );
                      }
                    }}
                    placeholder="Type your username"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    disabled={submitting}
                    className="w-full rounded-xl border border-gray-200 bg-white/70 p-2.5 text-sm text-gray-900 transition focus:border-red-500/50 focus:outline-none focus:ring-2 focus:ring-red-500/30 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-gray-100"
                  />
                  <p className="mt-1.5 text-[11px] text-gray-500 dark:text-gray-400">
                    Must match exactly:{" "}
                    <UncopyableUsername username={username} />. Copy/paste is
                    disabled — type it by hand.
                  </p>
                </div>

                {error && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                    {error}
                  </p>
                )}

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setError(null);
                      setStep(1);
                    }}
                    className="rounded-xl border border-zinc-300 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50 dark:border-zinc-700 dark:text-gray-200 dark:hover:bg-zinc-800"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={!exactMatch || submitting}
                    onClick={() => void handleDelete()}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                    {submitting ? "Deleting account..." : "Delete account permanently"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
