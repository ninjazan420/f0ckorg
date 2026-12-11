import { useState } from "react";
import type { Attachment, ChatMessage, PendingMessage } from "./types";
import { isPendingMessage, messageTime } from "./helpers";

/** ✓ sent / ✓✓ read — mirrors what messengers show, nothing more. */
function DeliveryTicks({ read }: { read: boolean }) {
  return (
    <span
      className="inline-flex items-center"
      title={read ? "Read" : "Sent"}
      data-testid="delivery-status"
    >
      <span aria-hidden className={read ? "text-sky-200" : undefined}>
        {read ? "✓✓" : "✓"}
      </span>
      <span className="sr-only">{read ? "Read" : "Sent"}</span>
    </span>
  );
}

function AttachmentList({ attachments }: { attachments: Attachment[] }) {
  const [broken, setBroken] = useState<Record<number, boolean>>({});

  return (
    <>
      {attachments.map((a, i) => {
        const key = `${a.url}-${i}`;
        if (a.mime.startsWith("video/")) {
          return (
            <video
              key={key}
              src={a.url}
              controls
              preload="metadata"
              className="mt-2 rounded-xl max-h-64 w-full bg-black/20"
            />
          );
        }
        if (broken[i]) {
          return (
            <p key={key} className="mt-2 text-[11px] opacity-70">
              {a.name} — preview unavailable (file removed or blocked).
            </p>
          );
        }
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={key}
            src={a.url}
            alt={a.name}
            loading="lazy"
            className="mt-2 rounded-xl max-h-64 object-contain"
            onError={() => setBroken((prev) => ({ ...prev, [i]: true }))}
          />
        );
      })}
    </>
  );
}

export function MessageBubble({
  message,
  mine,
  deleting,
  confirmDelete,
  onRequestDelete,
  onCancelDelete,
  onDelete,
  onRetry,
  senderName,
}: {
  message: ChatMessage | PendingMessage;
  mine: boolean;
  deleting: boolean;
  confirmDelete: boolean;
  onRequestDelete: (id: string) => void;
  onCancelDelete: () => void;
  onDelete: (id: string) => void;
  /** Retry a failed optimistic send. */
  onRetry?: (id: string) => void;
  senderName: string;
}) {
  const pending = isPendingMessage(message);
  const failed = pending && message.status === "failed";
  const sending = pending && message.status === "sending";

  return (
    <div className={`group flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={[
          "max-w-[85%] sm:max-w-[75%] px-3.5 py-2.5 text-sm leading-relaxed break-words",
          "rounded-2xl shadow-sm",
          mine
            ? "bg-purple-600 text-white rounded-br-md"
            : "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100 rounded-bl-md border border-zinc-200/70 dark:border-zinc-700/70",
          failed ? "ring-1 ring-red-400/70 dark:ring-red-500/70" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {!mine && senderName && (
          <p className="text-[11px] font-semibold text-purple-600 dark:text-purple-300 mb-0.5">
            {senderName}
          </p>
        )}

        {message.content && (
          <p className="whitespace-pre-wrap">{message.content}</p>
        )}

        {pending && message.attachments.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {message.attachments.map((a, i) => (
              <li
                key={`${a.name}-${i}`}
                className="text-[11px] px-2 py-1 rounded-lg bg-white/15 flex items-center gap-1.5"
              >
                <span aria-hidden>📎</span>
                <span className="truncate max-w-[12rem]">{a.name}</span>
              </li>
            ))}
          </ul>
        ) : (
          <AttachmentList attachments={message.attachments} />
        )}

        <div
          className={`flex items-center gap-2 mt-1.5 text-[10px] ${
            mine ? "justify-end" : ""
          } ${mine ? "text-white/75" : "text-zinc-500 dark:text-zinc-400"}`}
        >
          <span>
            {messageTime(message.createdAt)}
            {sending && " · Sending…"}
            {failed && " · Not sent"}
          </span>
          {mine && failed && onRetry && (
            <button
              type="button"
              onClick={() => onRetry(message.id)}
              disabled={deleting}
              className="font-semibold text-white underline decoration-white/40 hover:decoration-white disabled:opacity-60"
            >
              Retry
            </button>
          )}
          {mine && !pending && <DeliveryTicks read={message.read} />}
          {mine && !pending && !confirmDelete && (
            <button
              type="button"
              onClick={() => onRequestDelete(message.id)}
              aria-label="Delete this message"
              title="Delete message"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 hover:opacity-100 hover:text-red-300 transition-opacity"
            >
              🗑
            </button>
          )}
        </div>

        {mine && confirmDelete && (
          <div className="flex items-center justify-end gap-1.5 mt-2">
            <button
              type="button"
              onClick={() => onDelete(message.id)}
              disabled={deleting}
              className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-red-500 text-white hover:bg-red-600 disabled:opacity-50"
            >
              {deleting ? "…" : "Delete?"}
            </button>
            <button
              type="button"
              onClick={onCancelDelete}
              className="px-2 py-1 text-[11px] rounded-lg bg-white/20 text-white hover:bg-white/30"
            >
              Keep
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
