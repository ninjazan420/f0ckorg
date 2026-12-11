"use client";
import Link from "next/link";
import { useState } from "react";
import { useSession } from "next-auth/react";
import { StatusBanner } from "@/components/StatusBanner";
import { TagAutocomplete } from "@/app/upload/components/TagAutocomplete";

interface TagWithType {
  id: string;
  name: string;
  type?: "character" | "copyright" | "artist" | "meta" | null;
  count?: number;
}

interface PostTagsProps {
  tags: TagWithType[];
  postId: string;
}

const getTagTypeColor = (type?: string | null) => {
  switch (type) {
    case "character": return "from-pink-400 to-rose-600";
    case "copyright": return "from-blue-400 to-cyan-600";
    case "artist": return "from-purple-400 to-violet-600";
    case "meta": return "from-amber-400 to-orange-600";
    default: return "from-gray-400 to-gray-600";
  }
};

const getTagTypeBadge = (type?: string) => {
  switch (type) {
    case "character": return "CHAR";
    case "copyright": return "COPY";
    case "artist": return "ART";
    case "meta": return "META";
    default: return "GEN";
  }
};

export function PostTags({ tags, postId }: PostTagsProps) {
  const { data: session } = useSession();
  // Handle both string[] and TagWithType[] for tagList initialization
  const initialTags = Array.isArray(tags)
    ? tags.map((tag) => (typeof tag === "string" ? tag : tag.name || ""))
    : [];
  const [tagList, setTagList] = useState<string[]>(initialTags);
  const [editMode, setEditMode] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showStatusBanner, setShowStatusBanner] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  /** Validate + stage tags; invalid entries surface a visible error. */
  const addTags = (rawTags: string[]) => {
    const newTagList = [...tagList];
    let hasError = false;

    rawTags.forEach((tag) => {
      const normalizedTag = tag.toLowerCase().trim().replace(/[^a-z0-9äöüß_-]/g, "");
      if (!normalizedTag || normalizedTag.length < 3) return;
      if (normalizedTag.length > 20) { setError("Max 20 characters"); hasError = true; return; }
      if (newTagList.includes(normalizedTag)) return;
      if (newTagList.length >= 30) { setError("Max 30 tags"); hasError = true; return; }
      newTagList.push(normalizedTag);
    });

    setTagList(newTagList);
    setInputValue("");
    if (!hasError) setError(null);
  };

  const handleRemoveTag = (index: number) => {
    setTagList(tagList.filter((_, i) => i !== index));
  };

  const handleSaveTags = async () => {
    setIsLoading(true);
    setError(null);

    try {
      console.log("[PostTags] Saving tags:", tagList, "for post:", postId);
      const response = await fetch(`/api/posts/${postId}/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tags: tagList }),
      });

      const data = await response.json();
      console.log("[PostTags] Response:", response.status, data);

      if (!response.ok) {
        throw new Error(data.error || "Failed to update tags");
      }

      setStatusMessage("Tags saved!");
      setShowStatusBanner(true);
      setEditMode(false);
      setTimeout(() => window.location.reload(), 300);
    } catch (error) {
      console.error("[PostTags] Save error:", error);
      setError(error instanceof Error ? error.message : "Failed to save tags");
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancelEdit = () => {
    setTagList(tags.map((tag) => tag.name));
    setEditMode(false);
    setError(null);
  };

  return (
    <>
      <StatusBanner show={showStatusBanner} message={statusMessage} type="default" />

      <div className="p-4 rounded-xl bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-medium text-gray-800 dark:text-gray-400">Tags</h3>
          {session?.user && !editMode && (
            <button onClick={() => setEditMode(true)}
              className="px-2 py-1 text-xs rounded-lg text-blue-600 hover:text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors">
              Edit
            </button>
          )}
          {editMode && (
            <div className="flex gap-2">
              <button onClick={handleCancelEdit} disabled={isLoading}
                className="px-2 py-1 text-xs rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-white/5 transition-colors">
                Cancel
              </button>
              <button onClick={handleSaveTags} disabled={isLoading}
                className="px-3 py-1 text-xs rounded-lg bg-green-500/20 text-green-500 border border-green-500/30 hover:bg-green-500/30 transition-colors font-medium">
                {isLoading ? "Saving..." : "Save"}
              </button>
            </div>
          )}
        </div>

        {error && <div className="text-red-500 text-xs mb-2">{error}</div>}

        <div className="flex flex-wrap gap-1.5">
          {editMode ? (
            <>
              {tagList.map((tag, index) => (
                <span key={index} className="inline-flex items-center gap-1 px-2 py-0.5 bg-gray-200 dark:bg-gray-700 rounded text-gray-700 dark:text-gray-300 text-xs">
                  {tag}
                  <button onClick={() => handleRemoveTag(index)} className="text-gray-500 hover:text-red-500">×</button>
                </span>
              ))}
              <TagAutocomplete
                value={inputValue}
                onChange={setInputValue}
                onSelect={(tag) => addTags([tag])}
                onCreate={(tag) => addTags([tag])}
                onCommitBatch={addTags}
                existingTags={tagList}
                placeholder="Add tags..."
                disabled={tagList.length >= 30}
                className="min-w-[140px] flex-1"
                autoFocus
              />
            </>
          ) : (
            tags.map((tag, index) => (
              <Link key={index} href={`/posts?tag=${encodeURIComponent(tag.name)}`}
                className={`px-2 py-0.5 rounded text-xs font-medium bg-gradient-to-r ${getTagTypeColor(tag.type)} bg-clip-text text-transparent hover:opacity-80 border border-gray-200 dark:border-gray-700`}>
                {tag.name}
                {tag.count !== undefined && <span className="ml-1 text-gray-400">({tag.count})</span>}
              </Link>
            ))
          )}
        </div>
      </div>
    </>
  );
}
