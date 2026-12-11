import mongoose from "mongoose";

export interface IConversation extends mongoose.Document {
  /** Exactly 2 participants (DM). Sorted ascending for determinism. */
  participants: mongoose.Types.ObjectId[];
  /** Deterministic dedupe key: "<smallerId>:<largerId>". Unique. */
  pairKey: string;
  lastMessageAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const conversationSchema = new mongoose.Schema(
  {
    participants: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      required: true,
      validate: {
        validator: (v: unknown[]) => Array.isArray(v) && v.length === 2,
        message: "A conversation must have exactly 2 participants.",
      },
      index: true,
    },
    pairKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: true },
);

conversationSchema.index({ participants: 1, lastMessageAt: -1 });

/** Builds the deterministic pair key for two user ids (order-independent). */
export function buildPairKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

const Conversation =
  mongoose.models.Conversation ||
  mongoose.model<IConversation>("Conversation", conversationSchema);

export default Conversation;
