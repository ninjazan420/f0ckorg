/**
 * Contact ticket e-mail notifications (server-only).
 *
 * Two mails exist:
 * 1. New ticket → every staff member with a role of admin/moderator and a
 *    verified e-mail address. Sent individually (no shared To header, so one
 *    moderator cannot see another's address).
 * 2. Staff reply → the reporter, but ONLY if they gave an e-mail address.
 *
 * Both are FAIL-SOFT: a mail failure is logged and never rolls back ticket
 * creation. Operators get the same information in the moderation queue.
 */

import { sendEmail } from "@/lib/email";
import { escapeEmailHtml, renderEmailLayout } from "@/lib/email-template";
import { siteConfig } from "@/app/metadata";
import User from "@/models/User";
import type { ContactCategory } from "@/models/ContactTicket";
import { CATEGORY_LABELS, previewText } from "@/lib/contact-validation";

export interface StaffNotificationInput {
  ticketId: string;
  ticketNumber: string;
  category: ContactCategory;
  priority: string;
  subject: string;
  message: string;
  createdAt: Date;
}

export interface ReporterReplyInput {
  ticketNumber: string;
  category: ContactCategory;
  subject: string;
  replyBody: string;
  staffName: string;
}

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    siteConfig.url ||
    "https://f0ck.org"
  ).replace(/\/+$/, "");
}

/** Escapes every interpolated value — subject/message are user input. */
function esc(value: string): string {
  return escapeEmailHtml(value);
}

/** Highlighted quoted block used by ticket mails (content pre-escaped). */
function quoteBlock(text: string): string {
  return `<div style="margin:14px 0;padding:14px 16px;border-radius:14px;background-color:#18181b;border-left:3px solid #8b5cf6;font-size:13px;line-height:1.65;color:#e4e4e7;white-space:pre-wrap;word-break:break-word;">${esc(text)}</div>`;
}

/** Monospace ticket-number highlight block. */
function ticketBlock(ticketNumber: string): string {
  return `<div style="margin:14px 0;padding:14px 16px;border-radius:14px;background-color:#0c0c10;border:1px solid #27272a;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:18px;font-weight:800;letter-spacing:0.08em;color:#c4b5fd;">${esc(ticketNumber)}</div>`;
}

export function buildStaffNotificationMail(input: StaffNotificationInput) {
  const category = CATEGORY_LABELS[input.category] ?? input.category;
  const created = input.createdAt.toISOString().replace("T", " ").slice(0, 19) + " UTC";
  const deepLink = `${baseUrl()}/moderation?tab=contact&ticket=${encodeURIComponent(input.ticketId)}`;

  const html = renderEmailLayout({
    title: "New contact ticket",
    preheader: `New ${category} ticket ${input.ticketNumber} — ${input.subject}`,
    eyebrow: "Contact moderation queue",
    intro: "A new contact ticket was submitted and is waiting in the queue.",
    bodyHtml: `${ticketBlock(input.ticketNumber)}${quoteBlock(previewText(input.message, 200))}`,
    details: [
      { label: "Category", value: String(category) },
      { label: "Priority", value: String(input.priority) },
      { label: "Received", value: created },
      { label: "Subject", value: input.subject },
    ],
    cta: { label: "Open in moderation", url: deepLink },
    footnote:
      "The full message is stored encrypted and only readable after claiming the ticket. Staff recipients are sent individually so addresses stay private.",
  });

  const text = [
    `New contact ticket ${input.ticketNumber}`,
    "",
    `Category: ${category}`,
    `Priority: ${input.priority}`,
    `Received: ${created}`,
    `Subject: ${input.subject}`,
    "",
    `Preview: ${previewText(input.message, 200)}`,
    "",
    `Open in moderation: ${deepLink}`,
  ].join("\n");

  return { subject: `[f0ck Contact] ${category} — ${input.ticketNumber}`, html, text };
}

export function buildReporterReplyMail(input: ReporterReplyInput) {
  const category = CATEGORY_LABELS[input.category] ?? input.category;
  const html = renderEmailLayout({
    title: "The team replied to your ticket",
    preheader: `${input.staffName} answered ticket ${input.ticketNumber}.`,
    eyebrow: "f0ck Contact",
    intro: `Hello, ${input.staffName} from the f0ck.org moderation team answered your ${category} request.`,
    bodyHtml: `${ticketBlock(input.ticketNumber)}${quoteBlock(input.replyBody)}`,
    cta: { label: "View ticket & reply", url: `${baseUrl()}/contact` },
    footnote:
      "Use your ticket number together with the reply token you saved at creation to read the full conversation and add more information.",
  });

  const text = [
    `Reply to your ticket ${input.ticketNumber}`,
    "",
    `${input.staffName} from the f0ck.org moderation team answered:`,
    "",
    input.replyBody,
    "",
    `Keep your ticket number ${input.ticketNumber} and reply token. Read the thread and reply at ${baseUrl()}/contact`,
  ].join("\n");

  return { subject: `Re: [f0ck Contact] ${input.ticketNumber}`, html, text };
}

/** Every admin/moderator that can actually receive mail. */
export async function getStaffRecipients(): Promise<
  Array<{ id: string; email: string; username: string }>
> {
  const staff = await User.find(
    {
      role: { $in: ["admin", "moderator"] },
      email: { $exists: true, $ne: "" },
    },
    { email: 1, username: 1, name: 1 },
  ).lean();

  return staff
    .map((u) => ({
      id: String(u._id),
      email: String(u.email || "").trim(),
      username: String(u.username || u.name || "staff"),
    }))
    .filter((u) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email));
}

/**
 * Mails staff about a new ticket. Never rejects — a broken SMTP setup must
 * not cost the reporter their ticket.
 */
export async function notifyStaffOfContactTicket(
  input: StaffNotificationInput,
): Promise<{ sent: number; failed: number }> {
  let recipients: Array<{ id: string; email: string; username: string }> = [];
  try {
    recipients = await getStaffRecipients();
  } catch (error) {
    console.error("[contact] Could not load staff recipients:", error);
    return { sent: 0, failed: 0 };
  }

  if (recipients.length === 0) {
    console.warn(
      "[contact] No staff member has an e-mail address — skipping the new-ticket notification. The ticket is in the moderation queue.",
    );
    return { sent: 0, failed: 0 };
  }

  const mail = buildStaffNotificationMail(input);
  let sent = 0;
  let failed = 0;

  // Small batches: SMTP providers rate-limit bulk sends.
  const BATCH = 3;
  for (let i = 0; i < recipients.length; i += BATCH) {
    const batch = recipients.slice(i, i + BATCH);
    const results = await Promise.allSettled(
      batch.map((r) =>
        sendEmail({ to: r.email, subject: mail.subject, html: mail.html, text: mail.text }),
      ),
    );
    results.forEach((res, idx) => {
      if (res.status === "fulfilled") {
        sent += 1;
      } else {
        failed += 1;
        console.error(
          `[contact] Staff notification to ${batch[idx].email} failed:`,
          res.reason instanceof Error ? res.reason.message : String(res.reason),
        );
      }
    });
  }

  console.log(
    `[contact] Staff notification for ${input.ticketNumber}: ${sent} sent, ${failed} failed`,
  );
  return { sent, failed };
}

/** Mails the reporter. Fail-soft like the staff notification. */
export async function notifyReporterOfReply(
  to: string,
  input: ReporterReplyInput,
): Promise<boolean> {
  try {
    const mail = buildReporterReplyMail(input);
    await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text });
    return true;
  } catch (error) {
    console.error(
      `[contact] Reporter reply mail for ${input.ticketNumber} failed:`,
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}

/** Compact "the reporter answered" mail for the assigned moderator. */
export function buildStaffFollowUpMail(input: {
  ticketId: string;
  ticketNumber: string;
  subject: string;
  replyBody: string;
  moderatorName: string | null;
}) {
  // Deep link uses the Mongo id — the public ticket number is not a valid id.
  const deepLink = `${baseUrl()}/moderation?tab=contact&ticket=${encodeURIComponent(input.ticketId)}`;
  const html = renderEmailLayout({
    title: "New reply on your ticket",
    preheader: `The reporter added information to ${input.ticketNumber}.`,
    eyebrow: "f0ck Contact",
    intro: `The reporter added information to ticket ${input.ticketNumber}${input.moderatorName ? ` (assigned to ${input.moderatorName})` : ""}.`,
    bodyHtml: `${ticketBlock(input.ticketNumber)}${quoteBlock(previewText(input.replyBody, 300))}`,
    details: [{ label: "Subject", value: input.subject }],
    cta: { label: "Open in moderation", url: deepLink },
    footerNote: `Automated message from the f0ck.org contact ticket system. © ${new Date().getFullYear()} f0ck.org`,
  });
  const text = [
    `New reply on ${input.ticketNumber}`,
    `Subject: ${input.subject}`,
    "",
    previewText(input.replyBody, 300),
    "",
    `Open in moderation: ${deepLink}`,
  ].join("\n");
  return { subject: `[f0ck Contact] Reply on ${input.ticketNumber}`, html, text };
}

/** Fail-soft notification about a public reply (assigned mod, else all staff). */
export async function notifyStaffOfContactReply(input: {
  ticketId: string;
  ticketNumber: string;
  subject: string;
  replyBody: string;
  assignedToEmail?: string | null;
  assignedToName?: string | null;
}): Promise<number> {
  const mail = buildStaffFollowUpMail({
    ticketId: input.ticketId,
    ticketNumber: input.ticketNumber,
    subject: input.subject,
    replyBody: input.replyBody,
    moderatorName: input.assignedToName ?? null,
  });

  const recipients: string[] = [];
  if (input.assignedToEmail) recipients.push(input.assignedToEmail);

  let sent = 0;
  try {
    if (recipients.length === 0) {
      const all = await getStaffRecipients();
      recipients.push(...all.map((r) => r.email));
    }
    const results = await Promise.allSettled(
      recipients.map((email) =>
        sendEmail({ to: email, subject: mail.subject, html: mail.html, text: mail.text }),
      ),
    );
    results.forEach((r) => {
      if (r.status === "fulfilled") sent += 1;
      else console.error("[contact] Follow-up notification failed:", r.reason);
    });
  } catch (error) {
    console.error("[contact] Follow-up notification error:", error);
  }
  return sent;
}
