"use client";

import { useState } from "react";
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

  const handleToggle = (id: OptionId, checked: boolean) => {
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
