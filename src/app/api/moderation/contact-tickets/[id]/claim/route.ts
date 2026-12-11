import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import ContactTicket from "@/models/ContactTicket";
import { connectDb, getContactActor, unauthorized } from "@/lib/contact-server";
import { claimContactTicket, type TicketAssignState } from "@/lib/contact-claim";

const ASSIGN_FIELDS = "status claimedBy claimedByName";

function toAssignState(
  doc: {
    _id?: unknown;
    status?: string;
    claimedBy?: unknown;
    claimedByName?: string | null;
  } | null,
): TicketAssignState | null {
  if (!doc || !doc.status) return null;
  return {
    _id: doc._id ?? null,
    status: doc.status as TicketAssignState["status"],
    claimedBy: doc.claimedBy ?? null,
    claimedByName: doc.claimedByName ?? null,
  };
}

/**
 * Atomic claim. `status: "open"` is part of the UPDATE filter, so two
 * moderators clicking at the same second produce exactly one winner; the
 * loser is told who took it (HTTP 409).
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
    const now = new Date();

    const outcome = await claimContactTicket(id, actor, {
      atomicClaim: async (ticketId, who) =>
        toAssignState(
          await ContactTicket.findOneAndUpdate(
            { _id: ticketId, status: "open" },
            {
              $set: {
                status: "claimed",
                claimedBy: who.userId,
                claimedByName: who.userName,
                claimedAt: now,
              },
              $push: {
                assignHistory: {
                  action: "claimed",
                  user: who.userId,
                  userName: who.userName,
                  createdAt: now,
                },
              },
            },
            { new: true },
          )
            .select(ASSIGN_FIELDS)
            .lean(),
        ),
      findById: async (ticketId) =>
        toAssignState(
          await ContactTicket.findById(ticketId).select(ASSIGN_FIELDS).lean(),
        ),
    });

    if (outcome.kind === "not-found") {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if (outcome.kind === "conflict") {
      return NextResponse.json(
        {
          error: outcome.error,
          claimedByName: outcome.ticket?.claimedByName ?? null,
          status: outcome.ticket?.status ?? null,
        },
        { status: 409 },
      );
    }

    return NextResponse.json({
      ok: true,
      id,
      status: "claimed",
      claimedByName: actor.userName,
      claimedAt: now.toISOString(),
      message: outcome.wasAlreadyYours
        ? "You already hold this ticket."
        : "Ticket claimed. Other moderators can now only read it.",
    });
  } catch (error) {
    console.error("[contact] Claim failed:", error);
    return NextResponse.json({ error: "Could not claim the ticket." }, { status: 500 });
  }
}
