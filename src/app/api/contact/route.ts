import { NextRequest, NextResponse } from "next/server";
import {
  createContactTicket,
  enforceContactRateLimit,
  getClientIp,
} from "@/lib/contact-server";
import { notifyStaffOfContactTicket } from "@/lib/contact-email";
import {
  isFillTimePlausible,
  isHoneypotClean,
  validateContactInput,
} from "@/lib/contact-validation";
import { verifyCaptcha } from "@/lib/contact-captcha";

/** Hard cap: bigger payloads are rejected before any parsing. */
const MAX_BODY_BYTES = 16 * 1024;

export async function POST(request: NextRequest) {
  // 1. Strictest limit on the site: 3 tickets / hour / IP.
  const limited = enforceContactRateLimit(request, "submit");
  if (limited) return limited;

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "Submission is too large." },
        { status: 413 },
      );
    }
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  // 2. Spam protection: honeypot, minimum fill time, hCaptcha (if configured).
  if (!isHoneypotClean(body)) {
    // Answer as if it worked; a bot has no reason to adapt.
    console.warn(
      `[contact] Honeypot triggered from ipHash source ${getClientIp(request)} — submission dropped.`,
    );
    return NextResponse.json(
      { error: "Submission rejected by the spam protection." },
      { status: 400 },
    );
  }

  const rawBody = (body ?? {}) as Record<string, unknown>;
  if (!isFillTimePlausible(rawBody.startedAt)) {
    console.warn(
      `[contact] Rejected ultra-fast contact submission (fill time below threshold).`,
    );
    return NextResponse.json(
      { error: "Please take a moment to fill in the form properly." },
      { status: 400 },
    );
  }

  const captcha = await verifyCaptcha(
    typeof rawBody.captchaToken === "string" ? rawBody.captchaToken : null,
    getClientIp(request),
  );
  if (!captcha.ok) {
    return NextResponse.json({ error: captcha.error }, { status: captcha.status });
  }

  // 3. Validation.
  const validated = validateContactInput(body);
  if (!validated.ok) {
    return NextResponse.json(
      { error: validated.error, field: validated.field },
      { status: 400 },
    );
  }

  const { category, email, subject, message } = validated.value;

  // 4. Persist (fail-closed encryption inside createContactTicket).
  let ticket;
  let replyToken: string;
  try {
    const created = await createContactTicket({ category, subject, message, email, request });
    ticket = created.ticket;
    replyToken = created.replyToken;
  } catch (error) {
    console.error("[contact] Ticket creation failed:", error);
    const message_ =
      error instanceof Error && error.message.includes("CONTACT_ENCRYPTION_KEY")
        ? "The contact system is temporarily misconfigured (encryption key missing). Please try again later."
        : "Could not create your ticket. Please try again in a moment.";
    return NextResponse.json({ error: message_ }, { status: 500 });
  }

  // 5. Mail staff — fail-soft, the ticket exists either way.
  try {
    const mailResult = await notifyStaffOfContactTicket({
      ticketId: String(ticket._id),
      ticketNumber: ticket.ticketNumber,
      category,
      priority: ticket.priority,
      subject,
      message,
      createdAt: ticket.createdAt ?? new Date(),
    });
    if (mailResult.sent === 0) {
      console.warn(
        `[contact] Ticket ${ticket.ticketNumber} created but no staff mail was delivered — it lives in the moderation queue only.`,
      );
    }
  } catch (error) {
    console.error("[contact] Staff notification threw (ticket kept):", error);
  }

  return NextResponse.json(
    {
      ok: true,
      ticketNumber: ticket.ticketNumber,
      // Shown exactly once — only its hash is stored.
      replyToken,
      category,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: (ticket.createdAt ?? new Date()).toISOString(),
      replyTokenHint:
        "Save this reply token. Without it you can still check the ticket status with the ticket number, but you cannot add information.",
      messageLength: message.length,
    },
    { status: 201 },
  );
}

/**
 * GET is not used by the form, but answers with a clear message instead of a
 * framework 405.
 */
export async function GET() {
  return NextResponse.json(
    { error: "Use POST to create a contact ticket." },
    { status: 405, headers: { Allow: "POST" } },
  );
}
