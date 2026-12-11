import { useState, useCallback } from "react";
import { FileItem } from "../page";
import { TagAutocomplete } from "./TagAutocomplete";
import {
  TAG_MAX_COUNT,
  tagRejectMessage,
  unionTags,
  validateNewTag,
} from "@/lib/tags";

interface BatchTaggingProps {
  fileItems: FileItem[];
  onApplyTags: (selectedFiles: string[], tags: string[]) => void;
}

export function BatchTagging({ fileItems, onApplyTags }: BatchTaggingProps) {
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [currentTagInput, setCurrentTagInput] = useState<string>("");
  const [appliedTags, setAppliedTags] = useState<string[]>([]);
  const [tagError, setTagError] = useState<string | null>(null);

  /**
   * Validate + stage a batch of raw tags. Valid tags are always kept
   * (single functional update, unioned — no stale-snapshot overwrites);
   * invalid ones produce a visible error — nothing is silently discarded.
   */
  const addTagsToList = useCallback(
    (rawTags: string[]) => {
      const valid: string[] = [];
      const problems: string[] = [];
      const seenInBatch = new Set<string>();
      for (const raw of rawTags) {
        const result = validateNewTag(raw);
        if (!result.ok) {
          problems.push(tagRejectMessage(result.input, result.reason));
          continue;
        }
        if (seenInBatch.has(result.tag)) {
          problems.push(`"${result.tag}": tag already exists.`);
          continue;
        }
        seenInBatch.add(result.tag);
        valid.push(result.tag);
      }

      // Best-effort capacity/duplicate check against the staged list.
      // The union below dedupes, so concurrent commits can neither lose
      // tags nor create duplicates; any residual overflow is reported
      // visibly at apply/upload time, never dropped silently.
      const alreadyStaged = new Set(appliedTags);
      for (const tag of valid.filter((t) => alreadyStaged.has(t))) {
        problems.push(`"${tag}": tag already exists.`);
      }
      const fresh = valid.filter((t) => !alreadyStaged.has(t));
      const room = Math.max(0, TAG_MAX_COUNT - appliedTags.length);
      let fitting = fresh;
      if (fresh.length > room) {
        fitting = fresh.slice(0, room);
        problems.push(
          `Maximum of ${TAG_MAX_COUNT} tags allowed — added ${fitting.length} of ${fresh.length}.`,
        );
      }

      if (fitting.length > 0) {
        setAppliedTags((prevTags) =>
          unionTags(prevTags, fitting).slice(0, TAG_MAX_COUNT),
        );
      }
      setTagError(problems.length > 0 ? problems.join(" ") : null);
    },
    [appliedTags],
  );

  const addTagToList = useCallback(
    (tag: string) => {
      addTagsToList([tag]);
    },
    [addTagsToList],
  );

  const handleRemoveTag = (tagToRemove: string) => {
    setAppliedTags((prevTags) => prevTags.filter((tag) => tag !== tagToRemove));
  };

  const handleApplyTagsToSelectedFiles = () => {
    if (selectedFiles.length === 0 || appliedTags.length === 0) return;
    onApplyTags(selectedFiles, appliedTags);
    setAppliedTags([]);
    setTagError(null);
  };

  const toggleFileSelection = (fileId: string) => {
    setSelectedFiles((prev) =>
      prev.includes(fileId)
        ? prev.filter((id) => id !== fileId)
        : [...prev, fileId],
    );
  };

  const selectAllFiles = () => {
    if (selectedFiles.length === fileItems.length) {
      setSelectedFiles([]);
    } else {
      setSelectedFiles(fileItems.map((f) => f.id));
    }
  };

  return (
    <div className="batch-tagging-container p-4 rounded-lg bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">
          Batch Tagging
        </h3>
        <button
          type="button"
          onClick={selectAllFiles}
          className="text-xs text-purple-600 dark:text-purple-400 hover:underline"
        >
          {selectedFiles.length === fileItems.length
            ? "Deselect All"
            : "Select All"}
        </button>
      </div>

      <div className="mb-4">
        <div className="max-h-32 overflow-y-auto border rounded-lg p-2 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/50">
          {fileItems.map((item) => (
            <div key={item.id} className="flex items-center py-1">
              <input
                type="checkbox"
                id={`batch-${item.id}`}
                checked={selectedFiles.includes(item.id)}
                onChange={() => toggleFileSelection(item.id)}
                className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-purple-600 focus:ring-purple-500 mr-2"
              />
              <label
                htmlFor={`batch-${item.id}`}
                className="text-sm text-gray-600 dark:text-gray-400 truncate"
              >
                {item.name}
              </label>
            </div>
          ))}
        </div>
      </div>

      <div className="mb-4">
        <TagAutocomplete
          value={currentTagInput}
          onChange={(v) => {
            setCurrentTagInput(v);
            setTagError(null);
          }}
          onSelect={(tag) => {
            setCurrentTagInput("");
            addTagToList(tag);
          }}
          onCreate={(tag) => {
            setCurrentTagInput("");
            addTagToList(tag);
          }}
          onCommitBatch={(tags) => {
            setCurrentTagInput("");
            addTagsToList(tags);
          }}
          existingTags={appliedTags}
          placeholder="Add tags (Enter, comma, or space)"
          disabled={false}
        />
        {tagError && <p className="text-xs text-red-500 mt-1">{tagError}</p>}
        {appliedTags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {appliedTags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center px-2 py-0.5 bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400 text-xs font-medium rounded"
              >
                {tag}
                <button
                  type="button"
                  className="ml-1 text-purple-500 hover:text-purple-700 dark:hover:text-purple-300"
                  onClick={() => handleRemoveTag(tag)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <button
        onClick={handleApplyTagsToSelectedFiles}
        disabled={selectedFiles.length === 0 || appliedTags.length === 0}
        className="w-full px-4 py-2 text-sm font-medium text-white bg-purple-600 rounded-lg hover:bg-purple-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-purple-500 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
      >
        Apply {appliedTags.length} tag{appliedTags.length !== 1 ? "s" : ""} to{" "}
        {selectedFiles.length} file{selectedFiles.length !== 1 ? "s" : ""}
      </button>
    </div>
  );
}
