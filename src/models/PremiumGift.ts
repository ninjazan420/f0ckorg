import mongoose from "mongoose";

export type PremiumGiftStatus = "active" | "redeemed" | "failed";

export interface IPremiumGift extends mongoose.Document {
  /** How this gift was funded. */
  source: "points" | "stripe" | "monero";
  /** Points gifts: username (direct) or link (claimable). Paid gifts are direct. */
  mode: "username" | "link";
  status: PremiumGiftStatus;

  /** Points gifts: SHA-256 lookup hash + encrypted token for creator re-display. */
  tokenHash?: string | null;
  tokenEncrypted?: string | null;
  /** Points gift request key (idempotent retries return the same gift). */
  idempotencyKey?: string | null;
  failureReason?: string | null;

  /** Number of Premium days (points gifts). 0 for plan-based paid gifts. */
  days: number;
  /** Paid plan id (monthly/quarterly/halfyearly/yearly) when source is paid. */
  plan?: string | null;
  pointsCost: number;
  amountUsd?: number | null;
  currency?: string | null;
  paymentProvider?: "points" | "stripe" | "monero" | null;
  /** Unique external payment reference (Stripe session id or Monero payment id). */
  paymentRef?: string | null;

  createdBy: mongoose.Types.ObjectId;
  createdByName: string;

  recipientId?: mongoose.Types.ObjectId | null;
  recipientName?: string | null;
  redeemedBy?: mongoose.Types.ObjectId | null;
  redeemedByName?: string | null;
  redeemedAt?: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

const premiumGiftSchema = new mongoose.Schema<IPremiumGift>(
  {
    source: {
      type: String,
      enum: ["points", "stripe", "monero"],
      required: true,
      index: true,
    },
    mode: {
      type: String,
      enum: ["username", "link"],
      required: true,
      default: "username",
    },
    status: {
      type: String,
      enum: ["active", "redeemed", "failed"],
      default: "active",
      index: true,
    },
    tokenHash: { type: String, select: false },
    tokenEncrypted: { type: String, select: false },
    idempotencyKey: { type: String },
    failureReason: { type: String, default: null, maxlength: 200 },
    days: { type: Number, default: 0, min: 0, max: 3650 },
    plan: { type: String, default: null },
    pointsCost: { type: Number, default: 0, min: 0 },
    amountUsd: { type: Number, default: null, min: 0 },
    currency: { type: String, default: null },
    paymentProvider: {
      type: String,
      enum: ["points", "stripe", "monero", null],
      default: "points",
    },
    paymentRef: { type: String },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    createdByName: { type: String, required: true, maxlength: 50 },
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    recipientName: { type: String, default: null, maxlength: 50 },
    redeemedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    redeemedByName: { type: String, default: null, maxlength: 50 },
    redeemedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Partial unique indexes (only documents that actually carry the string
// field participate), so paid/direct gifts with no token or request key can
// never collide on null.
premiumGiftSchema.index(
  { tokenHash: 1 },
  {
    unique: true,
    partialFilterExpression: { tokenHash: { $type: "string" } },
    name: "premium_gift_token_unique",
  },
);
premiumGiftSchema.index(
  { paymentRef: 1 },
  {
    unique: true,
    partialFilterExpression: { paymentRef: { $type: "string" } },
    name: "premium_gift_payment_ref_unique",
  },
);
premiumGiftSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
    name: "premium_gift_idempotency_unique",
  },
);
premiumGiftSchema.index({ createdBy: 1, createdAt: -1 }, { name: "premium_gift_creator_recent" });
premiumGiftSchema.index({ status: 1, createdAt: -1 }, { name: "premium_gift_status_recent" });

premiumGiftSchema.set("toJSON", {
  transform(_doc: any, ret: any) {
    ret.id = ret._id?.toString?.();
    ret._id = undefined;
    ret.__v = undefined;
    ret.tokenHash = undefined;
    ret.tokenEncrypted = undefined;
    return ret;
  },
});

const PremiumGift =
  mongoose.models.PremiumGift ||
  mongoose.model<IPremiumGift>("PremiumGift", premiumGiftSchema);

export default PremiumGift;
