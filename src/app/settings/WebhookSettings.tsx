"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";

interface Webhook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
  secret?: string;
}

const EVENT_OPTIONS = [
  { value: "new_comment", label: "New Comment", icon: "💬" },
  { value: "new_like", label: "New Like", icon: "❤️" },
  { value: "new_follower", label: "New Follower", icon: "👤" },
];

export function WebhookSettings() {
  const { data: session } = useSession();
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newEvents, setNewEvents] = useState<string[]>([]);
  const [testing, setTesting] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const fetchWebhooks = async () => {
    try {
      const res = await fetch("/api/user/webhooks");
      if (res.ok) {
        const data = await res.json();
        setWebhooks(data.webhooks || []);
      }
    } catch (err) {
      console.error("Failed to fetch webhooks:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (session?.user) {
      fetchWebhooks();
    }
  }, [session]);

  const handleCreate = async () => {
    if (!newUrl) {
      toast.error("URL is required");
      return;
    }
    if (newEvents.length === 0) {
      toast.error("Select at least one event");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/user/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: newUrl, events: newEvents }),
      });

      if (res.ok) {
        const data = await res.json();
        setWebhooks((prev) => [data, ...prev]);
        setNewUrl("");
        setNewEvents([]);
        setShowForm(false);
        toast.success("Webhook created");
      } else {
        const err = await res.json();
        toast.error(err.error || "Failed to create webhook");
      }
    } catch (err) {
      toast.error("Failed to create webhook");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`/api/user/webhooks?id=${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setWebhooks((prev) => prev.filter((w) => w.id !== id));
        toast.success("Webhook deleted");
      }
    } catch (err) {
      toast.error("Failed to delete webhook");
    }
  };

  const handleTest = async (webhook: Webhook) => {
    setTesting(webhook.id);
    try {
      const payload = {
        event: "test",
        timestamp: new Date().toISOString(),
        data: {
          message: "This is a test webhook delivery from f0ck.org",
          user: session?.user?.username || "unknown",
        },
      };

      await fetch(webhook.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Secret": webhook.secret || "",
          "X-Webhook-Event": "test",
        },
        body: JSON.stringify(payload),
      });

      toast.success("Test payload sent");
    } catch (err) {
      toast.error("Failed to send test payload");
    } finally {
      setTesting(null);
    }
  };

  const toggleEvent = (event: string) => {
    setNewEvents((prev) =>
      prev.includes(event) ? prev.filter((e) => e !== event) : [...prev, event],
    );
  };

  if (loading) {
    return (
      <div className="py-4 text-sm text-gray-500 dark:text-gray-400">
        Loading webhooks...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {webhooks.length > 0 && (
        <div className="space-y-3">
          {webhooks.map((webhook) => (
            <div
              key={webhook.id}
              className="p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                    {webhook.url}
                  </p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {webhook.events.map((event) => {
                      const opt = EVENT_OPTIONS.find((e) => e.value === event);
                      return (
                        <span
                          key={event}
                          className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400"
                        >
                          {opt?.icon} {opt?.label || event}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => handleTest(webhook)}
                    disabled={testing === webhook.id}
                    className="px-2 py-1 text-xs text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 rounded transition-colors disabled:opacity-50"
                  >
                    {testing === webhook.id ? "..." : "Test"}
                  </button>
                  <button
                    onClick={() => handleDelete(webhook.id)}
                    className="px-2 py-1 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!showForm ? (
        <button
          onClick={() => setShowForm(true)}
          className="w-full px-4 py-2 text-sm font-medium text-purple-600 dark:text-purple-400 border border-dashed border-purple-300 dark:border-purple-700 rounded-lg hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
        >
          + Add Webhook
        </button>
      ) : (
        <div className="p-4 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 space-y-3">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Webhook URL
            </label>
            <input
              type="url"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://example.com/webhook"
              className="w-full px-3 py-2 text-sm border rounded-lg bg-white dark:bg-gray-800/50 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 focus:ring-purple-500 focus:border-purple-500 transition-colors"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Events
            </label>
            <div className="flex flex-wrap gap-2">
              {EVENT_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer transition-colors text-sm ${
                    newEvents.includes(opt.value)
                      ? "bg-purple-100 dark:bg-purple-900/30 border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-400"
                      : "bg-white dark:bg-gray-800/50 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={newEvents.includes(opt.value)}
                    onChange={() => toggleEvent(opt.value)}
                    className="sr-only"
                  />
                  <span>{opt.icon}</span>
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              onClick={handleCreate}
              disabled={submitting || !newUrl || newEvents.length === 0}
              className="px-4 py-2 text-sm font-medium text-white bg-purple-600 rounded-lg hover:bg-purple-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
            >
              {submitting ? "Creating..." : "Create"}
            </button>
            <button
              onClick={() => {
                setShowForm(false);
                setNewUrl("");
                setNewEvents([]);
              }}
              className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
