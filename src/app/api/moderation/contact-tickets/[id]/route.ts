import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import ContactTicket from "@/models/ContactTicket";
import {
  connectDb,
  decryptContactTicket,
  getContactActor,
  unauthorized,
} from "@/lib/contact-server";

/**
 * Staff detail for one ticket: decrypted subject, message, e-mail (if given),
 * full reply thread and the assignment audit trail.
 *
 * Read-only for everybody with a staff session — including moderators the
 * ticket is NOT assigned to. Claiming is what unlocks writes.
 */
export async function GET(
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
    const ticket = await ContactTicket.findById(id);
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const detail = decryptContactTicket(ticket);
    const claimerId = ticket.claimedBy ? String(ticket.claimedBy) : null;

    return NextResponse.json({
      ticket: {
        ...detail,
        claimedBy: claimerId,
        canModify:
          ticket.status === "claimed" && !!claimerId && claimerId === actor.userId,
        canRelease: actor.role === "admin" && !!claimerId && ticket.status !== "closed",
        viewerRole: actor.role,
      },
    });
  } catch (error) {
    console.error("[contact] Ticket detail failed:", error);
    return NextResponse.json(
      { error: "Could not load the ticket." },
      { status: 500 },
    );
  }
}
