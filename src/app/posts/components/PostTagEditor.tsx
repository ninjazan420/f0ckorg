"use client";
import { useState, useEffect, KeyboardEvent } from "react";
import { useSession } from "next-auth/react";
import { StatusBanner } from "@/components/StatusBanner";
import { toast } from "react-hot-toast";

interface PostTagEditorProps {
  postId: string;
  initialTags: string[];
}

export function PostTagEditor({ postId, initialTags }: PostTagEditorProps) {
  const { data: session } = useSession();
  const [tags, setTags] = useState<string[]>(initialTags || []);
  const [inputValue, setInputValue] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showStatusBanner, setShowStatusBanner] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isAddingTag, setIsAddingTag] = useState(false);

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

  const handleSaveTags = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/posts/${postId}/tags`, {
        method: "PUT",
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
      </div>
    </>
  );
}
