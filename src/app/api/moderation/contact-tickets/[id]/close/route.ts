import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import ContactTicket from "@/models/ContactTicket";
import { connectDb, getContactActor, unauthorized } from "@/lib/contact-server";
import { canModifyTicket, type TicketAssignState } from "@/lib/contact-claim";

const ASSIGN_FIELDS = "status claimedBy claimedByName";

/**
 * Closes a ticket. Only the moderator holding the claim (or an admin after
 * releasing it) may close — closing somebody else's ticket is what the claim
 * exclusivity exists to prevent.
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

    let note = "";
    try {
      const body = await request.json();
      if (typeof body?.note === "string") note = body.note.slice(0, 500);
    } catch {
      // no body → keep the default note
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
        { error: "Ticket is already closed" },
        { status: 409 },
      );
    }

    if (!canModifyTicket(current, actor)) {
      return NextResponse.json(
        {
          error: current.claimedByName
            ? `Only ${current.claimedByName} can act on this ticket (claim it first)`
            : "This ticket is not claimed by you — claim it first",
        },
        { status: 409 },
      );
    }

    const now = new Date();
    // The condition is repeated in the filter: two concurrent closes still
    // result in exactly one transition.
    const closed = await ContactTicket.findOneAndUpdate(
      { _id: id, status: { $ne: "closed" }, claimedBy: actor.userId },
      {
        $set: { status: "closed", closedAt: now, closedBy: actor.userId },
        $push: {
          assignHistory: {
            action: "closed",
            user: actor.userId,
            userName: actor.userName,
            note: note || undefined,
            createdAt: now,
          },
        },
      },
      { new: true },
    )
      .select("ticketNumber status closedAt")
      .lean();

    if (!closed) {
      return NextResponse.json(
        { error: "Ticket state changed, please reload." },
        { status: 409 },
      );
    }

    return NextResponse.json({
      ok: true,
      id,
      ticketNumber: closed.ticketNumber,
      status: closed.status,
      closedAt: closed.closedAt ? new Date(closed.closedAt).toISOString() : now.toISOString(),
    });
  } catch (error) {
    console.error("[contact] Close failed:", error);
    return NextResponse.json({ error: "Could not close the ticket." }, { status: 500 });
  }
}
