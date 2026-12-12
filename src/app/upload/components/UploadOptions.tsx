"use client";

import { useState } from "react";
import { Lock, Sparkles } from "lucide-react";
import { TagAutocomplete } from "./TagAutocomplete";
import { useTagStore } from "../store/tagStore";
import { TAG_MAX_COUNT, normalizeTag, unionTags } from "@/lib/tags";

interface UploadOptionsProps {
  options: {
    skipDuplicate: boolean;
    forceUploadSimilar: boolean;
    uploadAnonymously: boolean;
    autoTag: boolean;
  };
  onOptionsChange: (options: {
    skipDuplicate: boolean;
    forceUploadSimilar: boolean;
    uploadAnonymously: boolean;
    autoTag: boolean;
  }) => void;
  /** Auto-tagging is only offered to premium/staff accounts. */
  premium?: boolean;
  /** Auto-tagging cannot run for anonymous uploads. */
  anonymous?: boolean;
  /** Controlled tag list. When omitted, the upload tag store is used. */
  tags?: string[];
  /** Receives the next tag list. When omitted, the upload tag store is updated. */
  onTagsChange?: (tags: string[]) => void;
}

const uploadOptionsConfig = [
  { id: "skipDuplicate", label: "Skip duplicates" },
  { id: "forceUploadSimilar", label: "Force similar" },
  { id: "uploadAnonymously", label: "Anonymous" },
] as const;

type OptionId = (typeof uploadOptionsConfig)[number]["id"];

export function UploadOptions({
  options,
  onOptionsChange,
  premium = false,
  anonymous = false,
  tags,
  onTagsChange,
}: UploadOptionsProps) {
  const storeTags = useTagStore((state) => state.tags);
  const setStoreTags = useTagStore((state) => state.setTags);
  const [tagInput, setTagInput] = useState("");

  // Controlled when the parent passes tags, otherwise backed by the store so
  // existing call sites keep working unchanged.
  const currentTags = tags ?? storeTags;
  const commitTags = (next: string[]) => {
    if (onTagsChange) {
      onTagsChange(next);
    } else {
      setStoreTags(next);
    }
  };

  const addTags = (incoming: string[]) => {
    const cleaned = incoming.map(normalizeTag).filter(Boolean);
    if (cleaned.length === 0) return;
    commitTags(unionTags(currentTags, cleaned).slice(0, TAG_MAX_COUNT));
  };

  const removeTag = (tagToRemove: string) => {
    commitTags(currentTags.filter((tag) => tag !== tagToRemove));
  };

  const handleToggle = (
    id: OptionId | "autoTag",
    checked: boolean,
  ) => {
    onOptionsChange({
      ...options,
      [id]: checked,
    });
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">
        Upload Options
      </h3>

      {/* Premium auto-tagging: prominent, visible to free users as an upsell */}
      <div
        className={`relative overflow-hidden rounded-xl border p-3 transition-colors ${
          premium
            ? "border-purple-500/40 bg-gradient-to-r from-purple-500/10 via-pink-500/10 to-orange-500/10"
            : "border-zinc-300/70 bg-gradient-to-r from-purple-500/5 to-pink-500/5 dark:border-zinc-700"
        }`}
      >
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-300">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                Auto-tag this upload
              </span>
              <span className="rounded-full border border-purple-500/30 bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-purple-700 dark:text-purple-300">
                PREMIUM
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              7-8 tags generated from the image. The 3-tag minimum is skipped.
            </p>
          </div>
          {premium ? (
            <button
              type="button"
              role="switch"
              aria-checked={options.autoTag}
              aria-label="Auto-tag this upload"
              disabled={anonymous}
              onClick={() => handleToggle("autoTag", !options.autoTag)}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                options.autoTag
                  ? "border-purple-400 bg-purple-500"
                  : "border-zinc-300 bg-zinc-300 dark:border-zinc-600 dark:bg-zinc-700"
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  options.autoTag ? "translate-x-6" : "translate-x-0.5"
                }`}
              />
            </button>
          ) : (
            <a
              href="/premium"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-gradient-to-r from-purple-600 to-pink-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Unlock
            </a>
          )}
        </div>
        {premium && anonymous && (
          <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
            Auto-tagging is not available for anonymous uploads.
          </p>
        )}
      </div>


      <div className="flex flex-wrap gap-3">
        {uploadOptionsConfig.map(({ id, label }) => (
          <label
            key={id}
            className="flex items-center gap-2 cursor-pointer px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
          >
            <input
              type="checkbox"
              checked={options[id]}
              onChange={(e) => handleToggle(id, e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 
                text-purple-600 focus:ring-purple-500 dark:focus:ring-purple-600
                dark:bg-gray-700 transition-colors cursor-pointer"
            />
            <span className="select-none text-sm text-gray-600 dark:text-gray-400">
              {label}
            </span>
          </label>
        ))}
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
          Tags for all uploads
        </h4>
        <div className="flex flex-wrap items-center gap-1.5">
          {currentTags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center px-2 py-0.5 bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400 text-xs font-medium rounded"
            >
              {tag}
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                className="ml-1 text-purple-500 hover:text-purple-700 dark:hover:text-purple-300"
                onClick={() => removeTag(tag)}
              >
                ×
              </button>
            </span>
          ))}
          <TagAutocomplete
            value={tagInput}
            onChange={setTagInput}
            onSelect={(tag) => addTags([tag])}
            onCreate={(tag) => addTags([tag])}
            onCommitBatch={addTags}
            existingTags={currentTags}
            placeholder="Add tag..."
            disabled={currentTags.length >= TAG_MAX_COUNT}
            className="min-w-[160px] flex-1"
          />
        </div>
      </div>
    </div>
  );
}
