"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import {
  Copy,
  Loader2,
  Plus,
  Power,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { normalizeImageHash } from "@/lib/image-hash-blocklist";

interface BlocklistEntry {
  id: string;
  hash: string;
  reason: string;
  source: string;
  active: boolean;
  addedBy: { id: string; username: string } | null;
  createdAt: string;
  updatedAt: string;
}

type ActiveFilter = "all" | "active" | "inactive";

const inputClass =
  "w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-purple-500";

/**
 * Manage the perceptual-hash blocklist. Entries are enforced by the upload
 * path, so this panel only adds, toggles and removes hashes.
 */
export function ImageHashBlocklistPanel() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const isStaff = Boolean(role && ["moderator", "admin"].includes(role));
  const isAdmin = role === "admin";

  const [entries, setEntries] = useState<BlocklistEntry[]>([]);
  const [counts, setCounts] = useState({ total: 0, active: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>("all");

  const [hashInput, setHashInput] = useState("");
  const [postInput, setPostInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; reason: string } | null>(
    null,
  );

  const fetchEntries = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (activeFilter === "active") params.set("active", "true");
      if (activeFilter === "inactive") params.set("active", "false");
      params.set("limit", "100");
      params.set("_cache", String(Date.now()));

      const res = await fetch(`/api/moderation/image-hashes?${params}`);
      if (!res.ok) {
        throw new Error(
          res.status === 403
            ? "You do not have permission to manage the blocklist."
            : `Could not load the blocklist (${res.status}).`,
        );
      }
      const data = await res.json();
      setEntries(Array.isArray(data.hashes) ? data.hashes : []);
      setCounts({
        total: Number(data.counts?.total) || 0,
        active: Number(data.counts?.active) || 0,
      });
      setError(null);
    } catch (err) {
      console.error("Error fetching hash blocklist:", err);
      setError(err instanceof Error ? err.message : "Failed to load blocklist");
    } finally {
      setLoading(false);
    }
  }, [q, activeFilter]);

  useEffect(() => {
    if (!isStaff) return;
    // Debounced so typing in the search field does not hammer the API.
    const id = setTimeout(fetchEntries, 300);
    return () => clearTimeout(id);
  }, [isStaff, fetchEntries]);

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    const hash = normalizeImageHash(hashInput);
    const postId = postInput.trim();

    if (!hash && !postId) {
      toast.error("Enter a 16-character hex hash or a post ID.");
      return;
    }
    if (hashInput.trim() && !hash) {
      toast.error("That is not a valid image hash (16 hex characters).");
      return;
    }
    if (reasonInput.trim().length < 3) {
      toast.error("Please give a reason (at least 3 characters).");
      return;
    }

    try {
      setSaving(true);
      const res = await fetch("/api/moderation/image-hashes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(hash ? { hash } : { postId }),
          reason: reasonInput.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Could not add the blocklist entry.");
      }
      toast.success(
        data.created === false
          ? "Existing entry updated."
          : "Image hash blocked.",
      );
      setHashInput("");
      setPostInput("");
      setReasonInput("");
      await fetchEntries();
    } catch (err) {
      console.error("Error adding blocklist entry:", err);
      toast.error(err instanceof Error ? err.message : "Could not add entry");
    } finally {
      setSaving(false);
    }
  };

  const patchEntry = async (
    entry: BlocklistEntry,
    payload: { active?: boolean; reason?: string },
    successMessage: string,
  ) => {
    try {
      setBusyId(entry.id);
      const res = await fetch("/api/moderation/image-hashes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: entry.id, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Could not update the entry.");
      }
      toast.success(successMessage);
      setEditing(null);
      await fetchEntries();
    } catch (err) {
      console.error("Error updating blocklist entry:", err);
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (entry: BlocklistEntry) => {
    if (!window.confirm(`Delete the blocklist entry for ${entry.hash}?`)) return;
    try {
      setBusyId(entry.id);
      const res = await fetch(
        `/api/moderation/image-hashes?id=${encodeURIComponent(entry.id)}`,
        { method: "DELETE" },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Could not delete the entry.");
      }
      toast.success("Entry deleted.");
      await fetchEntries();
    } catch (err) {
      console.error("Error deleting blocklist entry:", err);
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  };

  const copyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      toast.success("Hash copied.");
    } catch {
      toast.error("Copy failed — select the hash manually.");
    }
  };

  if (!isStaff) {
    return (
      <div className="p-6 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-900/30">
        <h2 className="text-xl font-bold text-red-800 dark:text-red-200 mb-2 flex items-center gap-2">
          <ShieldAlert className="w-6 h-6" /> Access Denied
        </h2>
        <p className="text-red-600 dark:text-red-300">
          You do not have permission to manage the image hash blocklist.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Add form */}
      <form
        onSubmit={handleAdd}
        className="p-5 rounded-xl bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30"
      >
        <h2 className="text-sm font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-1 flex items-center gap-2">
          <Plus className="w-4 h-4" /> Block an image hash
        </h2>
        <p className="text-xs text-gray-500 mb-4">
          Blocked hashes are refused at upload time. Add the 16-character dHash
          directly, or paste a post ID to use that post&apos;s stored hash.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="text-xs text-gray-500 mb-1 block">
              Image hash (16 hex)
            </label>
            <input
              type="text"
              value={hashInput}
              onChange={(event) => setHashInput(event.target.value)}
              placeholder="e.g. 8f14e45fceea167a"
              spellCheck={false}
              autoComplete="off"
              className={`${inputClass} font-mono`}
              maxLength={32}
            />
            {hashInput.trim() !== "" && !normalizeImageHash(hashInput) && (
                <p className="text-[11px] text-yellow-600 dark:text-yellow-400 mt-1">
                  Needs exactly 16 hex characters.
                </p>
              )}
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">
              …or post ID
            </label>
            <input
              type="text"
              value={postInput}
              onChange={(event) => setPostInput(event.target.value)}
              placeholder="e.g. 12345"
              autoComplete="off"
              className={inputClass}
              maxLength={64}
              disabled={hashInput.trim() !== ""}
            />
            <p className="text-[11px] text-gray-500 mt-1">
              Ignored when a hash is filled in.
            </p>
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Reason *</label>
            <input
              type="text"
              value={reasonInput}
              onChange={(event) => setReasonInput(event.target.value)}
              placeholder="e.g. tracking pixel spam"
              className={inputClass}
              maxLength={300}
            />
          </div>
        </div>

        <div className="pt-3">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white transition-colors"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            Add to blocklist
          </button>
        </div>
      </form>

      {/* List */}
      <div className="p-5 rounded-xl bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-red-600 dark:text-red-400 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4" /> Blocked hashes
            <span className="text-[10px] font-normal normal-case text-gray-500">
              {counts.active} active / {counts.total} total
            </span>
          </h2>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="hash or reason"
                className={`${inputClass} pl-8 w-48`}
              />
            </div>
            <select
              value={activeFilter}
              onChange={(event) =>
                setActiveFilter(event.target.value as ActiveFilter)
              }
              className={`${inputClass} w-32`}
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        {loading && entries.length === 0 ? (
          <div className="flex items-center justify-center p-10 text-gray-500">
            <Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading blocklist…
          </div>
        ) : error ? (
          <div className="p-4 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/30">
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
            <button
              onClick={() => fetchEntries()}
              className="mt-3 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
            >
              Retry
            </button>
          </div>
        ) : entries.length === 0 ? (
          <p className="p-8 text-center text-sm text-gray-500 border border-dashed border-gray-200 dark:border-gray-700 rounded-xl">
            No blocked hashes yet. Known spam images stay uploadable until one is
            added.
          </p>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-2 p-3 rounded-lg border border-gray-200 dark:border-gray-700/40 bg-white/60 dark:bg-gray-900/40"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => copyHash(entry.hash)}
                    title="Copy hash"
                    className="inline-flex items-center gap-1.5 font-mono text-xs text-gray-800 dark:text-gray-200 hover:text-purple-600 dark:hover:text-purple-400"
                  >
                    {entry.hash}
                    <Copy className="w-3 h-3" />
                  </button>

                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                      entry.active
                        ? "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/40"
                        : "bg-gray-500/10 text-gray-500 border-gray-500/30"
                    }`}
                  >
                    {entry.active ? "ACTIVE" : "DISABLED"}
                  </span>

                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-500/10 text-gray-600 dark:text-gray-400 border border-gray-500/20">
                    {entry.source}
                  </span>

                  <span className="text-[11px] text-gray-500">
                    {entry.addedBy?.username
                      ? `by ${entry.addedBy.username}`
                      : "unknown author"}{" "}
                    · {new Date(entry.createdAt).toLocaleDateString()}
                  </span>

                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        patchEntry(
                          entry,
                          { active: !entry.active },
                          entry.active ? "Entry disabled." : "Entry enabled.",
                        )
                      }
                      disabled={busyId === entry.id}
                      title={entry.active ? "Disable" : "Enable"}
                      className="p-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-purple-100 dark:hover:bg-purple-900/30 hover:text-purple-600 dark:hover:text-purple-400 disabled:opacity-50"
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() =>
                        setEditing({ id: entry.id, reason: entry.reason })
                      }
                      title="Edit reason"
                      className="p-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-purple-100 dark:hover:bg-purple-900/30 hover:text-purple-600 dark:hover:text-purple-400"
                    >
                      <Save className="w-3.5 h-3.5" />
                    </button>
                    {isAdmin && (
                      <button
                        onClick={() => handleDelete(entry)}
                        disabled={busyId === entry.id}
                        title="Delete entry (admin)"
                        className="p-1.5 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {editing?.id === entry.id ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={editing.reason}
                      onChange={(event) =>
                        setEditing({ id: entry.id, reason: event.target.value })
                      }
                      maxLength={300}
                      className={inputClass}
                    />
                    <button
                      onClick={() =>
                        patchEntry(
                          entry,
                          { reason: editing.reason },
                          "Reason updated.",
                        )
                      }
                      disabled={busyId === entry.id}
                      className="px-3 py-2 text-xs font-medium rounded-lg bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setEditing(null)}
                      className="p-2 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400"
                      title="Cancel"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    {entry.reason || "(no reason stored)"}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
