import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import ContactTicket from "@/models/ContactTicket";
import { connectDb, getContactActor, unauthorized } from "@/lib/contact-server";
import { canReleaseTicket, type TicketAssignState } from "@/lib/contact-claim";

const ASSIGN_FIELDS = "status claimedBy claimedByName claimedAt";

/**
 * Admin-only escape hatch: returns a claimed ticket to the queue.
 *
 * Claim exclusivity is intentional (nobody else may answer a claimed
 * ticket), but a moderator on holiday must not be able to freeze a DMCA
 * request forever. Releasing is the audited alternative to letting admins
 * silently overwrite another moderator's work.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getContactActor();
    if (!actor) return unauthorized();

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid ticket id" }, { status: 400 });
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
        { error: "Closed tickets stay closed. Open a new one if needed." },
        { status: 409 },
      );
    }

    if (!canReleaseTicket(current, actor)) {
      return NextResponse.json(
        { error: "Only an admin can release a claimed ticket." },
        { status: 403 },
      );
    }

    if (!current.claimedBy) {
      return NextResponse.json({ error: "Ticket is not claimed." }, { status: 409 });
    }

    const now = new Date();
    const released = await ContactTicket.findOneAndUpdate(
      { _id: id, status: "claimed" },
      {
        $set: {
          status: "open",
          claimedBy: null,
          claimedByName: null,
          claimedAt: null,
        },
        $push: {
          assignHistory: {
            action: "released",
            user: actor.userId,
            userName: actor.userName,
            note: current.claimedByName
              ? `released from ${current.claimedByName}`
              : "released",
            createdAt: now,
          },
        },
      },
      { new: true },
    )
      .select("ticketNumber status")
      .lean();

    if (!released) {
      return NextResponse.json(
        { error: "Ticket state changed, please reload." },
        { status: 409 },
      );
    }

    return NextResponse.json({
      ok: true,
      id,
      ticketNumber: released.ticketNumber,
      status: released.status,
      releasedBy: actor.userName,
    });
  } catch (error) {
    console.error("[contact] Release failed:", error);
    return NextResponse.json({ error: "Could not release the ticket." }, { status: 500 });
  }
}
