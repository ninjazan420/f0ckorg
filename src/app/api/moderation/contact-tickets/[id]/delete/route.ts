import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import ContactTicket from "@/models/ContactTicket";
import { connectDb, getContactActor, unauthorized } from "@/lib/contact-server";

/**
 * Hard delete for a contact ticket. Admin-only.
 *
 * Audit trail: deliberately NOT `ModLog` — its `targetType` enum is
 * ("comment" | "post" | "user" | "tag") and `targetId` uses `refPath`, so a
 * "contact" entry would break populate. The deletion is written to the server
 * log with actor, ticket number and timestamp instead. If you extend ModLog,
 * add the "contact" kind *and* an exception in the populate call sites.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getContactActor();
    if (!actor) return unauthorized();

    if (actor.role !== "admin") {
      return unauthorized("Only admins can delete contact tickets.");
    }

    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid ticket id" }, { status: 400 });
    }

    await connectDb();
    const ticket = await ContactTicket.findById(id).select("ticketNumber");
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    await ContactTicket.deleteOne({ _id: id });

    console.warn(
      `[contact][audit] Contact ticket ${ticket.ticketNumber} (${id}) DELETED by admin ${actor.userName} (${actor.userId}) at ${new Date().toISOString()}`,
    );

    return NextResponse.json({ ok: true, id, ticketNumber: ticket.ticketNumber });
  } catch (error) {
    console.error("[contact] Ticket delete failed:", error);
    return NextResponse.json({ error: "Could not delete the ticket." }, { status: 500 });
  }
}
