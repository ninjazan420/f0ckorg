import mongoose from "mongoose";

export const CONTACT_CATEGORIES = [
  "general",
  "bug",
  "abuse",
  "dmca",
  "appeal",
  "other",
] as const;

export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

export type ContactTicketStatus = "open" | "claimed" | "closed";

export type ContactPriority = "low" | "normal" | "high" | "urgent";

export type ContactReplyAuthor = "reporter" | "staff";

export interface IContactReply {
  _id: mongoose.Types.ObjectId;
  author: ContactReplyAuthor;
  /** AES-256-GCM payload — never plaintext. */
  bodyEncrypted: string;
  staff?: mongoose.Types.ObjectId | null;
  staffName?: string;
  createdAt: Date;
}

export interface IContactAssignEntry {
  _id: mongoose.Types.ObjectId;
  action: "created" | "claimed" | "replied" | "released" | "closed";
  user?: mongoose.Types.ObjectId | null;
  userName: string;
  note?: string;
  createdAt: Date;
}

export interface IContactTicket {
  _id: mongoose.Types.ObjectId;
  /** Public short reference, e.g. F0CK-7F3K9Q. Doubles as the secret. */
  ticketNumber: string;
  category: ContactCategory;
  status: ContactTicketStatus;
  priority: ContactPriority;

  /** All content columns hold `v1:<iv>:<tag>:<ciphertext>` payloads. */
  subjectEncrypted: string;
  messageEncrypted: string;
  emailEncrypted: string | null;

  /** sha256(salt + ip). Plaintext IPs are never stored. */
  ipHash: string;
  userAgent: string;

  claimedBy: mongoose.Types.ObjectId | null;
  claimedByName: string | null;
  claimedAt: Date | null;
  closedAt: Date | null;
  closedBy: mongoose.Types.ObjectId | null;

  /** Only the sha256 of the reply token is stored. */
  replyTokenHash: string;
  replyTokenExpires: Date;
  replyCount: number;

  replies: IContactReply[];
  assignHistory: IContactAssignEntry[];

  createdAt: Date;
  updatedAt: Date;
}

const contactReplySchema = new mongoose.Schema<IContactReply>(
  {
    author: {
      type: String,
      enum: ["reporter", "staff"],
      required: true,
    },
    bodyEncrypted: { type: String, required: true },
    staff: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    staffName: { type: String, default: "" },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const contactAssignSchema = new mongoose.Schema<IContactAssignEntry>(
  {
    action: {
      type: String,
      enum: ["created", "claimed", "replied", "released", "closed"],
      required: true,
    },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    userName: { type: String, default: "" },
    note: { type: String, default: "", maxlength: 500 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const contactTicketSchema = new mongoose.Schema<IContactTicket>(
  {
    ticketNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      index: true,
    },
    category: {
      type: String,
      enum: [...CONTACT_CATEGORIES],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["open", "claimed", "closed"],
      default: "open",
      index: true,
    },
    priority: {
      type: String,
      enum: ["low", "normal", "high", "urgent"],
      default: "normal",
      index: true,
    },

    subjectEncrypted: { type: String, required: true },
    messageEncrypted: { type: String, required: true },
    emailEncrypted: { type: String, default: null },

    ipHash: { type: String, default: "", index: true },
    userAgent: { type: String, default: "", maxlength: 200 },

    claimedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    claimedByName: { type: String, default: null },
    claimedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },

    replyTokenHash: { type: String, required: true, select: false },
    replyTokenExpires: { type: Date, required: true, select: false },
    replyCount: { type: Number, default: 0 },

    replies: { type: [contactReplySchema], default: [] },
    assignHistory: { type: [contactAssignSchema], default: [] },
  },
  {
    timestamps: true,
    // Replies are capped so a ticket can't grow unbounded; the public reply
    // endpoint enforces the same ceiling before pushing.
    // (kept as a comment for the route-level limit)
  },
);

/** Queue view: what is oldest / most urgent first. */
contactTicketSchema.index({ status: 1, priority: 1, createdAt: 1 });
/** "My tickets" and per-IP abuse lookups. */
contactTicketSchema.index({ claimedBy: 1, status: 1, createdAt: -1 });
contactTicketSchema.index({ createdAt: -1 });

/**
 * Replies are EMBEDDED subdocuments, not a separate collection:
 *
 * - They are only ever read together with the parent ticket (staff detail
 *   view, public status count) — no query needs them without the parent.
 * - Claim exclusivity, reply counters and status transitions must be atomic
 *   with the new reply; a separate collection turns one correct write into a
 *   two-step saga that can half-apply.
 * - The volume is bounded (see CONTACT_MAX_REPLIES) and the document stays
 *   far below Mongo's 16MB limit.
 *
 * If reply threads ever become long-lived, multi-party conversations, move
 * them to their own collection and keep `replyCount` denormalised here.
 */
contactTicketSchema.set("toJSON", {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  transform(_doc: any, ret: any) {
    ret.id = ret._id?.toString?.();
    ret._id = undefined;
    ret.__v = undefined;
    // Defence in depth: the token hash must never leave the server.
    ret.replyTokenHash = undefined;
    return ret;
  },
});

/** Staff-only, populated display values (never persisted as plaintext). */
export function contactTicketDisplay(ticket: {
  claimedByName?: string | null;
  ticketNumber: string;
}): string {
  return ticket.claimedByName
    ? `${ticket.ticketNumber} · handled by ${ticket.claimedByName}`
    : `${ticket.ticketNumber} · unassigned`;
}

const ContactTicket =
  mongoose.models.ContactTicket ||
  mongoose.model<IContactTicket>("ContactTicket", contactTicketSchema);

export default ContactTicket;
