import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import ContactTicket from "@/models/ContactTicket";
import {
  CONTACT_MAX_REPLIES,
  connectDb,
  getContactActor,
  unauthorized,
} from "@/lib/contact-server";
import { decryptSecret, encryptSecret } from "@/lib/contact-crypto";
import { MESSAGE_MAX, MESSAGE_MIN, normalizeText } from "@/lib/contact-validation";
import { notifyReporterOfReply } from "@/lib/contact-email";
import { canModifyTicket, type TicketAssignState } from "@/lib/contact-claim";

const ASSIGN_FIELDS = "status claimedBy claimedByName";

/**
 * Staff reply. Claim exclusivity applies:
 * - an OPEN ticket is claimed implicitly by whoever replies first;
 * - a CLAIMED ticket can only be answered by its owner;
 * - a CLOSED ticket cannot be answered.
 *
 * The reply is stored encrypted and mailed to the reporter when they left an
 * e-mail address. A mail failure never fails the API call.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getContactActor();
    if (!actor) return unauthorized();

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid ticket id" }, { status: 400 });
    }

    let rawMessage = "";
    try {
      const body = await request.json();
      rawMessage = typeof body?.message === "string" ? body.message : "";
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const message = normalizeText(rawMessage);
    if (message.length < MESSAGE_MIN || message.length > MESSAGE_MAX) {
      return NextResponse.json(
        { error: `A reply must be between ${MESSAGE_MIN} and ${MESSAGE_MAX} characters.` },
        { status: 400 },
      );
    }

    await connectDb();

    const current = (await ContactTicket.findById(id)
      .select(ASSIGN_FIELDS)
      .lean()) as TicketAssignState | null;
    if (!current) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if (current.status === "closed") {
      return NextResponse.json(
        { error: "This ticket is closed. Reopen it before answering." },
        { status: 409 },
      );
    }

    if (!canModifyTicket(current, actor)) {
      // An open ticket is claimed implicitly by the first person to answer.
      if (current.status === "open") {
        const claim = await ContactTicket.findOneAndUpdate(
          { _id: id, status: "open" },
          {
            $set: {
              status: "claimed",
              claimedBy: actor.userId,
              claimedByName: actor.userName,
              claimedAt: new Date(),
            },
            $push: {
              assignHistory: {
                action: "claimed",
                user: actor.userId,
                userName: actor.userName,
                note: "claimed by replying",
                createdAt: new Date(),
              },
            },
          },
          { new: true },
        )
          .select(ASSIGN_FIELDS)
          .lean();

        if (!claim) {
          return NextResponse.json(
            { error: "Another moderator just took this ticket." },
            { status: 409 },
          );
        }
      } else {
        return NextResponse.json(
          {
            error: current.claimedByName
              ? `This ticket is handled by ${current.claimedByName} — read-only for you.`
              : "This ticket is handled by another moderator — read-only for you.",
          },
          { status: 409 },
        );
      }
    }

    const ticket = await ContactTicket.findById(id).select(
      "replies replyCount subjectEncrypted emailEncrypted ticketNumber",
    );
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if ((ticket.replies?.length ?? 0) >= CONTACT_MAX_REPLIES) {
      return NextResponse.json(
        { error: "This reply thread is full. Close it and open a new one." },
        { status: 409 },
      );
    }

    const bodyEncrypted = encryptSecret(message);
    const updated = await ContactTicket.findOneAndUpdate(
      { _id: id, status: { $ne: "closed" } },
      {
        $push: {
          replies: {
            author: "staff",
            bodyEncrypted,
            staff: actor.userId,
            staffName: actor.userName,
            createdAt: new Date(),
          },
          assignHistory: {
            action: "replied",
            user: actor.userId,
            userName: actor.userName,
            note: "staff reply",
            createdAt: new Date(),
          },
        },
        $inc: { replyCount: 1 },
      },
      { new: true },
    );

    if (!updated) {
      return NextResponse.json({ error: "Ticket was closed meanwhile." }, { status: 409 });
    }

    // Mail the reporter when they left an address. Fail-soft: the reply is
    // already stored, the mail is only a convenience.
    const reporterEmail = ticket.emailEncrypted
      ? decryptSecret(ticket.emailEncrypted)
      : null;
    const subject = decryptSecret(ticket.subjectEncrypted) ?? "(subject unavailable)";

    let mailSent = false;
    if (reporterEmail) {
      mailSent = await notifyReporterOfReply(reporterEmail, {
        ticketNumber: updated.ticketNumber,
        category: updated.category,
        subject,
        replyBody: message,
        staffName: actor.userName,
      });
    }

    return NextResponse.json({
      ok: true,
      id,
      ticketNumber: updated.ticketNumber,
      replyCount: updated.replyCount,
      mailSent,
      hasReporterEmail: !!ticket.emailEncrypted,
      warning: !mailSent && !!ticket.emailEncrypted
        ? "Reply stored, but the notification mail failed. Check the mail log."
        : undefined,
    });
  } catch (error) {
    console.error("[contact] Staff reply failed:", error);
    const message =
      error instanceof Error && error.message.includes("CONTACT_ENCRYPTION_KEY")
        ? "Reply refused: the contact encryption key is missing/invalid."
        : "Could not store the reply.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
