import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import ContactTicket from "@/models/ContactTicket";
import {
  decryptSecret,
  encryptSecret,
  hashToken,
  isTicketNumber,
  normalizeTicketNumber,
} from "@/lib/contact-crypto";
import { enforceContactRateLimit, CONTACT_MAX_REPLIES } from "@/lib/contact-server";
import { MESSAGE_MAX, MESSAGE_MIN, normalizeText, previewText } from "@/lib/contact-validation";
import { notifyStaffOfContactReply } from "@/lib/contact-email";
import User from "@/models/User";

/**
 * PUBLIC reply on an existing ticket.
 *
 * Access = ticket number + reply token (shown once at creation). The token is
 * only ever stored as a SHA-256 hash, so a database leak does not hand out
 * the ability to post into somebody else's ticket.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ ticketNumber: string }> },
) {
  const limited = enforceContactRateLimit(request, "publicReply");
  if (limited) return limited;

  const { ticketNumber: raw } = await params;
  const ticketNumber = normalizeTicketNumber(raw ?? "");
  if (!isTicketNumber(ticketNumber)) {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 16 * 1024) {
      return NextResponse.json({ error: "Reply is too large." }, { status: 413 });
    }
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const replyToken = typeof body.replyToken === "string" ? body.replyToken.trim() : "";
  if (!replyToken) {
    return NextResponse.json(
      { error: "Your reply token is required to add information to this ticket." },
      { status: 403 },
    );
  }

  const message = normalizeText(body.message);
  if (message.length < MESSAGE_MIN || message.length > MESSAGE_MAX) {
    return NextResponse.json(
      {
        error: `A reply must be between ${MESSAGE_MIN} and ${MESSAGE_MAX} characters.`,
      },
      { status: 400 },
    );
  }

  try {
    await dbConnect();

    // replyTokenHash is `select: false` — must be requested explicitly.
    const ticket = await ContactTicket.findOne({ ticketNumber }).select(
      "+replyTokenHash +replyTokenExpires",
    );
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const provided = hashToken(replyToken);
    if (provided !== ticket.replyTokenHash) {
      return NextResponse.json(
        { error: "This reply token does not match the ticket." },
        { status: 403 },
      );
    }

    // A reply token is valid for 30 days after the ticket is created. After
    // that the reporter must open a new ticket (and reference the old one).
    if (
      ticket.replyTokenExpires &&
      new Date(ticket.replyTokenExpires).getTime() < Date.now()
    ) {
      return NextResponse.json(
        { error: "This reply token has expired. Please open a new ticket." },
        { status: 410 },
      );
    }

    if (ticket.status === "closed") {
      return NextResponse.json(
        {
          error:
            "This ticket is closed. Please open a new ticket and reference the old number.",
        },
        { status: 409 },
      );
    }

    if ((ticket.replies?.length ?? 0) >= CONTACT_MAX_REPLIES) {
      return NextResponse.json(
        { error: "This reply thread is full. Please open a new ticket." },
        { status: 409 },
      );
    }

    const bodyEncrypted = encryptSecret(message);
    const saved = await ContactTicket.findOneAndUpdate(
      { _id: ticket._id, status: { $ne: "closed" } },
      {
        $push: {
          replies: {
            author: "reporter",
            bodyEncrypted,
            staff: null,
            staffName: "",
            createdAt: new Date(),
          },
          assignHistory: {
            action: "replied",
            user: null,
            userName: "reporter",
            note: "public reply",
            createdAt: new Date(),
          },
        },
        $inc: { replyCount: 1 },
      },
      { new: true },
    );

    if (!saved) {
      return NextResponse.json({ error: "Ticket was closed meanwhile." }, { status: 409 });
    }

    // Notify the assigned moderator (all staff if unassigned). Fail-soft.
    const subject = decryptSecret(saved.subjectEncrypted) ?? "(unavailable)";
    let assignedEmail: string | null = null;
    let assignedName: string | null = saved.claimedByName ?? null;
    if (saved.claimedBy) {
      const mod = await User.findById(saved.claimedBy).select("email username").lean();
      assignedEmail = mod?.email ? String(mod.email) : null;
      if (!assignedName && mod) assignedName = String(mod.username || "moderator");
    }
    void notifyStaffOfContactReply({
      ticketId: String(saved._id),
      ticketNumber: saved.ticketNumber,
      subject,
      replyBody: message,
      assignedToEmail: assignedEmail,
      assignedToName: assignedName,
    }).catch((error) =>
      console.error("[contact] Follow-up mail failed (reply stored):", error),
    );

    return NextResponse.json(
      {
        ok: true,
        ticketNumber: saved.ticketNumber,
        status: saved.status,
        replyCount: saved.replyCount,
        preview: previewText(message, 120),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("[contact] Public reply failed:", error);
    const message =
      error instanceof Error && error.message.includes("CONTACT_ENCRYPTION_KEY")
        ? "The contact system is temporarily misconfigured (encryption key missing)."
        : "Could not store your reply. Please try again.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
