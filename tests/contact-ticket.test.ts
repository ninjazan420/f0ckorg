import { describe, it, expect } from "vitest";
import {
  canModifyTicket,
  canReleaseTicket,
  claimContactTicket,
  type ContactActor,
  type TicketAssignState,
} from "@/lib/contact-claim";
import {
  isFillTimePlausible,
  isHoneypotClean,
  normalizeText,
  previewText,
  priorityForCategory,
  truncateUserAgent,
  validateContactInput,
} from "@/lib/contact-validation";
import { CATEGORY_LABELS, CONTACT_CATEGORIES } from "@/lib/contact-validation";

const modA: ContactActor = { userId: "1", userName: "alice", role: "moderator" };
const modB: ContactActor = { userId: "2", userName: "bob", role: "moderator" };
const admin: ContactActor = { userId: "3", userName: "root", role: "admin" };

interface FakeDoc extends TicketAssignState {
  id: string;
  assignEvents: string[];
}

function makeTicket(overrides: Partial<FakeDoc> = {}): FakeDoc {
  return {
    id: "t1",
    _id: "t1",
    status: "open",
    claimedBy: null,
    claimedByName: null,
    assignEvents: [],
    ...overrides,
  };
}

/** Simulates MongoDB: one store, conditional updates only. */
function makeStore(ticket: FakeDoc) {
  return {
    ticket,
    atomicClaim: async (id: string, actor: ContactActor) => {
      const doc = ticket;
      if (doc.id !== id || doc.status !== "open") return null; // the update filter
      doc.status = "claimed";
      doc.claimedBy = actor.userId;
      doc.claimedByName = actor.userName;
      doc.assignEvents.push(`claimed:${actor.userName}`);
      return doc;
    },
    findById: async (id: string) => (ticket.id === id ? ticket : null),
  };
}

describe("contact claim race", () => {
  it("gives the ticket to exactly one of two simultaneous claims", async () => {
    const store = makeStore(makeTicket());

    const [first, second] = await Promise.all([
      claimContactTicket("t1", modA, store),
      claimContactTicket("t1", modB, store),
    ]);

    const winners = [first, second].filter((r) => r.kind === "claimed");
    const losers = [first, second].filter((r) => r.kind === "conflict");

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0].kind === "conflict" && losers[0].error).toContain("alice");
    expect(store.ticket.claimedByName).toBe("alice");
    expect(store.ticket.assignEvents).toEqual(["claimed:alice"]);
  });

  it("is idempotent when the same moderator claims twice", async () => {
    const store = makeStore(makeTicket());
    await claimContactTicket("t1", modA, store);
    const again = await claimContactTicket("t1", modA, store);

    expect(again.kind).toBe("claimed");
    expect(again.kind === "claimed" && again.wasAlreadyYours).toBe(true);
  });

  it("refuses to claim a closed ticket", async () => {
    const store = makeStore(makeTicket({ status: "closed" }));
    const result = await claimContactTicket("t1", modA, store);
    expect(result.kind).toBe("conflict");
    expect(result.kind === "conflict" && result.error).toBe("Ticket is closed");
  });

  it("reports a missing ticket as not found", async () => {
    const store = makeStore(makeTicket());
    const result = await claimContactTicket("does-not-exist", modA, store);
    expect(result.kind).toBe("not-found");
  });
});

describe("claim exclusivity", () => {
  const open = makeTicket();
  const mine = makeTicket({ status: "claimed", claimedBy: "1", claimedByName: "alice" });
  const theirs = makeTicket({ status: "claimed", claimedBy: "2", claimedByName: "bob" });
  const closed = makeTicket({ status: "closed", claimedBy: "2", claimedByName: "bob" });

  it("keeps other moderators read-only", () => {
    expect(canModifyTicket(open, modB)).toBe(false); // must claim first
    expect(canModifyTicket(theirs, modA)).toBe(false);
    expect(canModifyTicket(closed, modB)).toBe(false);
  });

  it("lets the claimer write", () => {
    expect(canModifyTicket(mine, modA)).toBe(true);
    expect(canModifyTicket(theirs, modB)).toBe(true);
  });

  it("keeps admins out of a claimed ticket — release is the escape hatch", () => {
    expect(canModifyTicket(theirs, admin)).toBe(false);
    expect(canReleaseTicket(theirs, admin)).toBe(true);
    expect(canReleaseTicket(theirs, modB)).toBe(false);
    expect(canReleaseTicket(closed, admin)).toBe(true); // guard for closed lives in the route
  });
});

describe("contact input validation", () => {
  const valid = {
    category: "dmca",
    subject: "Please remove my copyrighted video",
    message: "The file at /post/123 is my work and I want it taken down.",
  };

  it("accepts a valid submission without an e-mail", () => {
    const result = validateContactInput(valid);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.email).toBeNull();
  });

  it("accepts a valid e-mail", () => {
    const result = validateContactInput({ ...valid, email: " reporter@example.org " });
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.email).toBe("reporter@example.org");
  });

  it("rejects an unknown category, short subject, short message", () => {
    expect(validateContactInput({ ...valid, category: "nope" }).ok).toBe(false);
    expect(validateContactInput({ ...valid, subject: "hi" }).ok).toBe(false);
    expect(validateContactInput({ ...valid, message: "too short" }).ok).toBe(false);
  });

  it("rejects an invalid e-mail instead of silently dropping it", () => {
    const result = validateContactInput({ ...valid, email: "not-an-email" });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.field).toBe("email");
  });

  it("rejects CRLF injection attempts in the e-mail", () => {
    const result = validateContactInput({ ...valid, email: "a@b.co\nBcc: evil@example.com" });
    expect(result.ok).toBe(false);
  });

  it("normalizes CRLF to LF and trims the message", () => {
    const result = validateContactInput({
      ...valid,
      message: "  this message is long enough to pass the minimum\r\nand keeps its line break\r\n",
    });
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.message).toBe(
      "this message is long enough to pass the minimum\nand keeps its line break",
    );
    expect(normalizeText(undefined)).toBe("");
  });
});

describe("spam protection helpers", () => {
  it("treats a filled honeypot as spam", () => {
    expect(isHoneypotClean({ website: "" })).toBe(true);
    expect(isHoneypotClean({ website: "http://spam.example" })).toBe(false);
    expect(isHoneypotClean({})).toBe(true);
    expect(isHoneypotClean(null)).toBe(true);
  });

  it("rejects submissions that were filled impossibly fast", () => {
    const now = 1_000_000;
    expect(isFillTimePlausible(now - 50, now)).toBe(false);
    expect(isFillTimePlausible(now - 60_000, now)).toBe(true);
    // Broken/absent clocks must not block real users.
    expect(isFillTimePlausible(undefined, now)).toBe(true);
    expect(isFillTimePlausible("nonsense", now)).toBe(true);
    expect(isFillTimePlausible(0, now)).toBe(true);
    expect(isFillTimePlausible(now + 9_999, now)).toBe(true);
  });

  it("truncates user agents", () => {
    expect(truncateUserAgent(null)).toBe("");
    expect(truncateUserAgent("Mozilla/5.0 (X11)").length).toBeLessThanOrEqual(200);
    expect(truncateUserAgent("a".repeat(500)).length).toBe(200);
  });

  it("builds single-line previews for mails", () => {
    expect(previewText("line one\nline two")).toBe("line one line two");
    expect(previewText("x".repeat(300), 10)).toHaveLength(10);
    expect(previewText("x".repeat(300), 10)).toBe("xxxxxxxxx…");
  });
});

describe("categories and priorities", () => {
  it("covers every category with a label", () => {
    for (const category of CONTACT_CATEGORIES) {
      expect(CATEGORY_LABELS[category]).toBeTruthy();
    }
  });

  it("prioritises legal and abuse tickets", () => {
    expect(priorityForCategory("dmca")).toBe("high");
    expect(priorityForCategory("abuse")).toBe("high");
    expect(priorityForCategory("general")).toBe("normal");
    expect(priorityForCategory("bug")).toBe("normal");
    expect(priorityForCategory("appeal")).toBe("normal");
    expect(priorityForCategory("other")).toBe("normal");
  });
});
