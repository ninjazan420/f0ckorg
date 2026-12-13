"use client";
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import Image from "next/image";
import { v4 as uuidv4 } from "uuid";
import { PreviewImageUrlData } from "./UrlInput"; // Import the type
import { VideoPlayer } from "@/components/VideoPlayer";
import { TagAutocomplete } from "./TagAutocomplete";
import {
  TAG_MAX_COUNT,
  TAG_MIN_COUNT,
  tagRejectMessage,
  unionTags,
  validateNewTag,
} from "@/lib/tags";

interface FileItem {
  id: string;
  name: string;
  type: "file" | "url";
  size?: number;
  tags: string[];
  index: number;
  thumbnail?: string;
  dimensions?: { width: number; height: number };
  format?: string;
  contentRating: "safe" | "sketchy" | "unsafe";
  error?: string;
  uploadStatus?: "pending" | "uploading" | "success" | "failed";
  uploadProgress?: number;
}

interface Props {
  items: FileItem[];
  onRemoveFile: (...args: any[]) => void;
  onUpdateRating: (
    itemId: string,
    rating: "safe" | "sketchy" | "unsafe",
  ) => void;
  onUpdateItemTags: (itemId: string, tags: string[], error?: string) => void;
  /**
   * Loss-free append: the parent unions `tagsToAdd` into the CURRENT state
   * via a functional update, so rapid successive commits accumulate instead
   * of overwriting each other (stale-snapshot race dropped first tags).
   */
  onAppendItemTags?: (itemId: string, tagsToAdd: string[]) => void;
  /** Error-only setter that never touches the tag list. */
  onSetItemError?: (itemId: string, error: string | undefined) => void;
  onRetry: (itemId: string) => void;
  isUploading?: boolean;
  /** Premium auto-tagging: the 3-tag minimum is generated server-side. */
  autoTag?: boolean;
}

export function FileList({
  items,
  onRemoveFile,
  onUpdateRating,
  onUpdateItemTags,
  onAppendItemTags,
  onSetItemError,
  onRetry,
  isUploading = false,
  autoTag = false,
}: Props) {
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [tagInputs, setTagInputs] = useState<Record<string, string>>({});

  // useEffect that managed local fileItems is removed.
  // The `items` prop is now the source of truth.

  const handleRemove = useCallback(
    (item: FileItem) => {
      // Call the unified remove handler from props
      onRemoveFile(item.id);
    },
    [onRemoveFile],
  );

  const reportItemError = useCallback(
    (itemId: string, error: string | undefined, currentTags: string[]) => {
      if (onSetItemError) {
        onSetItemError(itemId, error);
      } else {
        // Legacy fallback: replace path (UploadPageClient). Tags are passed
        // back unchanged so only the message changes.
        onUpdateItemTags(itemId, currentTags, error);
      }
    },
    [onSetItemError, onUpdateItemTags],
  );

  const appendTags = useCallback(
    (itemId: string, tagsToAdd: string[]) => {
      if (tagsToAdd.length === 0) return;
      if (onAppendItemTags) {
        onAppendItemTags(itemId, tagsToAdd);
      } else {
        // Legacy fallback for parents without functional append.
        const currentItem = items.find((it) => it.id === itemId);
        if (!currentItem) return;
        onUpdateItemTags(itemId, unionTags(currentItem.tags, tagsToAdd));
      }
      // Clear the per-item input after a successful add
      setTagInputs((prev) => ({ ...prev, [itemId]: "" }));
    },
    [items, onAppendItemTags, onUpdateItemTags],
  );

  /**
   * Validate + add a batch of raw tags to an item. Valid tags are always
   * kept; invalid ones produce a visible error listing the reason —
   * nothing is silently discarded.
   */
  const addTagsBatch = useCallback(
    (itemId: string, rawTags: string[]) => {
      const currentItem = items.find((it) => it.id === itemId);
      if (!currentItem) return;

      const valid: string[] = [];
      const problems: string[] = [];
      const seenInBatch = new Set<string>();
      for (const raw of rawTags) {
        const result = validateNewTag(raw);
        if (!result.ok) {
          problems.push(tagRejectMessage(result.input, result.reason));
          continue;
        }
        if (
          currentItem.tags.includes(result.tag) ||
          seenInBatch.has(result.tag)
        ) {
          problems.push(`"${result.tag}": tag already exists.`);
          continue;
        }
        seenInBatch.add(result.tag);
        valid.push(result.tag);
      }

      // Enforce the 30-tag cap without silent loss: fit what fits, report it.
      let fitting = valid;
      if (currentItem.tags.length + valid.length > TAG_MAX_COUNT) {
        const capacity = Math.max(
          0,
          TAG_MAX_COUNT - currentItem.tags.length,
        );
        fitting = valid.slice(0, capacity);
        problems.push(
          `Maximum of ${TAG_MAX_COUNT} tags allowed — added ${fitting.length} of ${valid.length}.`,
        );
      }

      if (fitting.length > 0) {
        appendTags(itemId, fitting);
      }
      if (problems.length > 0) {
        reportItemError(itemId, problems.join(" "), currentItem.tags);
      } else {
        reportItemError(itemId, undefined, currentItem.tags);
      }
    },
    [items, appendTags, reportItemError],
  );

  const addTag = useCallback(
    (itemId: string, tagValue: string) => {
      addTagsBatch(itemId, [tagValue]);
    },
    [addTagsBatch],
  );

  const removeTag = useCallback(
    (itemId: string, tagIndex: number) => {
      const currentItem = items.find((it) => it.id === itemId);
      if (!currentItem) return;

      const newTags = currentItem.tags.filter((_, i) => i !== tagIndex);
      onUpdateItemTags(itemId, newTags);
    },
    [items, onUpdateItemTags],
  );

  const updateContentRating = useCallback(
    (itemId: string, rating: FileItem["contentRating"]) => {
      onUpdateRating(itemId, rating);
    },
    [onUpdateRating],
  );

  const clearAllTags = useCallback(
    (itemId: string) => {
      const currentItem = items.find((it) => it.id === itemId);
      if (!currentItem) return;
      onUpdateItemTags(itemId, []);
    },
    [items, onUpdateItemTags],
  );

  return (
    <div className="space-y-4">
      {items.map((item) => (
        <div
          key={item.id}
          className="p-4 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 relative"
        >
          <div className="flex gap-4">
            {item.type === "file" && item.format?.startsWith("video/") ? (
              <div className="w-24 h-24 flex-shrink-0 relative overflow-hidden rounded-lg bg-black/80">
                {/* The blob URL is the video itself: `preload="metadata"` plus
                    a muted, inline <video> shows its first frame as the
                    preview. The old VideoPlayer wrapper pointed its poster at
                    /images/video-placeholder.jpg, which does not exist, so the
                    tile stayed black. */}
                <video
                  src={item.thumbnail || ""}
                  className="absolute inset-0 h-full w-full object-cover"
                  muted
                  playsInline
                  preload="metadata"
                  aria-label={`Preview of ${item.name}`}
                />
                <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                  VIDEO
                </span>
              </div>
            ) : (
              <div className="w-24 h-24 flex-shrink-0 relative">
                <Image
                  src={item.thumbnail || "/images/placeholder.jpg"}
                  alt={item.name}
                  width={96}
                  height={96}
                  className="absolute inset-0 w-full h-full object-contain"
                />
              </div>
            )}

            <div className="flex-grow">
              <div className="flex items-start justify-between">
                <div className="flex flex-col gap-1 min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900 dark:text-white break-words word-wrap break-all">
                    {item.name}
                  </p>
                  <div className="text-sm text-gray-500 space-y-1">
                    {item.size && (
                      <span className="block">
                        Size: {(item.size / (1024 * 1024)).toFixed(2)} MB
                      </span>
                    )}
                    {item.dimensions && (
                      <span className="block">
                        Dimensions: {item.dimensions.width}×
                        {item.dimensions.height}
                      </span>
                    )}
                    {item.format && (
                      <span className="block">
                        Format: {item.format.split("/")[1].toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => handleRemove(item)}
                  disabled={isUploading}
                  aria-label={`Remove ${item.name}`}
                  className="p-2 text-gray-500 hover:text-red-500 text-xl font-bold disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  ×
                </button>
                {item.uploadStatus === "success" && (
                  <div className="absolute top-2 right-2 bg-green-500 rounded-full p-1">
                    <svg
                      className="w-3 h-3 text-white"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={3}
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  </div>
                )}
                {item.uploadStatus === "failed" && (
                  <div className="absolute top-2 right-2 bg-red-500 rounded-full p-1">
                    <svg
                      className="w-3 h-3 text-white"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={3}
                        d="M6 18L18 6M6 6l12 12"
                      />
                    </svg>
                  </div>
                )}
              </div>

              <div className="mt-3">
                <span className="text-xs text-gray-500 dark:text-gray-400 block mb-1.5">
                  Rating:
                </span>
                <div className="flex gap-1.5">
                  {(
                    [
                      {
                        value: "safe",
                        label: "Safe",
                        color:
                          "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 border-green-200 dark:border-green-800",
                      },
                      {
                        value: "sketchy",
                        label: "Sketchy",
                        color:
                          "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400 border-yellow-200 dark:border-yellow-800",
                      },
                      {
                        value: "unsafe",
                        label: "NSFW",
                        color:
                          "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 border-red-200 dark:border-red-800",
                      },
                    ] as const
                  ).map(({ value, label, color }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => updateContentRating(item.id, value)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-all ${
                        item.contentRating === value
                          ? `${color} ring-1 ring-offset-1 ring-purple-500 dark:ring-offset-gray-800`
                          : "bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <div className="text-sm text-red-500 dark:text-red-400">
                    {item.error}
                  </div>
                  {item.uploadStatus === "uploading" && (
                    <span className="text-xs text-purple-600 dark:text-purple-400">
                      {item.uploadProgress}%
                    </span>
                  )}
                  {item.tags.length > 0 && (
                    <button
                      onClick={() => clearAllTags(item.id)}
                      className="px-3 py-1 text-sm rounded-lg text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                    >
                      Clear All Tags
                    </button>
                  )}
                </div>
                {item.uploadStatus === "uploading" && (
                  <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2 mt-2">
                    <div
                      className="bg-purple-600 h-2 rounded-full transition-all duration-200"
                      style={{ width: `${item.uploadProgress || 0}%` }}
                    />
                  </div>
                )}
                {item.uploadStatus === "failed" && (
                  <div className="flex items-center gap-2 mt-2">
                    <button
                      onClick={() => onRetry(item.id)}
                      className="text-xs text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 font-medium"
                    >
                      Retry
                    </button>
                  </div>
                )}
                <div className="flex gap-2 flex-wrap break-words">
                  {item.tags.map((tag, tagIndex) => (
                    <span
                      key={tagIndex}
                      className="px-2 py-1 bg-gray-200 dark:bg-gray-700 rounded text-gray-700 dark:text-gray-300 text-sm flex items-center gap-1 break-all max-w-full"
                    >
                      <span className="break-all">{tag}</span>
                      <button
                        className="text-gray-500 hover:text-gray-700 flex-shrink-0"
                        onClick={() => removeTag(item.id, tagIndex)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <TagAutocomplete
                    value={tagInputs[item.id] || ""}
                    onChange={(v) =>
                      setTagInputs((prev) => ({ ...prev, [item.id]: v }))
                    }
                    onSelect={(tag) => addTag(item.id, tag)}
                    onCreate={(tag) => addTag(item.id, tag)}
                    onCommitBatch={(tags) => addTagsBatch(item.id, tags)}
                    existingTags={item.tags}
                    placeholder={
                      item.tags.length >= TAG_MAX_COUNT
                        ? `Maximum of ${TAG_MAX_COUNT} tags reached`
                        : "Add tag (Enter, comma, or space)"
                    }
                    disabled={item.tags.length >= TAG_MAX_COUNT}
                    className="min-w-0 flex-1"
                  />
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {autoTag ? (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      Tags will be generated automatically on upload
                    </span>
                  ) : item.tags.length < TAG_MIN_COUNT ? (
                    <span className="text-yellow-500">
                      At least {TAG_MIN_COUNT} meaningful tags required (
                      {item.tags.length}/{TAG_MIN_COUNT})
                    </span>
                  ) : (
                    `${item.tags.length}/${TAG_MAX_COUNT} tags used`
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
