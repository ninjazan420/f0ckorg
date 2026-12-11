import { useEffect, useRef, useState } from "react";
import { Avatar } from "./ui";
import type { UserSuggestion } from "./types";

/**
 * Username field for starting a new conversation, with a debounced, race-safe
 * autocomplete (a sequence guard drops stale responses).
 */
export function NewConversationBox({
  onStarted,
  currentUsername,
}: {
  onStarted: (username: string) => void;
  currentUsername?: string | null;
}) {
  const [value, setValue] = useState("");
  const [suggestions, setSuggestions] = useState<UserSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [searching, setSearching] = useState(false);
  const [starting, setStarting] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const searchSeqRef = useRef(0);

  // Close on outside click.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    const q = value.trim();
    if (q.length < 1) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    setSearching(true);
    const seq = ++searchSeqRef.current;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}&limit=6`);
        if (seq !== searchSeqRef.current) return; // stale: a newer search started
        if (!res.ok) return;
        const data = await res.json();
        const list: UserSuggestion[] = Array.isArray(data) ? data : (data.users ?? []);
        // Never suggest yourself.
        const me = (currentUsername ?? "").toLowerCase();
        setSuggestions(list.filter((u) => u.username.toLowerCase() !== me));
        setHighlight(0);
        setOpen(true);
      } catch {
        /* search is best-effort: the raw input stays usable */
      } finally {
        if (seq === searchSeqRef.current) setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [value, currentUsername]);

  const submit = (raw?: string) => {
    const username = (raw ?? value).trim().replace(/^@/, "");
    if (!username || starting) return;
    setOpen(false);
    onStarted(username);
  };

  return (
    <div ref={boxRef} className="relative flex gap-2 mb-3">
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        onKeyDown={(e) => {
          if (open && suggestions.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHighlight((h) => (h + 1) % suggestions.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setHighlight((h) => (h - 1 + suggestions.length) % suggestions.length);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              submit(suggestions[highlight]?.username);
              return;
            }
            if (e.key === "Escape") {
              setOpen(false);
              return;
            }
          }
          if (e.key === "Enter") submit();
        }}
        placeholder="Username…"
        maxLength={30}
        role="combobox"
        aria-expanded={open && suggestions.length > 0}
        aria-controls="dm-user-suggestions"
        aria-autocomplete="list"
        aria-label="Start a conversation with username"
        className="flex-1 min-w-0 h-10 px-3 text-sm rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-purple-500"
      />
      <button
        type="button"
        onClick={() => submit()}
        disabled={starting || !value.trim()}
        className="px-3 h-10 text-sm font-semibold rounded-xl bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50"
      >
        {starting ? "…" : "New"}
      </button>

      {open && value.trim().length > 0 && (
        <ul
          id="dm-user-suggestions"
          role="listbox"
          aria-label="Username suggestions"
          className="absolute z-20 top-full mt-1 left-0 right-0 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-lg overflow-hidden"
        >
          {suggestions.length === 0 ? (
            <li
              aria-disabled="true"
              className="px-3 py-2.5 text-sm text-zinc-500 dark:text-zinc-400"
            >
              {searching
                ? "Searching…"
                : `No users found — press Enter to try “${value.trim().slice(0, 30)}” anyway.`}
            </li>
          ) : (
            suggestions.map((u, i) => (
              <li key={u.id} role="option" aria-selected={i === highlight}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => submit(u.username)}
                  onMouseEnter={() => setHighlight(i)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left ${
                    i === highlight
                      ? "bg-purple-50 dark:bg-purple-950/40"
                      : "hover:bg-zinc-50 dark:hover:bg-zinc-800"
                  }`}
                >
                  <Avatar user={{ id: u.id, username: u.username, avatar: u.avatar ?? null }} size={24} />
                  <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {u.username}
                  </span>
                  {searching && <span className="ml-auto text-[11px] text-zinc-400">…</span>}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
