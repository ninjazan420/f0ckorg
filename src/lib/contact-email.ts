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
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Mail shell matching the existing f0ck.org mail style. */
function shell(title: string, body: string): string {
  const year = new Date().getFullYear();
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<style>
  body { font-family: 'Geist Mono', monospace, -apple-system, BlinkMacSystemFont, sans-serif; line-height: 1.6; color: #d1d5db; max-width: 640px; margin: 0 auto; padding: 20px; background-color: #030712; }
  .container { background: #111827; padding: 32px; border-radius: 16px; border: 1px solid #1f2937; }
  .logo { font-size: 28px; font-weight: 800; background: linear-gradient(135deg, #8B5CF6, #D8B4FE); -webkit-background-clip: text; -webkit-text-fill-color: transparent; margin-bottom: 12px; }
  .title { color: #f3f4f6; font-size: 20px; font-weight: 700; margin-bottom: 16px; }
  .kv { margin: 6px 0; font-size: 13px; }
  .kv span { color: #9ca3af; display: inline-block; min-width: 96px; }
  .quote { background: #1f2937; border-left: 3px solid #8B5CF6; padding: 12px 14px; border-radius: 8px; margin: 16px 0; color: #e5e7eb; font-size: 13px; white-space: pre-wrap; word-break: break-word; }
  .ticket { font-family: 'Geist Mono', monospace; font-size: 18px; font-weight: 700; color: #a78bfa; letter-spacing: 1px; }
  .button { display: inline-block; padding: 12px 28px; background: linear-gradient(135deg, #7c3aed, #db2777); color: #ffffff !important; text-decoration: none; border-radius: 12px; font-weight: 700; margin: 20px 0 8px 0; }
  .note { color: #9ca3af; font-size: 12px; }
  .footer { margin-top: 24px; padding-top: 16px; border-top: 1px solid #374151; font-size: 11px; color: #6b7280; text-align: center; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; border: 1px solid #374151; background: #1f2937; color: #e5e7eb; }
</style>
</head>
<body>
<div class="container">
  <div class="logo">f0ck.org</div>
  <div class="title">${esc(title)}</div>
  ${body}
  <div class="footer"><p>&copy; ${year} f0ck.org — automated message from the contact ticket system.</p></div>
</div>
</body>
</html>`;
}

export function buildStaffNotificationMail(input: StaffNotificationInput) {
  const category = CATEGORY_LABELS[input.category] ?? input.category;
  const created = input.createdAt.toISOString().replace("T", " ").slice(0, 19) + " UTC";
  const deepLink = `${baseUrl()}/moderation?tab=contact&ticket=${encodeURIComponent(input.ticketId)}`;

  const html = shell(
    `New contact ticket ${input.ticketNumber}`,
    `<p class="note">A new contact ticket was submitted.</p>
     <div class="kv"><span>Category</span> ${esc(category)}</div>
     <div class="kv"><span>Priority</span> ${esc(input.priority)}</div>
     <div class="kv"><span>Received</span> ${esc(created)}</div>
     <div class="kv"><span>Subject</span> ${esc(input.subject)}</div>
     <div class="ticket">${esc(input.ticketNumber)}</div>
     <div class="quote">${esc(previewText(input.message, 200))}</div>
     <a class="button" href="${esc(deepLink)}">Open in moderation</a>
     <p class="note">The full message is stored encrypted and only readable after claiming the ticket.<br />
     Or open it directly: <a href="${esc(deepLink)}" style="color:#a78bfa">${esc(deepLink)}</a></p>`,
  );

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
  const html = shell(
    `Reply to your ticket ${input.ticketNumber}`,
    `<p class="note">Hello,</p>
     <p class="note">${esc(input.staffName)} from the f0ck.org moderation team answered your request (${esc(category)}):</p>
     <div class="ticket">${esc(input.ticketNumber)}</div>
     <div class="quote">${esc(input.replyBody)}</div>
     <p class="note">Use your ticket number together with the reply token you saved at creation to read the full conversation and add information.<br />
     Status &amp; replies: <a href="${esc(`${baseUrl()}/contact`)}" style="color:#a78bfa">${esc(baseUrl())}/contact</a></p>`,
  );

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
  const html = shell(
    `New reply on ${input.ticketNumber}`,
    `<p class="note">The reporter added information to ticket <strong>${esc(input.ticketNumber)}</strong>${input.moderatorName ? ` (assigned to ${esc(input.moderatorName)})` : ""}.</p>
     <div class="kv"><span>Subject</span> ${esc(input.subject)}</div>
     <div class="quote">${esc(previewText(input.replyBody, 300))}</div>
     <a class="button" href="${esc(deepLink)}">Open in moderation</a>`,
  );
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
