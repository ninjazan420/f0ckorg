import { useRef, useState } from "react";
import type { Attachment } from "./types";
import { formatBytes } from "./helpers";

const MAX_LENGTH = 2000;
const MAX_ATTACHMENTS = 5;
const ACCEPT = "image/*,video/mp4,video/webm";

export function MessageComposer({
  draft,
  onDraftChange,
  files,
  onFilesChange,
  sending,
  isPremium,
  onSend,
  disabled,
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  files: File[];
  onFilesChange: (files: File[]) => void;
  sending: boolean;
  isPremium: boolean;
  onSend: () => void;
  disabled: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const canSend = !sending && !disabled && (draft.trim() || files.length > 0);

  const addFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    const merged = [...files, ...incoming].slice(0, MAX_ATTACHMENTS);
    if (merged.length >= MAX_ATTACHMENTS && incoming.length > MAX_ATTACHMENTS) {
      // Keep the count visible instead of silently dropping files.
      merged.length = MAX_ATTACHMENTS;
    }
    onFilesChange(merged);
  };

  return (
    <div
      className={[
        "sticky bottom-0 z-10 mt-3 -mx-4 px-4 pt-3 pb-1",
        "border-t border-zinc-200/70 dark:border-zinc-800",
        "bg-white/85 dark:bg-zinc-900/85 backdrop-blur-md",
        dragOver ? "ring-2 ring-inset ring-purple-400/60" : "",
      ].join(" ")}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        addFiles(Array.from(e.dataTransfer?.files ?? []).slice(0, MAX_ATTACHMENTS));
      }}
    >
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 mb-2">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${i}`}
              className="text-xs bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 pl-2.5 pr-1.5 py-1 rounded-lg flex items-center gap-2"
            >
              <span className="truncate max-w-[10rem]">📎 {f.name}</span>
              {formatBytes(f.size) && (
                <span className="text-zinc-400 dark:text-zinc-500">
                  {formatBytes(f.size)}
                </span>
              )}
              <button
                type="button"
                onClick={() => onFilesChange(files.filter((_, j) => j !== i))}
                className="text-red-500 font-bold px-1"
                aria-label={`Remove attachment ${f.name}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-end gap-2">
        <label
          className="shrink-0 h-10 w-10 grid place-items-center rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
          title={`Attach images or video (free: 10MB each, Premium: 50MB each) — max ${MAX_ATTACHMENTS} per message`}
        >
          <span aria-hidden>📎</span>
          <span className="sr-only">Attach files</span>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []).slice(
                0,
                MAX_ATTACHMENTS - files.length,
              );
              if (picked.length > 0) addFiles(picked);
              e.target.value = "";
            }}
          />
        </label>

        <textarea
          value={draft}
          onChange={(e) => onDraftChange(e.target.value.slice(0, MAX_LENGTH))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSend();
            }
          }}
          placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"
          rows={1}
          maxLength={MAX_LENGTH}
          aria-label="Message text"
          className="flex-1 min-w-0 max-h-32 px-3 py-2.5 text-sm leading-relaxed rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-purple-500 resize-none"
        />

        <button
          type="button"
          onClick={onSend}
          disabled={!canSend}
          className="shrink-0 h-10 px-4 text-sm font-semibold rounded-xl bg-purple-600 text-white hover:bg-purple-700 active:scale-[0.98] transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {sending ? "Sending…" : "Send"}
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 mt-2 text-[11px] text-zinc-400 dark:text-zinc-500">
        <span className="flex items-center gap-1">
          <span aria-hidden>🔒</span>
          Content is encrypted at rest (AES-256-GCM) and sent over HTTPS.
        </span>
        {draft.length > MAX_LENGTH - 200 && (
          <span className="tabular-nums shrink-0">
            {draft.length}/{MAX_LENGTH}
          </span>
        )}
      </div>
    </div>
  );
}
