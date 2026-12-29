"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  parseModerationTargets,
  type ModerationTargetType,
} from "@/lib/moderation-targets";

type ActionTargetType = ModerationTargetType;

interface FailureDetail {
  target: string;
  error: string;
}

export function ModActionsPanel() {
  const [action, setAction] = useState("");
  const [targetId, setTargetId] = useState("");
  const [bulkTargets, setBulkTargets] = useState("");
  const [reason, setReason] = useState("");
  const [activeTab, setActiveTab] = useState<ActionTargetType>("post");
  const [rating, setRating] = useState<"safe" | "sketchy" | "unsafe">("safe");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [resultMessage, setResultMessage] = useState<{
    type: "success" | "error";
    text: string;
    details?: FailureDetail[];
  } | null>(null);

  const router = useRouter();

  const getAvailableActions = (targetType: ActionTargetType) => {
    switch (targetType) {
      case "post":
        return [
          { value: "delete", label: "Delete Post" },
          { value: "setRating", label: "Change Content Rating" },
          { value: "ignore", label: "Clear Post Reports" },
          { value: "disableComments", label: "Disable Comments" },
          { value: "enableComments", label: "Enable Comments" },
          { value: "regenerateThumbnail", label: "Regenerate Thumbnail" },
          { value: "pin", label: "Pin Post" },
          { value: "unpin", label: "Unpin Post" },
        ];
      case "comment":
        return [
          { value: "delete", label: "Delete Comment" },
          { value: "ignore", label: "Clear Comment Reports" },
          { value: "approve", label: "Approve Comment" },
          { value: "reject", label: "Reject Comment" },
        ];
      case "user":
        return [
          { value: "ban", label: "Ban User" },
          { value: "unban", label: "Unban User" },
          { value: "warn", label: "Warn User" },
          { value: "role_change", label: "Change Role" },
        ];
      case "tag":
        return [{ value: "delete", label: "Delete Tag" }];
    }
  };

  const rawTargets = (bulkTargets.trim() || targetId.trim()).trim();
  const parsedTargets = parseModerationTargets(rawTargets, activeTab);
  const usesBulkPostEndpoint =
    activeTab === "post" && (action === "delete" || action === "setRating");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!action || !reason.trim() || isSubmitting) {
      return;
    }

    if (parsedTargets.ids.length === 0) {
      setResultMessage({
        type: "error",
        text:
          parsedTargets.invalid.length > 0
            ? "No valid targets found. Check the IDs or URLs."
            : "Please provide at least one target ID or URL",
        details: parsedTargets.invalid.slice(0, 10).map((target) => ({
          target,
          error: "Could not parse target",
        })),
      });
      return;
    }

    const formData = new FormData(e.target as HTMLFormElement);
    const newRole = formData.get("newRole");

    setIsSubmitting(true);
    setProgress(null);
    setResultMessage(null);

    let successCount = 0;
    const failures: FailureDetail[] = parsedTargets.invalid.map((target) => ({
      target,
      error: "Could not parse target",
    }));
    const targetIds = parsedTargets.ids;

    try {
      if (usesBulkPostEndpoint) {
        setProgress({ done: 0, total: targetIds.length });
        const response = await fetch("/api/moderation/posts/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            postIds: targetIds,
            ...(action === "setRating" ? { rating } : {}),
            reason: reason.trim(),
          }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(data?.error || `Bulk request failed (${response.status})`);
        }
        for (const result of Array.isArray(data?.results) ? data.results : []) {
          if (result?.ok) {
            successCount += 1;
          } else {
            failures.push({
              target: String(result?.target ?? "unknown"),
              error: String(result?.error ?? "Action failed"),
            });
          }
        }
        setProgress({ done: targetIds.length, total: targetIds.length });
      } else {
        for (let index = 0; index < targetIds.length; index += 1) {
          const singleTargetId = targetIds[index];
          setProgress({ done: index, total: targetIds.length });
          try {
            const response = await fetch("/api/moderation/actions", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action,
                targetType: activeTab,
                targetId: singleTargetId,
                reason: reason.trim(),
                newRole,
              }),
            });
            const data = await response.json().catch(() => null);
            if (response.ok) {
              successCount += 1;
            } else {
              failures.push({
                target: singleTargetId,
                error: String(data?.error || `Request failed (${response.status})`),
              });
            }
          } catch (requestError) {
            failures.push({
              target: singleTargetId,
              error:
                requestError instanceof Error
                  ? requestError.message
                  : "Network error",
            });
          }
        }
      }

      if (failures.length > 0) {
        setResultMessage({
          type: "error",
          text: `Completed with partial failures. Success: ${successCount}, Failed: ${failures.length}`,
          details: failures,
        });
      } else {
        setResultMessage({
          type: "success",
          text: `Action completed successfully for ${successCount} target${successCount === 1 ? "" : "s"}`,
        });
        setAction("");
        setTargetId("");
        setBulkTargets("");
        setReason("");
      }

      if (successCount > 0) {
        router.refresh();
      }
    } catch (error) {
      setResultMessage({
        type: "error",
        text: error instanceof Error ? error.message : "An error occurred",
      });
    } finally {
      setProgress(null);
      setIsSubmitting(false);
    }
  };

  const handleTabChange = (tab: ActionTargetType) => {
    setActiveTab(tab);
    setAction("");
    setTargetId("");
    setBulkTargets("");
    setResultMessage(null);
  };

  return (
    <div className="bg-white/50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700/30 p-6">
      <h2 className="text-xl font-[family-name:var(--font-space-grotesk)] mb-4 text-center py-2 rounded-lg bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30">
        Moderation Actions
      </h2>

      {/* Tab Navigation */}
      <div className="flex mb-5 border-b border-gray-300 dark:border-gray-700">
        <button
          onClick={() => handleTabChange("post")}
          className={`py-2 px-4 font-medium ${
            activeTab === "post"
              ? "text-blue-600 dark:text-blue-400 border-b-2 border-blue-600 dark:border-blue-400"
              : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
          }`}
        >
          Posts
        </button>
        <button
          onClick={() => handleTabChange("comment")}
          className={`py-2 px-4 font-medium ${
            activeTab === "comment"
              ? "text-green-600 dark:text-green-400 border-b-2 border-green-600 dark:border-green-400"
              : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
          }`}
        >
          Comments
        </button>
        <button
          onClick={() => handleTabChange("user")}
          className={`py-2 px-4 font-medium ${
            activeTab === "user"
              ? "text-purple-600 dark:text-purple-400 border-b-2 border-purple-600 dark:border-purple-400"
              : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
          }`}
        >
          Users
        </button>
        <button
          onClick={() => handleTabChange("tag")}
          className={`py-2 px-4 font-medium ${
            activeTab === "tag"
              ? "text-yellow-600 dark:text-yellow-400 border-b-2 border-yellow-600 dark:border-yellow-400"
              : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
          }`}
        >
          Tags
        </button>
      </div>

      {resultMessage && (
        <div
          className={`mb-4 p-3 rounded-lg text-sm ${
            resultMessage.type === "success"
              ? "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-200 border border-green-200 dark:border-green-900/50"
              : "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-900/50"
          }`}
        >
          <p>{resultMessage.text}</p>
          {resultMessage.details && resultMessage.details.length > 0 && (
            <ul className="mt-2 max-h-40 overflow-y-auto space-y-1 text-xs">
              {resultMessage.details.slice(0, 30).map((failure, index) => (
                <li key={`${failure.target}-${index}`} className="break-all">
                  <span className="font-mono font-semibold">
                    {failure.target}
                  </span>
                  : {failure.error}
                </li>
              ))}
              {resultMessage.details.length > 30 && (
                <li>…and {resultMessage.details.length - 30} more</li>
              )}
            </ul>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setReason("Handled via moderation queue review")}
            className="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-800 text-sm text-gray-700 dark:text-gray-300 hover:opacity-80"
          >
            Use default review reason
          </button>
          <button
            type="button"
            onClick={() => setReason("Automated anti-abuse moderation action")}
            className="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-800 text-sm text-gray-700 dark:text-gray-300 hover:opacity-80"
          >
            Use anti-abuse reason
          </button>
        </div>

        {activeTab === "user" && action === "role_change" && (
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              New Role
            </label>
            <select
              name="newRole"
              className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200"
            >
              <option value="user">User</option>
              <option value="premium">Premium</option>
              <option value="moderator">Moderator</option>
              <option value="admin">Admin</option>
              <option value="banned">Banned</option>
            </select>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            Action
          </label>
          <select
            value={action}
            onChange={(e) => setAction(e.target.value)}
            className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200"
            required
          >
            <option value="">Select an action for {activeTab}</option>
            {getAvailableActions(activeTab).map((actionOption) => (
              <option key={actionOption.value} value={actionOption.value}>
                {actionOption.label}
              </option>
            ))}
          </select>
        </div>

        {activeTab === "post" && action === "setRating" && (
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              New Content Rating
            </label>
            <select
              value={rating}
              onChange={(e) =>
                setRating(e.target.value as "safe" | "sketchy" | "unsafe")
              }
              className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200"
            >
              <option value="safe">Safe</option>
              <option value="sketchy">Sketchy</option>
              <option value="unsafe">Unsafe</option>
            </select>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            Target ID or URL (single)
          </label>
          <input
            type="text"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            placeholder={`Enter ${activeTab} ID or URL`}
            className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200"
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {activeTab === "post"
              ? "Post numeric ID, ObjectId or URL like https://f0ck.org/post/1903"
              : activeTab === "user"
                ? "Username, user ID or URL like https://f0ck.org/user/ninja"
                : activeTab === "tag"
                  ? "Tag name, tag ID or URL like https://f0ck.org/tag/meme"
                  : "Comment ObjectId or URL like https://f0ck.org/comment/<id>"}
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            Bulk Targets (optional)
          </label>
          <textarea
            value={bulkTargets}
            onChange={(e) => setBulkTargets(e.target.value)}
            placeholder={`One ${activeTab} per line, or comma-separated IDs / URLs`}
            className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 font-mono text-sm"
            rows={4}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            If set, bulk targets are used instead of the single target input.
            URLs and IDs can be mixed; duplicates are removed automatically.
            {activeTab === "post" &&
              " Delete Post and Change Content Rating run as one fast bulk request."}
          </p>
          {rawTargets && (
            <p
              className={`text-xs mt-1 ${
                parsedTargets.ids.length > 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-amber-600 dark:text-amber-400"
              }`}
            >
              {parsedTargets.ids.length} valid target
              {parsedTargets.ids.length === 1 ? "" : "s"} detected
              {parsedTargets.invalid.length > 0
                ? ` · ${parsedTargets.invalid.length} unparseable: ${parsedTargets.invalid
                    .slice(0, 3)
                    .join(", ")}${parsedTargets.invalid.length > 3 ? "…" : ""}`
                : ""}
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            Reason
          </label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Provide a reason for this action"
            className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200"
            rows={3}
            required
          />
        </div>

        <button
          type="submit"
          disabled={
            isSubmitting ||
            !action ||
            !reason.trim() ||
            (!targetId.trim() && !bulkTargets.trim())
          }
          className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
        >
          {isSubmitting
            ? progress
              ? `Processing ${progress.done}/${progress.total}...`
              : "Processing..."
            : parsedTargets.ids.length > 1
              ? `Execute Action on ${parsedTargets.ids.length} Targets`
              : "Execute Action"}
        </button>
      </form>
    </div>
  );
}
