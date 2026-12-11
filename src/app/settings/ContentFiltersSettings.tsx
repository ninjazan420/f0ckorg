"use client";

import { useId, useState } from "react";
import { TagAutocomplete } from "@/app/upload/components/TagAutocomplete";
import { useTagBlacklist } from "@/hooks/useTagBlacklist";
import { MAX_HIDDEN_TAGS, MAX_HIDDEN_TAG_LENGTH } from "@/lib/tag-blacklist";
import { normalizeTag } from "@/lib/tags";

/**
 * "Content filters" settings block: a personal tag blacklist ("mute list").
 *
 * The list is stored on the account and mirrored to localStorage, so it also
 * works without an account on this device. It only affects what is rendered -
 * feeds, counts and API pages stay untouched.
 */
export function ContentFiltersSettings() {
  const { hiddenTags, add, remove } = useTagBlacklist();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const helpId = `content-filters-help-${inputId}`;

  const commit = (raw: string) => {
    const tag = normalizeTag(raw);
    if (!tag) return;
    if (tag.length > MAX_HIDDEN_TAG_LENGTH) {
      setError(`Tags can be at most ${MAX_HIDDEN_TAG_LENGTH} characters.`);
      return;
    }
    if (hiddenTags.includes(tag)) {
      setError(`"${tag}" is already hidden.`);
      setInput("");
      return;
    }
    if (hiddenTags.length >= MAX_HIDDEN_TAGS) {
      setError(`You can hide at most ${MAX_HIDDEN_TAGS} tags.`);
      return;
    }
    add(tag);
    setInput("");
    setError(null);
  };

  const handleRemove = (tag: string) => {
    remove(tag);
    setError(null);
  };

  return (
    <div className="py-3.5 px-3">
      <p
        id={helpId}
        className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed mb-3"
      >
        Posts and comments carrying these tags are hidden wherever content is
        listed. Matching is exact and case-insensitive - hiding{" "}
        <span className="font-medium">art</span> does not hide{" "}
        <span className="font-medium">batman</span>.
      </p>

      {hiddenTags.length > 0 ? (
        <ul className="flex flex-wrap gap-2 mb-3" aria-label="Hidden tags">
          {hiddenTags.map((tag) => (
            <li key={tag}>
              <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-0.5 rounded-full text-xs font-medium bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/30">
                {tag}
                <button
                  type="button"
                  onClick={() => handleRemove(tag)}
                  aria-label={`Remove ${tag} from hidden tags`}
                  className="w-5 h-5 inline-flex items-center justify-center rounded-full text-purple-600/80 dark:text-purple-300/80 hover:bg-purple-500/20 hover:text-purple-800 dark:hover:text-purple-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-500 transition-colors"
                >
                  ×
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-3 italic">
          No hidden tags yet.
        </p>
      )}

      <div className="flex items-start gap-2 max-w-md">
        <div className="flex-1 min-w-0">
          <TagAutocomplete
            id={`hidden-tags-input-${inputId}`}
            value={input}
            onChange={setInput}
            onSelect={commit}
            existingTags={hiddenTags}
            disabled={hiddenTags.length >= MAX_HIDDEN_TAGS}
            placeholder="Add a tag to hide…"
            ariaLabel="Add a tag to hide"
          />
        </div>
        <button
          type="button"
          onClick={() => commit(input)}
          disabled={!input.trim() || hiddenTags.length >= MAX_HIDDEN_TAGS}
          className="px-3 py-1 text-sm font-medium rounded-lg bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          Add
        </button>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 max-w-md">
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Saved to your account - without an account the list is stored on this
          device only.
        </p>
        <span className="text-[11px] tabular-nums text-gray-400 dark:text-gray-500 flex-shrink-0">
          {hiddenTags.length}/{MAX_HIDDEN_TAGS}
        </span>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
