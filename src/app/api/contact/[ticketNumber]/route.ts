import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import ContactTicket, { type ContactCategory } from "@/models/ContactTicket";
import {
  CONTACT_MAX_REPLIES,
  decryptContactTicket,
  enforceContactRateLimit,
} from "@/lib/contact-server";
import {
  hashToken,
  isTicketNumber,
  normalizeTicketNumber,
} from "@/lib/contact-crypto";
import { CATEGORY_LABELS } from "@/lib/contact-validation";

/**
 * PUBLIC ticket status + optional private thread.
 *
 * - Without a reply token only the status metadata is returned (status,
 *   category, timestamps, reply count). No subject, message, email or replies.
 * - With the one-time reply token in `X-Contact-Token`, the reporter can read
 *   their own ticket thread (subject, original message and staff/reporter
 *   replies) and add follow-ups through the reply endpoint. The token is only
 *   ever stored as a SHA-256 hash.
 *
 * A "404" is used for an unknown/malformed number so the endpoint cannot be
 * used to enumerate which references exist.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ ticketNumber: string }> },
) {
  const { ticketNumber: raw } = await params;
  const ticketNumber = normalizeTicketNumber(raw ?? "");

  const replyToken = (request.headers.get("x-contact-token") ?? "").trim();
  const wantsThread = replyToken.length > 0;
  const limited = enforceContactRateLimit(
    request,
    wantsThread ? "threadRead" : "statusCheck",
  );
  if (limited) return limited;

  if (!isTicketNumber(ticketNumber)) {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }

  try {
    await dbConnect();
    const selectFields = wantsThread
      ? "ticketNumber status category priority createdAt updatedAt closedAt replyCount replies subjectEncrypted messageEncrypted +replyTokenHash +replyTokenExpires"
      : "ticketNumber status category priority createdAt updatedAt closedAt replyCount";
    const ticket = await ContactTicket.findOne({ ticketNumber }).select(
      selectFields,
    );

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const base = {
      ticketNumber: ticket.ticketNumber,
      status: ticket.status,
      statusLabel: {
        open: "Waiting for a moderator",
        claimed: "A moderator is working on it",
        closed: "Closed",
      }[ticket.status as "open" | "claimed" | "closed"],
      category: ticket.category,
      categoryLabel:
        CATEGORY_LABELS[ticket.category as ContactCategory] ?? ticket.category,
      priority: ticket.priority,
      replyCount: ticket.replyCount ?? 0,
      createdAt: ticket.createdAt ? new Date(ticket.createdAt).toISOString() : null,
      updatedAt: ticket.updatedAt ? new Date(ticket.updatedAt).toISOString() : null,
      closedAt: ticket.closedAt ? new Date(ticket.closedAt).toISOString() : null,
      canAddReply:
        ticket.status !== "closed" &&
        (ticket.replies?.length ?? 0) < CONTACT_MAX_REPLIES,
    };

    if (!wantsThread) {
      return NextResponse.json(base, {
        headers: {
          // The ticket number is in the URL, so only its holder can request
          // it — but never let a shared cache keep it.
          "Cache-Control": "private, max-age=10, must-revalidate",
        },
      });
    }

    const providedHash = hashToken(replyToken);
    if (!ticket.replyTokenHash || providedHash !== ticket.replyTokenHash) {
      return NextResponse.json(
        { error: "This reply token does not match the ticket." },
        { status: 403 },
      );
    }

    if (
      ticket.replyTokenExpires &&
      new Date(ticket.replyTokenExpires).getTime() < Date.now()
    ) {
      return NextResponse.json(
        {
          error:
            "This ticket access token has expired. Open a new ticket and reference your old number.",
        },
        { status: 410 },
      );
    }

    const detail = decryptContactTicket(ticket);
    return NextResponse.json(
      {
        ...base,
        thread: {
          subject: detail.subject,
          message: detail.message,
          messageUnavailable: detail.message === null,
          replies: detail.replies.map((reply) => ({
            id: reply.id,
            author: reply.author,
            body: reply.body,
            staffName:
              reply.author === "staff"
                ? reply.staffName || "Moderator"
                : null,
            createdAt: reply.createdAt,
            unavailable: reply.unavailable,
          })),
        },
      },
      {
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  } catch (error) {
    console.error("[contact] Status/thread lookup failed:", error);
    return NextResponse.json(
      { error: "Status lookup is temporarily unavailable." },
      { status: 500 },
    );
  }
}
