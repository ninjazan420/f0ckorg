"use client";

import { useEffect, useRef, useState } from "react";
import { Flag, X, AlertTriangle, Loader2, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

interface ReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetId: string;
  targetType: "post" | "comment";
  targetTitle?: string;
}

const REASONS = [
  "Spam",
  "Harassment or Hate Speech",
  "Inappropriate Content (NSFW in SFW)",
  "Copyright Infringement",
  "Low Quality / Off-topic",
  "Illegal Content",
  "Incorrect Tags / Missing Tags",
  "Other",
];

export function ReportModal({
  isOpen,
  onClose,
  targetId,
  targetType,
  targetTitle,
}: ReportModalProps) {
  const [selectedReason, setSelectedReason] = useState("");
  const [customReason, setCustomReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Element that opened the dialog — focus returns there on close.
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  // Latest onClose without re-running the dialog effect (callers usually pass
  // an inline arrow, whose identity changes on every parent render).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Modal keyboard contract: focus enters the dialog, Tab stays inside it,
  // Escape closes it, and focus goes back to the trigger afterwards.
  useEffect(() => {
    if (!isOpen) return;

    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    dialogRef.current?.focus();

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocusedRef.current?.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalReason =
      selectedReason === "Other" ? `Other: ${customReason}` : selectedReason;

    if (!finalReason) {
      toast.error("Please select a reason for reporting");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetId,
          targetType,
          reason: finalReason,
        }),
      });

      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Failed to submit report");

      setIsSuccess(true);
      toast.success("Report submitted successfully");
      setTimeout(() => {
        setIsSuccess(false);
        onClose();
        setSelectedReason("");
        setCustomReason("");
      }, 2000);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to submit report",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-modal-title"
        tabIndex={-1}
        className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-800 overflow-hidden slide-in-from-bottom-4 duration-300 outline-none"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/50">
          <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
            <Flag className="w-5 h-5 fill-current" aria-hidden="true" />
            <h3 id="report-modal-title" className="font-bold text-lg">
              Report {targetType === "post" ? "Post" : "Comment"}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close"
            className="p-1 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
          >
            <X className="w-5 h-5 text-gray-500" aria-hidden="true" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6">
          {isSuccess ? (
            <div
              role="status"
              className="flex flex-col items-center justify-center py-8 text-center space-y-4 animate-in zoom-in-95 duration-300"
            >
              <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center">
                <CheckCircle2
                  className="w-10 h-10 text-green-600 dark:text-green-400"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h4 className="text-xl font-bold text-gray-900 dark:text-white">
                  Thank You
                </h4>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                  Your report has been submitted for review.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex items-start gap-3 p-3 bg-amber-50 dark:bg-amber-900/20 rounded-lg border border-amber-100 dark:border-amber-800/50">
                <AlertTriangle
                  className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                  Reports are for content that violates our community rules.
                  Abuse of the reporting system may lead to account
                  restrictions.
                </p>
              </div>

              {targetTitle && (
                <div className="text-sm text-gray-600 dark:text-gray-400 italic px-1">
                  Reporting: &quot;
                  {targetTitle.length > 50
                    ? targetTitle.substring(0, 47) + "..."
                    : targetTitle}
                  &quot;
                </div>
              )}

              <div className="space-y-2">
                <p
                  id="report-reason-label"
                  className="text-sm font-semibold text-gray-700 dark:text-gray-300 px-1"
                >
                  Select a reason:
                </p>
                <div
                  role="group"
                  aria-labelledby="report-reason-label"
                  className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto pr-1"
                >
                  {REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setSelectedReason(reason)}
                      aria-pressed={selectedReason === reason}
                      className={`flex items-center justify-between p-3 rounded-xl border text-sm font-medium transition-all duration-200 ${
                        selectedReason === reason
                          ? "bg-purple-50 dark:bg-purple-900/30 border-purple-500 text-purple-700 dark:text-purple-300 ring-1 ring-purple-500"
                          : "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-purple-300 dark:hover:border-purple-800"
                      }`}
                    >
                      {reason}
                      {selectedReason === reason && (
                        <div
                          className="w-2 h-2 bg-purple-500 rounded-full"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {selectedReason === "Other" && (
                <div className="space-y-2 animate-in slide-in-from-top-2 duration-200">
                  <textarea
                    placeholder="Describe the issue in detail..."
                    aria-label="Describe the issue in detail"
                    value={customReason}
                    onChange={(e) => setCustomReason(e.target.value)}
                    required
                    className="w-full p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm focus:ring-2 focus:ring-purple-500 outline-none transition-all"
                    rows={3}
                  />
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    !selectedReason ||
                    (selectedReason === "Other" && !customReason.trim())
                  }
                  className="flex-[2] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-gray-300 dark:disabled:bg-gray-800 disabled:cursor-not-allowed text-white font-bold text-sm shadow-lg shadow-red-600/20 transition-all flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 dark:focus-visible:outline-red-400"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <Flag className="w-4 h-4" aria-hidden="true" />
                      Submit Report
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
