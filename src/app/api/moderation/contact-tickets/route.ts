import { NextRequest, NextResponse } from "next/server";
import ContactTicket from "@/models/ContactTicket";
import {
  connectDb,
  enforceContactRateLimit,
  getContactActor,
  summarizeContactTicket,
  type ContactTicketRow,
  unauthorized,
} from "@/lib/contact-server";
import { CONTACT_CATEGORIES } from "@/models/ContactTicket";

const STATUSES = ["open", "claimed", "closed"] as const;
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

/**
 * Staff queue for contact tickets. Filters: status, priority, category,
 * `mine` (only tickets I claimed) and `unclaimed` (nobody took them yet).
 */
export async function GET(request: NextRequest) {
  const limited = enforceContactRateLimit(request, "staffRead");
  if (limited) return limited;

  try {
    const actor = await getContactActor();
    if (!actor) return unauthorized();

    await connectDb();

    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const priority = url.searchParams.get("priority");
    const category = url.searchParams.get("category");
    const mine = url.searchParams.get("mine") === "true";
    const unclaimed = url.searchParams.get("unclaimed") === "true";

    const filter: Record<string, unknown> = {};
    if (status && (STATUSES as readonly string[]).includes(status)) {
      filter.status = status;
    }
    if (priority && (PRIORITIES as readonly string[]).includes(priority)) {
      filter.priority = priority;
    }
    if (category && (CONTACT_CATEGORIES as readonly string[]).includes(category)) {
      filter.category = category;
    }
    if (mine) filter.claimedBy = actor.userId;
    if (unclaimed) filter.status = "open";

    const limitParam = Number(url.searchParams.get("limit") ?? "60");
    const limit = Math.min(Math.max(Number.isFinite(limitParam) ? limitParam : 60, 1), 200);

    // Priority is a string enum — a plain sort would order
    // "urgent" > "normal" > "low" > "high" alphabetically and bury DMCA
    // tickets at the bottom. Aggregate to rank them explicitly.
    const [tickets, counts] = await Promise.all([
      ContactTicket.aggregate([
        { $match: filter },
        {
          $addFields: {
            priorityRank: {
              $switch: {
                branches: [
                  { case: { $eq: ["$priority", "urgent"] }, then: 0 },
                  { case: { $eq: ["$priority", "high"] }, then: 1 },
                  { case: { $eq: ["$priority", "normal"] }, then: 2 },
                ],
                default: 3,
              },
            },
          },
        },
        { $sort: { priorityRank: 1, createdAt: -1 } },
        { $limit: limit },
        { $project: { replyTokenHash: 0 } },
      ]),
      ContactTicket.aggregate<{ _id: string; count: number }>([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    // Previews are decrypted in-process; no plaintext ever touches the DB.
    const rows = (tickets as unknown as ContactTicketRow[]).map((t) =>
      summarizeContactTicket(t, actor),
    );

    const open = counts.find((c) => c._id === "open")?.count ?? 0;
    const claimed = counts.find((c) => c._id === "claimed")?.count ?? 0;
    const closed = counts.find((c) => c._id === "closed")?.count ?? 0;

    return NextResponse.json({
      tickets: rows,
      counts: { open, claimed, closed, total: open + claimed + closed },
      filters: {
        availableStatuses: [...STATUSES],
        availablePriorities: [...PRIORITIES],
        availableCategories: [...CONTACT_CATEGORIES],
      },
    });
  } catch (error) {
    console.error("[contact] Ticket list failed:", error);
    return NextResponse.json(
      { error: "Could not load contact tickets." },
      { status: 500 },
    );
  }
}
