import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import ContactTicket, { type ContactCategory } from "@/models/ContactTicket";
import { enforceContactRateLimit } from "@/lib/contact-server";
import { isTicketNumber, normalizeTicketNumber } from "@/lib/contact-crypto";
import { CATEGORY_LABELS } from "@/lib/contact-validation";

/**
 * PUBLIC ticket status.
 *
 * The ticket number IS the secret — no session, no token. So this endpoint
 * deliberately exposes nothing but the tricycle: status, category and
 * timestamps. NO subject, NO message, NO email, NO staff replies.
 * A "404" is used for an unknown/malformed number so the endpoint cannot be
 * used to enumerate which references exist.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ ticketNumber: string }> },
) {
  const limited = enforceContactRateLimit(request, "statusCheck");
  if (limited) return limited;

  const { ticketNumber: raw } = await params;
  const ticketNumber = normalizeTicketNumber(raw ?? "");

  if (!isTicketNumber(ticketNumber)) {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }

  try {
    await dbConnect();
    const ticket = await ContactTicket.findOne({ ticketNumber })
      .select(
        "ticketNumber status category priority createdAt updatedAt closedAt replyCount",
      )
      .lean();

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    return NextResponse.json(
      {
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
        canAddReply: ticket.status !== "closed",
      },
      {
        headers: {
          // The ticket number is in the URL, so only its holder can request
          // it — but never let a shared cache keep it.
          "Cache-Control": "private, max-age=10, must-revalidate",
        },
      },
    );
  } catch (error) {
    console.error("[contact] Status lookup failed:", error);
    return NextResponse.json(
      { error: "Status lookup is temporarily unavailable." },
      { status: 500 },
    );
  }
}
