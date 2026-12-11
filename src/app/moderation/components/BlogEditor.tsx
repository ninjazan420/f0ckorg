"use client";

import { useState, useEffect, useCallback } from "react";
import { Save, Trash2, Edit3, Plus, Eye, EyeOff, X } from "lucide-react";

interface BlogPost {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  author: { username: string };
  tags: string[];
  published: boolean;
  featuredImage?: string;
  content: string;
  createdAt: string;
}

interface PostFormData {
  title: string;
  content: string;
  tags: string;
  published: boolean;
  featuredImage: string;
}

const emptyForm: PostFormData = {
  title: "",
  content: "",
  tags: "",
  published: false,
  featuredImage: "",
};

export function BlogEditor() {
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [form, setForm] = useState<PostFormData>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const fetchPosts = useCallback(async () => {
    try {
      const res = await fetch("/api/blog?all=true&limit=100");
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      setPosts(data.posts || []);
    } catch {
      setMessage({ type: "error", text: "Failed to load posts" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPosts();
  }, [fetchPosts]);

  const resetForm = () => {
    setForm(emptyForm);
    setEditingSlug(null);
    setMessage(null);
  };

  const startEdit = (post: BlogPost) => {
    setEditingSlug(post.slug);
    setForm({
      title: post.title,
      content: post.content,
      tags: post.tags.join(", "),
      published: post.published,
      featuredImage: post.featuredImage || "",
    });
    setMessage(null);
  };

  const handleSave = async () => {
    if (!form.title.trim() || !form.content.trim()) {
      setMessage({ type: "error", text: "Title and content are required" });
      return;
    }

    setSaving(true);
    setMessage(null);

    const payload = {
      title: form.title.trim(),
      content: form.content,
      tags: form.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      published: form.published,
      featuredImage: form.featuredImage.trim() || null,
    };

    try {
      const url = editingSlug ? `/api/blog/${editingSlug}` : "/api/blog";
      const method = editingSlug ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to save");
      }

      setMessage({
        type: "success",
        text: editingSlug ? "Post updated" : "Post created",
      });
      resetForm();
      await fetchPosts();
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (slug: string) => {
    if (!confirm("Delete this post?")) return;

    try {
      const res = await fetch(`/api/blog/${slug}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete");
      setMessage({ type: "success", text: "Post deleted" });
      if (editingSlug === slug) resetForm();
      await fetchPosts();
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete",
      });
    }
  };

  const handleTogglePublish = async (post: BlogPost) => {
    try {
      const res = await fetch(`/api/blog/${post.slug}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ published: !post.published }),
      });
      if (!res.ok) throw new Error("Failed to update");
      await fetchPosts();
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to toggle",
      });
    }
  };

  if (loading) {
    return (
      <div className="text-center py-8">
        <p className="text-gray-500 dark:text-gray-400">Loading posts...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white/50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700/30 p-6">
        <h2 className="text-xl font-[family-name:var(--font-space-grotesk)] mb-4 text-gray-900 dark:text-gray-100">
          {editingSlug ? "Edit Post" : "New Post"}
        </h2>

        {message && (
          <div
            className={`mb-4 p-3 rounded-lg text-sm ${
              message.type === "success"
                ? "bg-green-500/20 text-green-700 dark:text-green-300 border border-green-500/30"
                : "bg-red-500/20 text-red-700 dark:text-red-300 border border-red-500/30"
            }`}
          >
            {message.text}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Title
            </label>
            <input
              type="text"
              value={form.title}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, title: e.target.value }))
              }
              placeholder="Post title..."
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Content (Markdown)
            </label>
            <textarea
              value={form.content}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, content: e.target.value }))
              }
              placeholder="Write your post in markdown..."
              rows={12}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-y"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Tags (comma-separated)
              </label>
              <input
                type="text"
                value={form.tags}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, tags: e.target.value }))
                }
                placeholder="announcement, update"
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Featured Image URL
              </label>
              <input
                type="text"
                value={form.featuredImage}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    featuredImage: e.target.value,
                  }))
                }
                placeholder="https://..."
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
          </div>

          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.published}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    published: e.target.checked,
                  }))
                }
                className="rounded border-gray-300 dark:border-gray-600"
              />
              <span className="text-sm text-gray-700 dark:text-gray-300">
                Publish immediately
              </span>
            </label>
          </div>

          <div className="flex gap-3">
            <button
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg font-[family-name:var(--font-space-grotesk)] text-sm bg-blue-500/20 hover:bg-blue-500/30 text-blue-700 dark:text-blue-300 border border-blue-500/30 transition-colors disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? "Saving..." : editingSlug ? "Update" : "Create"}
            </button>
            {editingSlug && (
              <button
                onClick={resetForm}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg font-[family-name:var(--font-space-grotesk)] text-sm bg-gray-500/20 hover:bg-gray-500/30 text-gray-700 dark:text-gray-300 border border-gray-500/30 transition-colors"
              >
                <X className="w-4 h-4" />
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white/50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700/30 p-6">
        <h2 className="text-xl font-[family-name:var(--font-space-grotesk)] mb-4 text-gray-900 dark:text-gray-100">
          All Posts ({posts.length})
        </h2>

        {posts.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No posts yet.
          </p>
        ) : (
          <div className="space-y-3">
            {posts.map((post) => (
              <div
                key={post.slug}
                className="flex items-center justify-between p-3 rounded-lg border border-gray-200 dark:border-gray-700/30 bg-white/50 dark:bg-gray-900/30"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                      {post.title}
                    </h3>
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium ${
                        post.published
                          ? "bg-green-500/20 text-green-700 dark:text-green-300"
                          : "bg-yellow-500/20 text-yellow-700 dark:text-yellow-300"
                      }`}
                    >
                      {post.published ? (
                        <Eye className="w-3 h-3" />
                      ) : (
                        <EyeOff className="w-3 h-3" />
                      )}
                      {post.published ? "Published" : "Draft"}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {post.author?.username} ·{" "}
                    {new Date(post.createdAt).toLocaleDateString()}
                    {post.tags.length > 0 &&
                      ` · ${post.tags.join(", ")}`}
                  </p>
                </div>
                <div className="flex items-center gap-1 ml-3">
                  <button
                    onClick={() => handleTogglePublish(post)}
                    className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700/50 text-gray-500 dark:text-gray-400 transition-colors"
                    title={
                      post.published ? "Unpublish" : "Publish"
                    }
                  >
                    {post.published ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    onClick={() => startEdit(post)}
                    className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700/50 text-gray-500 dark:text-gray-400 transition-colors"
                    title="Edit"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(post.slug)}
                    className="p-1.5 rounded hover:bg-red-100 dark:hover:bg-red-900/30 text-red-500 dark:text-red-400 transition-colors"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
