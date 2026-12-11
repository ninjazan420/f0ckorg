import type { ChatMessage, DayGroup, PendingMessage } from "./types";

/** Compact relative timestamp for conversation lists: "now", "12m", "5h", "3d". */
export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Date.now() - then;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** Stable per-day key in the viewer's local timezone. */
function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** "Today" / "Yesterday" / "Thu, 8 Oct 2026" for a day separator. */
export function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.round(
    (startOfDay(new Date()).getTime() - startOfDay(date).getTime()) / 86400000,
  );
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Clock time shown inside a bubble. */
export function messageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Groups an oldest-first message list into day buckets. A separator is
 * inserted whenever the calendar day changes, which is what makes long
 * threads readable instead of an undifferentiated wall of text.
 */
export function groupByDay(
  items: Array<ChatMessage | PendingMessage>,
): DayGroup[] {
  const groups: DayGroup[] = [];
  let current: DayGroup | null = null;

  for (const item of items) {
    const date = new Date(item.createdAt);
    const key = Number.isNaN(date.getTime()) ? "" : dayKey(date);
    if (!current || current.key !== key) {
      current = { key, label: dayLabel(item.createdAt), items: [] };
      groups.push(current);
    }
    current.items.push(item);
  }

  return groups;
}

export function isPendingMessage(
  message: ChatMessage | PendingMessage,
): message is PendingMessage {
  return "status" in message;
}

export function attachmentOnly(
  content: string,
  attachmentCount: number,
): boolean {
  return !content.trim() && attachmentCount > 0;
}

export function previewText(
  content: string,
  attachmentCount: number,
): string {
  if (content.trim()) return content;
  if (attachmentCount > 0) return "📎 Attachment";
  return "No messages yet";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? Math.round(value) : value.toFixed(1)}${units[exp]}`;
}
