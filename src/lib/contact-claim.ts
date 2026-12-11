/**
 * Claim exclusivity for contact tickets.
 *
 * Every write path (staff reply, close, release) goes through these pure
 * functions; the route only supplies the DB accessors. That keeps the
 * race-critical logic unit-testable without a live MongoDB.
 *
 * Model:
 * - Claiming is a SINGLE conditional update (`status: "open"` → `"claimed"`).
 *   Two moderators clicking at the same time means exactly one document
 *   matches; the loser gets 409 with the current owner's name.
 * - Whoever holds the ticket has write access. Other moderators/admins are
 *   READ-ONLY — that is the whole point of claiming (no duplicate answers).
 * - An admin can `release` a ticket to break a deadlock (mod offline). The
 *   release is written to `assignHistory` so the handover stays auditable.
 */

export interface ContactActor {
  userId: string;
  userName: string;
  role: string;
}

export interface TicketAssignState {
  _id: unknown;
  status: "open" | "claimed" | "closed";
  claimedBy?: unknown;
  claimedByName?: string | null;
}

export interface ClaimDeps {
  /** Conditional atomic claim. Must return the updated doc or null. */
  atomicClaim: (
    ticketId: string,
    actor: ContactActor,
  ) => Promise<TicketAssignState | null>;
  /** Re-read after a lost race, to report the current owner. */
  findById: (ticketId: string) => Promise<TicketAssignState | null>;
}

export type ClaimOutcome =
  | { kind: "claimed"; ticket: TicketAssignState; wasAlreadyYours: boolean }
  | { kind: "conflict"; ticket: TicketAssignState | null; error: string }
  | { kind: "not-found" };

function sameId(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined) {
    return false;
  }
  return String(a) === String(b);
}

/** True when the actor may mutate (reply/close) this ticket. */
export function canModifyTicket(
  ticket: TicketAssignState,
  actor: ContactActor,
): boolean {
  if (ticket.status === "closed") return false;
  if (!ticket.claimedBy) return false; // unclaimed → must be claimed first
  return sameId(ticket.claimedBy, actor.userId);
}

/** Only admins may un-stick a claimed ticket; mods cannot steal it back. */
export function canReleaseTicket(
  _ticket: TicketAssignState,
  actor: ContactActor,
): boolean {
  return actor.role === "admin";
}

/**
 * Atomically claims a ticket. Never throws — the caller maps the outcome.
 */
export async function claimContactTicket(
  ticketId: string,
  actor: ContactActor,
  deps: ClaimDeps,
): Promise<ClaimOutcome> {
  const claimed = await deps.atomicClaim(ticketId, actor);
  if (claimed) {
    return { kind: "claimed", ticket: claimed, wasAlreadyYours: false };
  }

  // Lost the race or the ticket moved on. Re-read to explain why.
  const current = await deps.findById(ticketId);
  if (!current) return { kind: "not-found" };

  if (current.status === "closed") {
    return { kind: "conflict", ticket: current, error: "Ticket is closed" };
  }

  if (current.status === "claimed") {
    if (sameId(current.claimedBy, actor.userId)) {
      // Idempotent: same moderator retrying after a flaky network.
      return { kind: "claimed", ticket: current, wasAlreadyYours: true };
    }
    return {
      kind: "conflict",
      ticket: current,
      error: current.claimedByName
        ? `Already being handled by ${current.claimedByName}`
        : "Already being handled by another moderator",
    };
  }

  // Still open but the update failed (e.g. deleted between reads).
  return {
    kind: "conflict",
    ticket: current,
    error: "Could not claim this ticket, please retry",
  };
}
