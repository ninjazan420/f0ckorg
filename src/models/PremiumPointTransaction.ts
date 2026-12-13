import mongoose from "mongoose";
import {
  PREMIUM_POINT_LEDGER_ACTIONS,
  type PremiumPointLedgerAction,
} from "@/lib/premium-points";

/**
 * One row per premium-points booking (the points ledger, 7.1 preparation).
 *
 * The balance is always derived by summing `points` for a user — there is
 * no denormalized counter to drift. Earning rows carry the positive rule
 * value; the future spend row (`premium_redeem`, 7.1 release) will carry a
 * negative amount. Nothing redeems yet.
 *
 * `idempotencyKey` is globally unique: a retried mutation (double submit,
 * proxy retry, toggle off/on) rebuilds the same key and the insert becomes
 * a no-op instead of a double booking. See the `*PointKey` builders in
 * `@/lib/premium-points`.
 *
 * `relatedId` is stored as a string on purpose: posts are addressed by
 * numeric id in the upload path and by ObjectId elsewhere, comments by
 * ObjectId. The ledger is an audit trail, not a join table.
 *
 * Indexes: `autoIndex` is disabled in this project and
 * `src/lib/db/ensureIndexes.ts` is maintained separately — the schema
 * indexes below are the declaration, and `premium-points-server.ts`
 * additionally ensures them lazily (best-effort) so the unique key holds
 * even before the central registry lists this collection.
 */
export interface IPremiumPointTransaction extends mongoose.Document {
  userId: mongoose.Types.ObjectId;
  action: PremiumPointLedgerAction;
  /** Positive for earnings, negative for the future redeem spend. Integer. */
  points: number;
  relatedType: "post" | "comment" | null;
  relatedId: string | null;
  idempotencyKey: string;
  createdAt: Date;
}

const premiumPointTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    action: {
      type: String,
      enum: [...PREMIUM_POINT_LEDGER_ACTIONS],
      required: true,
    },
    points: {
      type: Number,
      required: true,
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: "Premium points must be an integer.",
      },
    },
    relatedType: {
      type: String,
      enum: ["post", "comment"],
      default: null,
    },
    relatedId: {
      type: String,
      default: null,
      maxlength: 100,
      trim: true,
    },
    // Uniqueness is declared as a named index below (not `unique: true`
    // here) so there is exactly one idempotency index to manage/ensure.
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
  },
  {
    // Append-only ledger: only createdAt is needed.
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    collection: "premiumpointtransactions",
  },
);

// Balance + history: newest first for one user.
premiumPointTransactionSchema.index(
  { userId: 1, createdAt: -1 },
  { name: "premium_points_user_createdAt_-1" },
);

// Daily-cap checks: today's earnings per user and action.
premiumPointTransactionSchema.index(
  { userId: 1, action: 1, createdAt: -1 },
  { name: "premium_points_user_action_createdAt_-1" },
);

// Idempotency backstop: one booking per key, enforced by the database.
premiumPointTransactionSchema.index(
  { idempotencyKey: 1 },
  { unique: true, name: "premium_points_idempotency_unique" },
);

const PremiumPointTransaction =
  mongoose.models.PremiumPointTransaction ||
  mongoose.model<IPremiumPointTransaction>(
    "PremiumPointTransaction",
    premiumPointTransactionSchema,
  );

export default PremiumPointTransaction;
