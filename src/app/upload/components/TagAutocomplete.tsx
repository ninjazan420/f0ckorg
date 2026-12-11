"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { splitTagInput } from "@/lib/tags";

interface SuggestedTag {
  name: string;
  postsCount: number;
  type: string;
}

interface TagAutocompleteProps {
  value: string;
  onChange?: (value: string) => void;
  onSelect: (tag: string) => void;
  onCreate?: (tag: string) => void;
  /**
   * Batch commit for multi-token input (paste, space-separated typing).
   * The whole token list is delivered in ONE call so the parent can apply
   * it in a single functional state update — sequential single-tag calls
   * against a stale snapshot overwrote each other and dropped tags.
   */
  onCommitBatch?: (tags: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Tags already on this item — they are filtered out of suggestions. */
  existingTags?: string[];
  /** Optional DOM id for the input. A generated id is used by default. */
  id?: string;
  /** Optional accessible name for the input. Falls back to the placeholder. */
  ariaLabel?: string;
  /** Focus the input on mount. */
  autoFocus?: boolean;
}

/** Debounce before hitting /api/tags/suggest while typing. */
const SUGGEST_DEBOUNCE_MS = 200;
/** Abort a suggestion request that takes longer than this (slow API). */
const SUGGEST_TIMEOUT_MS = 4000;

export function TagAutocomplete({
  value,
  onChange,
  onSelect,
  onCreate,
  onCommitBatch,
  placeholder = "Add tag (Enter, comma, or space)",
  disabled = false,
  className = "",
  existingTags = [],
  id,
  ariaLabel,
  autoFocus = false,
}: TagAutocompleteProps) {
  const reactId = useId();
  const uid = reactId.replace(/[^a-zA-Z0-9_-]/g, "");
  const inputId = id ?? `tag-input-${uid}`;
  const listboxId = `${inputId}-listbox`;
  const optionId = (index: number) => `${inputId}-option-${index}`;

  const [suggestions, setSuggestions] = useState<SuggestedTag[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(e.target as Node)
      ) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Drop the pending debounce and in-flight request on unmount.
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, []);

  // A suggestion highlight must never survive new input: a stale index would
  // replace the freshly typed word with an unrelated suggestion on commit.
  useEffect(() => {
    setSelectedIndex(-1);
  }, [suggestions]);

  // Re-filter already-displayed suggestions when the set of existing tags
  // changes (e.g. a tag was just committed) so confirmed tags never linger
  // in the dropdown. Returning the previous array when nothing changed keeps
  // this from re-rendering in a loop with parents that pass fresh arrays.
  useEffect(() => {
    const existing = new Set(existingTags.map((t) => t.toLowerCase()));
    setSuggestions((prev) => {
      const next = prev.filter((t) => !existing.has(t.name.toLowerCase()));
      return next.length === prev.length ? prev : next;
    });
  }, [existingTags]);

  // Close the dropdown whenever it has nothing left to show.
  useEffect(() => {
    if (suggestions.length === 0) setShowSuggestions(false);
  }, [suggestions]);

  // Disabled inputs never show suggestions.
  useEffect(() => {
    if (disabled) {
      setShowSuggestions(false);
      setSelectedIndex(-1);
    }
  }, [disabled]);

  const fetchSuggestions = useCallback(
    async (query: string) => {
      const q = query.split(/[,\s]+/).pop() ?? "";
      if (q.length < 1) {
        abortRef.current?.abort();
        requestSeqRef.current += 1;
        setSuggestions([]);
        setShowSuggestions(false);
        setLoading(false);
        return;
      }

      // Cancel the previous request and ignore anything it still resolves
      // with (out-of-order responses must not overwrite newer results).
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++requestSeqRef.current;
      const timeoutId = setTimeout(
        () => controller.abort(),
        SUGGEST_TIMEOUT_MS,
      );

      setLoading(true);
      try {
        const res = await fetch(
          `/api/tags/suggest?q=${encodeURIComponent(q)}`,
          { signal: controller.signal },
        );
        if (seq !== requestSeqRef.current) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (seq !== requestSeqRef.current) return;

        const existing = new Set(existingTags.map((t) => t.toLowerCase()));
        const filtered = ((data.tags || []) as SuggestedTag[]).filter(
          (t) => !existing.has(t.name.toLowerCase()),
        );
        setSuggestions(filtered);
        setShowSuggestions(filtered.length > 0);
      } catch (err) {
        // A slow or failing API must never block tag entry: the input keeps
        // working normally and whatever suggestions are already shown stay
        // usable. Only unexpected errors are logged, and never as a crash.
        if (seq === requestSeqRef.current) {
          const aborted = (err as Error)?.name === "AbortError";
          if (!aborted) {
            console.warn("Tag suggestions unavailable:", err);
          }
        }
      } finally {
        clearTimeout(timeoutId);
        if (seq === requestSeqRef.current) setLoading(false);
      }
    },
    [existingTags],
  );

  const clearInput = useCallback(() => {
    onChange?.("");
    if (inputRef.current) inputRef.current.value = "";
    setSelectedIndex(-1);
    setShowSuggestions(false);
  }, [onChange]);

  const emitParts = useCallback(
    (parts: string[]) => {
      if (parts.length === 0) return;
      if (onCommitBatch) {
        onCommitBatch(parts);
      } else {
        for (const part of parts) {
          if (onCreate) {
            onCreate(part);
          } else {
            onSelect(part);
          }
        }
      }
    },
    [onCommitBatch, onCreate, onSelect],
  );

  /**
   * Commit raw input. The EXACT typed word is always used — a suggestion is
   * only substituted on explicit Enter with a keyboard/mouse-highlighted
   * item and single-token input. Space/comma/paste always commit typed text.
   */
  const commitValue = useCallback(
    (raw: string, useSuggestion: boolean) => {
      const parts = splitTagInput(raw);
      if (parts.length === 0) return;
      if (
        useSuggestion &&
        parts.length === 1 &&
        showSuggestions &&
        selectedIndex >= 0 &&
        selectedIndex < suggestions.length
      ) {
        onSelect(suggestions[selectedIndex].name);
      } else {
        emitParts(parts);
      }
      clearInput();
    },
    [
      clearInput,
      emitParts,
      onSelect,
      selectedIndex,
      showSuggestions,
      suggestions,
    ],
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    onChange?.(newValue);
    if (inputRef.current && inputRef.current.value !== newValue) {
      inputRef.current.value = newValue;
    }
    // New keystrokes invalidate any previous highlight.
    setSelectedIndex(-1);
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      fetchSuggestions(newValue);
    }, SUGGEST_DEBOUNCE_MS);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (suggestions.length === 0) return;
      if (!showSuggestions) {
        setShowSuggestions(true);
        setSelectedIndex(0);
        return;
      }
      setSelectedIndex((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (suggestions.length === 0) return;
      if (!showSuggestions) {
        setShowSuggestions(true);
        setSelectedIndex(suggestions.length - 1);
        return;
      }
      setSelectedIndex((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1,
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      commitValue(inputRef.current?.value ?? value, true);
    } else if (e.key === "," || e.key === " ") {
      e.preventDefault();
      commitValue(inputRef.current?.value ?? value, false);
    } else if (e.key === "Escape") {
      setShowSuggestions(false);
      setSelectedIndex(-1);
    } else if (e.key === "Tab") {
      setShowSuggestions(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (/[,\s]/.test(text)) {
      e.preventDefault();
      const current = inputRef.current?.value ?? value ?? "";
      commitValue(`${current} ${text}`, false);
    }
  };

  /**
   * Suggestion click adds the suggestion AND keeps any other fully typed
   * tokens (only the last token — the query being completed — is consumed).
   * Previously the whole input was discarded, losing typed tags.
   */
  const selectTag = (tagName: string) => {
    const current = inputRef.current?.value ?? value ?? "";
    const tokens = splitTagInput(current);
    const rest = tokens.length > 1 ? tokens.slice(0, -1) : [];
    if (rest.length > 0) {
      emitParts(rest);
    }
    onSelect(tagName);
    clearInput();
  };

  const open = showSuggestions && suggestions.length > 0;

  return (
    <div ref={wrapperRef} className={`relative ${className}`}>
      <input
        id={inputId}
        ref={inputRef}
        type="text"
        value={value}
        placeholder={placeholder}
        className="w-full px-2 py-1 text-sm border rounded bg-transparent text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 focus:ring-1 focus:ring-purple-500 focus:border-purple-500 transition-colors"
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
        disabled={disabled}
        autoComplete="off"
        autoFocus={autoFocus}
        role="combobox"
        aria-label={ariaLabel ?? placeholder}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={
          open && selectedIndex >= 0 ? optionId(selectedIndex) : undefined
        }
        aria-busy={loading || undefined}
      />
      {open && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Tag suggestions"
          className="absolute z-50 mt-1 w-full max-h-48 overflow-y-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg"
        >
          {suggestions.map((tag, i) => (
            <li
              key={tag.name}
              id={optionId(i)}
              role="option"
              aria-selected={i === selectedIndex}
              className={`px-3 py-2 text-sm cursor-pointer flex items-center justify-between hover:bg-purple-50 dark:hover:bg-purple-900/20 ${
                i === selectedIndex
                  ? "bg-purple-50 dark:bg-purple-900/20"
                  : ""
              }`}
              // Keep focus in the input so keyboard selection keeps working.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectTag(tag.name)}
            >
              <span className="text-gray-900 dark:text-gray-100">
                {tag.name}
              </span>
              <span className="text-xs text-gray-400 dark:text-gray-400">
                {tag.postsCount} posts
              </span>
            </li>
          ))}
        </ul>
      )}
      {loading && (
        <div
          aria-hidden="true"
          className="absolute right-2 top-1/2 -translate-y-1/2"
        >
          <div className="w-3 h-3 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
        </div>
      )}
    </div>
  );
}
