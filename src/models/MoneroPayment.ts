import mongoose from "mongoose";
import type { MoneroPlanId } from "@/lib/monero";

export type MoneroPaymentStatus = "pending" | "confirmed" | "rejected" | "expired";
export type MoneroRateSource = "live" | "manual" | "default";

/**
 * One Monero payment ticket.
 *
 * Created when a user presses "I have sent the payment" on the Premium page.
 * It freezes the XMR amount the user was shown, so a moving rate cannot make
 * the operator under- or over-charge after the fact.
 *
 * Confirming a ticket is an admin/mod action and is the only thing that grants
 * Premium through this path.
 */
export interface IMoneroPayment extends mongoose.Document {
  userId: mongoose.Types.ObjectId;
  /** Denormalised so the admin list needs no join and stays fast. */
  username: string;
  plan: MoneroPlanId;
  /** True when this ticket buys Premium for another account (paid gift). */
  isGift?: boolean;
  giftRecipientId?: mongoose.Types.ObjectId | null;
  giftRecipientUsername?: string | null;
  usdAmount: number;
  xmrAmount: number;
  rateUsdPerXmr: number | null;
  rateSource: MoneroRateSource;
  /** Snapshot of the receive address at ticket creation time (audit trail). */
  walletAddress: string;
  /** Optional user-provided transaction hash (64 hex chars). */
  txHash?: string | null;
  status: MoneroPaymentStatus;
  /** A pending ticket older than this is auto-expired and stops blocking new ones. */
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
  confirmedAt?: Date | null;
  confirmedBy?: mongoose.Types.ObjectId | null;
  rejectedAt?: Date | null;
  rejectedBy?: mongoose.Types.ObjectId | null;
  adminNote?: string | null;
  /**
   * Audit trail of the optional wallet-RPC check (`GET /api/monero/check`).
   *
   * These fields are documentation for staff, never state: a ticket only
   * becomes `confirmed` through an admin action, and a wallet match here does
   * not grant anything on its own (several tickets can share one amount, so
   * only a human can tell them apart).
   */
  lastCheckedAt?: Date | null;
  rpcMatchedAt?: Date | null;
  rpcMatchedTxHash?: string | null;
  rpcMatchedAmountXmr?: number | null;
  rpcMatchedConfirmations?: number | null;
  rpcCheckNote?: string | null;
}

const moneroPaymentSchema = new mongoose.Schema<IMoneroPayment>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      // Indexes are declared explicitly below / in ensureIndexes.ts
      // (mongoose runs with autoIndex disabled in this project).
    },
    username: {
      type: String,
      required: true,
      maxlength: 20,
    },
    plan: {
      type: String,
      enum: ["monthly", "quarterly", "halfyearly", "yearly"],
      required: true,
    },
    isGift: { type: Boolean, default: false },
    giftRecipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    giftRecipientUsername: {
      type: String,
      default: null,
      maxlength: 50,
    },
    usdAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    xmrAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    rateUsdPerXmr: {
      type: Number,
      default: null,
      min: 0,
    },
    rateSource: {
      type: String,
      enum: ["live", "manual", "default"],
      default: "default",
    },
    walletAddress: {
      type: String,
      required: true,
    },
    txHash: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ["pending", "confirmed", "rejected", "expired"],
      default: "pending",
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    confirmedAt: { type: Date, default: null },
    confirmedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    rejectedAt: { type: Date, default: null },
    rejectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    adminNote: { type: String, default: null, maxlength: 500 },
    // Optional wallet-RPC audit trail (admin check only, never a status change).
    lastCheckedAt: { type: Date, default: null },
    rpcMatchedAt: { type: Date, default: null },
    rpcMatchedTxHash: { type: String, default: null },
    rpcMatchedAmountXmr: { type: Number, default: null, min: 0 },
    rpcMatchedConfirmations: { type: Number, default: null, min: 0 },
    rpcCheckNote: { type: String, default: null, maxlength: 300 },
  },
  {
    timestamps: true,
    collection: "moneropayments",
  },
);

/**
 * Hard guarantee for "one open ticket per user".
 *
 * The app-level check gives a friendly error message; this partial unique
 * index is what actually prevents two concurrent requests from slipping two
 * tickets past it.
 */
moneroPaymentSchema.index(
  { userId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "monero_payment_user_pending_unique",
  },
);

// Admin queue: pending first, newest first.
moneroPaymentSchema.index(
  { status: 1, createdAt: -1 },
  { name: "monero_payment_status_createdAt_-1" },
);

const MoneroPayment =
  mongoose.models.MoneroPayment ||
  mongoose.model<IMoneroPayment>("MoneroPayment", moneroPaymentSchema);

export default MoneroPayment;
