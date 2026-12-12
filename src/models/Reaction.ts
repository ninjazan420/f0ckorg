import mongoose from "mongoose";
import {
  REACTION_KINDS,
  REACTION_TARGET_TYPES,
  type ReactionKind,
  type ReactionTargetType,
} from "@/lib/reactions";

/**
 * Anonymous reaction (7.0.0 workstream F).
 *
 * One row per `(targetType, targetId, kind, identityHash)`. There is
 * deliberately **no user ref**: reactions must work without an account, so the
 * row only carries a salted hash of the caller identity (see
 * `src/lib/reaction-identity.ts`) — never a user id, IP or cookie value.
 *
 * Counting is done with an aggregation over `{ targetType, targetId }`
 * (`$group` by `kind`) instead of a denormalized counter: the unique index
 * already covers that prefix, so counts stay consistent with the rows even if
 * a write is retried or rolled back.
 */

export interface IReaction extends mongoose.Document {
  targetType: ReactionTargetType;
  targetId: mongoose.Types.ObjectId;
  kind: ReactionKind;
  identityHash: string;
  createdAt: Date;
}

const reactionSchema = new mongoose.Schema(
  {
    targetType: {
      type: String,
      enum: [...REACTION_TARGET_TYPES],
      required: true,
    },
    // ObjectId of the Post/Comment. The route resolves numeric post ids to the
    // canonical `_id` first, so one post never splits its counts across two ids.
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    kind: {
      type: String,
      enum: [...REACTION_KINDS],
      required: true,
    },
    // sha256 hex of the salted identity. 64 chars, no plaintext identifier.
    identityHash: {
      type: String,
      required: true,
      trim: true,
    },
  },
  {
    // Only createdAt is needed (retention/cleanup, "newest reactions").
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

// One reaction per identity and kind → makes double clicks a no-op instead of
// a double count (the route also treats a duplicate-key error as success).
reactionSchema.index(
  { targetType: 1, targetId: 1, kind: 1, identityHash: 1 },
  { unique: true, name: "uniq_reaction_target_kind_identity" },
);

// Counting: `$match {targetType,targetId}` + `$group by kind`.
reactionSchema.index(
  { targetType: 1, targetId: 1, kind: 1 },
  { name: "reaction_counts_by_kind" },
);

// "mine": which kinds does this identity have on this target?
reactionSchema.index(
  { targetType: 1, targetId: 1, identityHash: 1 },
  { name: "reaction_identity_lookup" },
);

// Retention / newest-first scans.
reactionSchema.index({ createdAt: 1 }, { name: "reaction_created_at" });

const Reaction =
  mongoose.models.Reaction ||
  mongoose.model<IReaction>("Reaction", reactionSchema);

export default Reaction;
