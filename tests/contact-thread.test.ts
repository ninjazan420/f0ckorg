import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  ticket: null as any,
  detail: null as any,
}));

vi.mock("@/lib/db/mongodb", () => ({
  default: vi.fn(async () => undefined),
}));
vi.mock("@/models/ContactTicket", () => ({
  default: {
    findOne: vi.fn(() => ({
      select: () => state.ticket,
    })),
  },
}));
vi.mock("@/lib/contact-server", () => ({
  CONTACT_MAX_REPLIES: 25,
  enforceContactRateLimit: vi.fn(() => null),
  decryptContactTicket: vi.fn(() => state.detail),
}));

import { GET } from "@/app/api/contact/[ticketNumber]/route";
import { hashToken } from "@/lib/contact-crypto";

const TOKEN = "fkr_test_token";
const TICKET_NUMBER = "F0CK-7F3K9Q";

function makeRequest(token?: string) {
  return new NextRequest(`https://f0ck.org/api/contact/${TICKET_NUMBER}`, {
    headers: token ? { "x-contact-token": token } : {},
  });
}

describe("GET /api/contact/[ticketNumber] public status + private thread", () => {
  beforeEach(() => {
    state.ticket = {
      ticketNumber: TICKET_NUMBER,
      status: "open",
      category: "general",
      priority: "normal",
      createdAt: new Date("2026-12-24T10:00:00Z"),
      updatedAt: new Date("2026-12-24T10:00:00Z"),
      closedAt: null,
      replyCount: 1,
      replies: [{ _id: "r1" }],
      replyTokenHash: hashToken(TOKEN),
      replyTokenExpires: new Date(Date.now() + 60_000),
    };
    state.detail = {
      subject: "Secret subject",
      message: "My original private message",
      replies: [
        {
          id: "r1",
          author: "staff",
          body: "Staff answer",
          staffName: "Mod",
          createdAt: "2026-12-24T11:00:00.000Z",
          unavailable: false,
        },
      ],
    };
  });

  it("returns only status metadata without the reply token", async () => {
    const res = await GET(makeRequest(), {
      params: Promise.resolve({ ticketNumber: TICKET_NUMBER }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      ticketNumber: TICKET_NUMBER,
      status: "open",
      replyCount: 1,
      canAddReply: true,
    });
    expect(body.thread).toBeUndefined();
    expect(body.subject).toBeUndefined();
    expect(body.message).toBeUndefined();
    expect(body.replies).toBeUndefined();
  });

  it("returns the full thread with a valid reply token", async () => {
    const res = await GET(makeRequest(TOKEN), {
      params: Promise.resolve({ ticketNumber: TICKET_NUMBER }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.thread.subject).toBe("Secret subject");
    expect(body.thread.message).toBe("My original private message");
    expect(body.thread.replies).toEqual(state.detail.replies);
  });

  it("rejects a wrong reply token with 403", async () => {
    const res = await GET(makeRequest("fkr_wrong"), {
      params: Promise.resolve({ ticketNumber: TICKET_NUMBER }),
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.thread).toBeUndefined();
  });

  it("rejects an expired reply token with 410", async () => {
    state.ticket.replyTokenExpires = new Date(Date.now() - 60_000);
    const res = await GET(makeRequest(TOKEN), {
      params: Promise.resolve({ ticketNumber: TICKET_NUMBER }),
    });
    expect(res.status).toBe(410);
  });

  it("returns 404 for malformed or unknown tickets", async () => {
    const bad = await GET(makeRequest(), {
      params: Promise.resolve({ ticketNumber: "nope" }),
    });
    expect(bad.status).toBe(404);

    state.ticket = null;
    const missing = await GET(makeRequest(), {
      params: Promise.resolve({ ticketNumber: TICKET_NUMBER }),
    });
    expect(missing.status).toBe(404);
  });
});
