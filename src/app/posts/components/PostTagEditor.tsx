"use client";
import { useState, useEffect, useMemo, KeyboardEvent } from "react";
import { useSession } from "next-auth/react";
import { StatusBanner } from "@/components/StatusBanner";
import { toast } from "react-hot-toast";
import { Sparkles } from "lucide-react";
import { usePremiumSettings } from "@/hooks/usePremiumSettings";
import {
  autoTagErrorDisposition,
  autoTagErrorMessage,
  canOfferAutoTag,
  mergeTagSuggestions,
} from "@/lib/auto-tag-ui";

interface PostTagEditorProps {
  postId: string;
  initialTags: string[];
  /**
   * Username of the post's uploader. The uploader may use auto-tagging on their
   * own post even without premium; everyone else needs premium/staff.
   */
  authorUsername?: string;
}

export function PostTagEditor({
  postId,
  initialTags,
  authorUsername,
}: PostTagEditorProps) {
  const { data: session } = useSession();
  const premiumSettings = usePremiumSettings();
  const [tags, setTags] = useState<string[]>(initialTags || []);
  const [inputValue, setInputValue] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showStatusBanner, setShowStatusBanner] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isAddingTag, setIsAddingTag] = useState(false);

  // --- Premium "Suggest tags" (POST /api/ai/auto-tag, suggestions only) ------
  const [rawSuggestions, setRawSuggestions] = useState<unknown[]>([]);
  const [acceptedSuggestions, setAcceptedSuggestions] = useState<string[]>([]);
  const [isSuggesting, setIsSuggesting] = useState(false);
  /** 401/403: the button disappears (not signed in / not entitled). */
  const [autoTagHidden, setAutoTagHidden] = useState(false);
  /** 502/503: the sidecar is down; keep the button but explain why. */
  const [autoTagUnavailable, setAutoTagUnavailable] = useState(false);
  const [autoTagNotice, setAutoTagNotice] = useState<string | null>(null);

  const isUploader =
    !!authorUsername &&
    !!session?.user?.username &&
    authorUsername.trim().toLowerCase() ===
      session.user.username.trim().toLowerCase();

  const canShowAutoTag =
    !autoTagHidden &&
    canOfferAutoTag({
      authenticated: !!session?.user,
      role: session?.user?.role,
      premium: premiumSettings.isPremium === true,
      isUploader,
    });

  // Chips: suggestions minus everything already on the post or already picked
  // into the input. Purely presentational - nothing is written until the user
  // presses Enter in the tag input.
  const suggestions = useMemo(
    () => mergeTagSuggestions([...tags, ...acceptedSuggestions], rawSuggestions),
    [tags, acceptedSuggestions, rawSuggestions],
  );

  const checkTagExists = async (tag: string): Promise<boolean> => {
    const res = await fetch(`/api/tags?name=${encodeURIComponent(tag)}`);
    if (!res.ok) return false;
    const data = await res.json();
    if (Array.isArray(data.tags)) {
      return data.tags.some((t: any) => t.name.toLowerCase() === tag.toLowerCase());
    }
    return false;
  };

  const addTagToPost = async (tag: string): Promise<void> => {
    const res = await fetch(`/api/posts/${postId}/tags`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
      body: JSON.stringify({ tags: [...tags, tag] }),
    });
    if (res.status === 409) return;
    if (!res.ok) {
      throw new Error("Failed to add tag to post");
    }
  };

  // Only allow authenticated users to edit tags
  if (!session?.user) {
    return (
      <div className="mt-4">
        <div className="flex flex-wrap gap-2 mb-2">
          {tags.map((tag, index) => (
            <span
              key={index}
              className="px-2 py-1 bg-gray-200 dark:bg-gray-700 rounded text-gray-700 dark:text-gray-300 text-sm"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>
    );
  }

  const handleAddTag = async (tag: string) => {
    const trimmed = tag.trim();
    if (!trimmed) return;
    if (tags.some((t) => t.toLowerCase() === trimmed.toLowerCase())) {
      setInputValue("");
      return;
    }

    setIsAddingTag(true);
    try {
      const tagExists = await checkTagExists(trimmed);
      if (!tagExists) {
        await createTag(trimmed);
      }
      const newTags = [...tags, trimmed];
      setTags(newTags);
      setInputValue("");
      // Immediately save to backend
      const res = await fetch(`/api/posts/${postId}/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tags: newTags }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to save tag");
      }
    } catch (error) {
      console.error("Error adding tag:", error);
      toast.error("Error adding tag");
      setTags(tags); // revert
    } finally {
      setIsAddingTag(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      handleAddTag(inputValue);
    }
  };

  const handleRemoveTag = async (index: number) => {
    const newTags = tags.filter((_, i) => i !== index);
    setTags(newTags);
    try {
      const res = await fetch(`/api/posts/${postId}/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tags: newTags }),
      });
      if (!res.ok) {
        setTags(tags); // revert
        toast.error("Failed to remove tag");
      }
    } catch {
      setTags(tags); // revert
      toast.error("Failed to remove tag");
    }
  };

  /**
   * Premium auto-tagging. Suggestions only: the endpoint never writes a tag,
   * and neither do we - a chip only pre-fills the tag input.
   *
   * Error policy (see `autoTagErrorDisposition`):
   *   401/403 → hide the button (not signed in / not entitled),
   *   429     → toast, keep the button,
   *   502/503 → keep the button but disable it with an explanation,
   *   rest    → toast, keep the button.
   */
  const handleSuggestTags = async () => {
    const numericPostId = Number(postId);
    if (!Number.isInteger(numericPostId) || numericPostId <= 0) {
      toast.error("Tag suggestions need a valid post id");
      return;
    }

    setIsSuggesting(true);
    setAutoTagNotice(null);

    try {
      const res = await fetch("/api/ai/auto-tag", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ postId: numericPostId }),
      });

      if (!res.ok) {
        const action = autoTagErrorDisposition(res.status);
        const message = autoTagErrorMessage(res.status);
        if (action === "hide") {
          setAutoTagHidden(true);
        } else if (action === "disable") {
          setAutoTagUnavailable(true);
          setAutoTagNotice(message);
        }
        toast.error(message);
        return;
      }

      const data = await res.json().catch(() => null);
      const tagsFromApi = Array.isArray((data as { tags?: unknown })?.tags)
        ? ((data as { tags: unknown[] }).tags as unknown[])
        : [];

      setRawSuggestions(tagsFromApi);
      if (tagsFromApi.length === 0) {
        toast("No tag suggestions for this post");
      }
    } catch (suggestError) {
      console.error("Error loading tag suggestions:", suggestError);
      toast.error("Could not load tag suggestions");
    } finally {
      setIsSuggesting(false);
    }
  };

  /** A clicked chip pre-fills the tag input; the user still has to commit it. */
  const handleAcceptSuggestion = (label: string) => {
    setIsEditing(true);
    setInputValue(label);
    setAcceptedSuggestions((prev) =>
      prev.includes(label) ? prev : [...prev, label],
    );
  };

  const handleSaveTags = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/posts/${postId}/tags`, {        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({ tags }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to update tags");
      }

      setStatusMessage("Tags updated successfully");
      setShowStatusBanner(true);
      setIsEditing(false);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Failed to update tags",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancelEdit = () => {
    setTags(initialTags || []);
    setIsEditing(false);
    setError(null);
  };

  // Tag erstellen Funktion
  const createTag = async (tag: string) => {
    const response = await fetch("/api/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ name: tag }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      // If tag already exists, that's fine — just continue
      if (response.status === 400 && data.error?.includes("already exists")) {
        return { success: true };
      }
      throw new Error(data.error || "Failed to create tag");
    }

    return response.json();
  };

  return (
    <>
      <StatusBanner
        show={showStatusBanner}
        message={statusMessage}
        type="default"
      />

      <div className="mt-4 pb-2">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-md font-medium text-zinc-800 dark:text-zinc-200">
            Tags
          </h3>

          {!isEditing ? (
            <button
              onClick={() => setIsEditing(true)}
              className="px-2 py-1 text-xs rounded-lg text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors"
            >
              Edit
            </button>
          ) : (
            <div className="flex gap-2">
              <button
                onClick={handleCancelEdit}
                className="px-2 py-1 text-xs rounded-lg text-gray-600 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-900/20 transition-colors"
                disabled={isLoading}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveTags}
                className="px-2 py-1 text-xs rounded-lg text-green-600 hover:text-green-700 dark:text-green-400 dark:hover:text-green-300 hover:bg-green-50 dark:hover:bg-green-900/20 transition-colors"
                disabled={isLoading}
              >
                {isLoading ? "Saving..." : "Save"}
              </button>
            </div>
          )}
        </div>

        {error && (
          <div role="alert" className="text-red-600 dark:text-red-400 text-sm mb-2">
            {error}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {tags.map((tag, index) => (
            <div
              key={index}
              className="px-2 py-1 bg-gray-200 dark:bg-gray-700 rounded text-gray-700 dark:text-gray-300 text-sm flex items-center gap-1"
            >
              {tag}
              {isEditing && (
                <button
                  className="text-gray-600 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 rounded w-5 h-5 inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-500"
                  onClick={() => handleRemoveTag(index)}
                  aria-label={`Remove tag ${tag}`}
                >
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>
          ))}

          {isEditing && (
            <>
              <label htmlFor="post-tag-input" className="sr-only">
                Add a tag
              </label>
              <input
                id="post-tag-input"
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Add tag..."
                className="px-2 py-1 text-sm border rounded bg-transparent text-gray-700 dark:text-gray-300 placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                disabled={tags.length >= 30}
              />
            </>
          )}
        </div>

        {/* Premium auto-tagging: suggestions only, nothing is written here. */}
        {canShowAutoTag && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSuggestTags}
              disabled={isSuggesting || autoTagUnavailable || tags.length >= 30}
              aria-busy={isSuggesting}
              title={
                autoTagUnavailable
                  ? "Auto-tagging is unavailable right now."
                  : "Get AI tag suggestions for this post (premium). Suggestions are not saved automatically."
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg bg-gradient-to-r from-indigo-600 to-purple-700 text-white shadow-sm hover:shadow-md transition-all disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-300"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              {isSuggesting ? "Suggesting…" : "Suggest tags"}
            </button>
            <span className="text-[11px] text-gray-500 dark:text-gray-400">
              AI suggestions — you still choose what to keep
            </span>
          </div>
        )}

        {autoTagNotice && (
          <p
            role="status"
            className="mt-1 text-[11px] text-amber-600 dark:text-amber-400"
          >
            {autoTagNotice}
          </p>
        )}

        {canShowAutoTag && suggestions.length > 0 && (
          <div
            role="group"
            aria-label="Suggested tags"
            className="mt-2 flex flex-wrap items-center gap-1.5"
          >
            {suggestions.map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => handleAcceptSuggestion(label)}
                title={`Put "${label}" into the tag input`}
                className="px-2 py-0.5 rounded-full border border-dashed border-purple-400/70 text-purple-700 dark:text-purple-300 text-xs hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-500"
              >
                + {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
