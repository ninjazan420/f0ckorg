/**
 * Shared server-side plumbing for the contact ticket system: staff auth,
 * client identity, rate limits, encryption glue and ticket creation.
 */

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import ContactTicket, {
  type IContactTicket,
  type ContactCategory,
  type ContactReplyAuthor,
} from "@/models/ContactTicket";
import {
  decryptSecret,
  encryptSecret,
  generateReplyToken,
  generateTicketNumber,
  hashIp,
  hashToken,
} from "@/lib/contact-crypto";
import { checkRateLimit } from "@/lib/api-rate-limit";
import { priorityForCategory, truncateUserAgent } from "@/lib/contact-validation";
import type { ContactActor } from "@/lib/contact-claim";

export const CONTACT_MAX_REPLIES = 25;

/* ------------------------------------------------------------------ *
 * Auth
 * ------------------------------------------------------------------ */

export async function getContactActor(): Promise<ContactActor | null> {
  const session = await getServerSession(authOptions);
  const role = session?.user?.role;
  const userId = session?.user?.id;
  if (!userId || !role || !["moderator", "admin"].includes(role)) return null;
  return {
    userId: String(userId),
    userName: String(session?.user?.username || session?.user?.name || "moderator"),
    role,
  };
}

export function unauthorized(message = "Unauthorized"): NextResponse {
  return NextResponse.json({ error: message }, { status: 403 });
}

/* ------------------------------------------------------------------ *
 * Client identity + rate limiting
 * ------------------------------------------------------------------ */

/** First hop of x-forwarded-for. For a single reverse proxy this is the client. */
export function getClientIp(request: NextRequest): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip") || "anonymous";
}

export type RateLimitKind = "submit" | "publicReply" | "statusCheck" | "staffRead";

const RATE_LIMITS: Record<RateLimitKind, { limit: number; windowMs: number; message: string }> =
  {
    // 3 brand-new tickets per hour per IP — the strictest limit on the site.
    submit: {
      limit: 3,
      windowMs: 60 * 60 * 1000,
      message:
        "You have reached the limit of 3 contact tickets per hour. Please try again later or use the reply function on an existing ticket.",
    },
    publicReply: {
      limit: 10,
      windowMs: 60 * 60 * 1000,
      message: "Too many replies. Please wait before adding more information.",
    },
    statusCheck: {
      limit: 30,
      windowMs: 60 * 60 * 1000,
      message: "Too many status checks. Please try again later.",
    },
    staffRead: {
      limit: 240,
      windowMs: 60 * 1000,
      message: "Too many requests.",
    },
  };

/**
 * In-memory, per-process limiter (same helper the rest of the API uses).
 * Documented limitation: with several Node instances each instance keeps its
 * own counters, so the effective limit is `instances x limit`. Swap in Redis
 * before scaling out; the call signature does not change.
 */
export function enforceContactRateLimit(
  request: NextRequest,
  kind: RateLimitKind,
): NextResponse | null {
  const config = RATE_LIMITS[kind];
  const result = checkRateLimit(request, {
    limit: config.limit,
    windowMs: config.windowMs,
    keyPrefix: `contact:${kind}`,
    message: config.message,
  });
  if (result.allowed) return null;

  const retryAfter = Math.max(1, Math.ceil((result.resetTime - Date.now()) / 1000));
  return NextResponse.json(
    { error: config.message, retryAfterSeconds: retryAfter },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

/* ------------------------------------------------------------------ *
 * Creation
 * ------------------------------------------------------------------ */

export interface CreateContactTicketInput {
  category: ContactCategory;
  subject: string;
  message: string;
  email: string | null;
  request: NextRequest;
}

export interface CreateContactTicketResult {
  ticket: IContactTicket;
  /** Returned exactly once — only the sha256 is stored. */
  replyToken: string;
}

/**
 * Creates a ticket with a unique short reference. Ticket numbers are random,
 * so the (rare) collision is retried with a fresh number instead of an error.
 * Encryption is fail-closed: an unconfigured key aborts before any write.
 */
export async function createContactTicket(
  input: CreateContactTicketInput,
): Promise<CreateContactTicketResult> {
  const subjectEncrypted = encryptSecret(input.subject);
  const messageEncrypted = encryptSecret(input.message);
  const emailEncrypted = input.email ? encryptSecret(input.email) : null;
  const ipHash = hashIp(getClientIp(input.request));
  const userAgent = truncateUserAgent(input.request.headers.get("user-agent"));
  const replyToken = generateReplyToken();

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const ticketNumber = generateTicketNumber();
    try {
      const [ticket] = await ContactTicket.create([
        {
          ticketNumber,
          category: input.category,
          status: "open",
          priority: priorityForCategory(input.category),
          subjectEncrypted,
          messageEncrypted,
          emailEncrypted,
          ipHash,
          userAgent,
          replyTokenHash: hashToken(replyToken),
          replyTokenExpires: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
          replyCount: 0,
          claimedBy: null,
          claimedByName: null,
          claimedAt: null,
          assignHistory: [
            {
              action: "created",
              user: null,
              userName: "reporter",
              note: `ipHash ${ipHash.slice(0, 12)}…`,
              createdAt: new Date(),
            },
          ],
          replies: [],
        },
      ]);
      return { ticket, replyToken };
    } catch (error) {
      lastError = error;
      const isDuplicate =
        typeof error === "object" &&
        error !== null &&
        (error as { code?: number }).code === 11000 &&
        JSON.stringify(error).includes("ticketNumber");
      if (!isDuplicate) throw error;
      console.warn(
        `[contact] Ticket number ${ticketNumber} collided (attempt ${attempt + 1}) — retrying with a new number.`,
      );
    }
  }

  throw new Error(
    `Could not allocate a unique ticket number after 5 attempts: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

/* ------------------------------------------------------------------ *
 * Decryption / serialisation
 * ------------------------------------------------------------------ */

export interface DecryptedReply {
  id: string;
  author: ContactReplyAuthor;
  body: string | null;
  staffName: string | null;
  createdAt: string;
  unavailable: boolean;
}

export interface DecryptedTicket {
  id: string;
  ticketNumber: string;
  category: ContactCategory;
  status: "open" | "claimed" | "closed";
  priority: string;
  subject: string | null;
  message: string | null;
  email: string | null;
  userAgent: string;
  ipHash: string;
  createdAt: string;
  updatedAt: string;
  claimedByName: string | null;
  claimedAt: string | null;
  closedAt: string | null;
  replyCount: number;
  assignHistory: Array<{
    action: string;
    userName: string;
    note?: string;
    createdAt: string;
  }>;
  replies: DecryptedReply[];
}

/** Decrypts every content column. Never throws — unreadable = `null`. */
export function decryptContactTicket(ticket: IContactTicket): DecryptedTicket {
  const subject = decryptSecret(ticket.subjectEncrypted);
  const message = decryptSecret(ticket.messageEncrypted);
  const email = ticket.emailEncrypted
    ? decryptSecret(ticket.emailEncrypted)
    : null;

  const replies: DecryptedReply[] = (ticket.replies ?? []).map((r) => {
    const body = decryptSecret(r.bodyEncrypted);
    return {
      id: String(r._id),
      author: r.author,
      body,
      staffName: r.staffName || null,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : "",
      unavailable: body === null,
    };
  });

  return {
    id: String(ticket._id),
    ticketNumber: ticket.ticketNumber,
    category: ticket.category,
    status: ticket.status,
    priority: ticket.priority,
    subject,
    message,
    email,
    userAgent: ticket.userAgent || "",
    ipHash: ticket.ipHash || "",
    createdAt: ticket.createdAt ? new Date(ticket.createdAt).toISOString() : "",
    updatedAt: ticket.updatedAt ? new Date(ticket.updatedAt).toISOString() : "",
    claimedByName: ticket.claimedByName || null,
    claimedAt: ticket.claimedAt ? new Date(ticket.claimedAt).toISOString() : null,
    closedAt: ticket.closedAt ? new Date(ticket.closedAt).toISOString() : null,
    replyCount: ticket.replyCount ?? replies.length,
    assignHistory: (ticket.assignHistory ?? []).map((entry) => ({
      action: entry.action,
      userName: entry.userName || "",
      note: entry.note,
      createdAt: entry.createdAt ? new Date(entry.createdAt).toISOString() : "",
    })),
    replies,
  };
}

/** Fields needed to render a queue row (works for lean() and hydrated docs). */
export type ContactTicketRow = Pick<
  IContactTicket,
  | "ticketNumber"
  | "category"
  | "status"
  | "priority"
  | "subjectEncrypted"
  | "messageEncrypted"
  | "emailEncrypted"
  | "claimedBy"
  | "claimedByName"
  | "claimedAt"
  | "closedAt"
  | "replyCount"
  | "userAgent"
  | "createdAt"
  | "updatedAt"
> & { _id: unknown; replies?: unknown[] };

/** Queue-row shape: enough for triage without dumping full threads. */
export function summarizeContactTicket(
  ticket: ContactTicketRow,
  viewer: ContactActor,
): Record<string, unknown> {
  const subject = decryptSecret(ticket.subjectEncrypted) ?? "";
  const message = decryptSecret(ticket.messageEncrypted) ?? "";
  const claimerId = ticket.claimedBy ? String(ticket.claimedBy) : null;
  const canModify =
    ticket.status === "claimed" &&
    claimerId !== null &&
    claimerId === viewer.userId;

  return {
    id: String(ticket._id),
    ticketNumber: ticket.ticketNumber,
    category: ticket.category,
    status: ticket.status,
    priority: ticket.priority,
    subject: subject || null,
    preview: message ? message.slice(0, 200) : null,
    emailHint: ticket.emailEncrypted
      ? (decryptSecret(ticket.emailEncrypted) ?? "").replace(/^(.{2}).*(@.*)$/, "$1…$2")
      : null,
    hasEmail: !!ticket.emailEncrypted,
    claimedBy: claimerId,
    claimedByName: ticket.claimedByName || null,
    claimedAt: ticket.claimedAt ? new Date(ticket.claimedAt).toISOString() : null,
    closedAt: ticket.closedAt ? new Date(ticket.closedAt).toISOString() : null,
    replyCount: ticket.replyCount ?? (ticket.replies?.length ?? 0),
    userAgent: ticket.userAgent || "",
    createdAt: ticket.createdAt ? new Date(ticket.createdAt).toISOString() : "",
    updatedAt: ticket.updatedAt ? new Date(ticket.updatedAt).toISOString() : "",
    canModify,
    isMine: claimerId === viewer.userId,
    handledBy: ticket.claimedByName || null,
  };
}

export async function connectDb(): Promise<void> {
  await dbConnect();
}
