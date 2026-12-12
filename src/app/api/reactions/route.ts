import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import Reaction from "@/models/Reaction";
import { findPostByAnyId } from "@/lib/post-id";
import { resolvePostRouteId } from "@/lib/ad-token";
import { getClientIp } from "@/lib/client-ip";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  RESTRICTED_VIEW_MESSAGE,
  canReadRating,
  canWriteRating,
  resolveContentAccess,
  restrictedContentResponse,
  restrictedUploadResponse,
} from "@/lib/content-access";
import {
  REACTION_COOKIE_NAME,
  reactionCookieOptions,
  resolveReactionIdentity,
  type ReactionIdentity,
} from "@/lib/reaction-identity";
import {
  buildReactionPayload,
  isReactionKind,
  isReactionTargetType,
  normalizeReactionKinds,
  parseReactionTargetId,
  summarizeReactionCounts,
  type ReactionCounts,
  type ReactionKind,
  type ReactionTargetType,
} from "@/lib/reactions";

/**
 * Anonymous reactions — 7.0.0 workstream F.
 *
 *   GET  /api/reactions?targetType=post&targetId=<id>
 *        → { targetType, targetId, counts, total, mine }
 *
 *   POST /api/reactions  { targetType, targetId, kind, active? }
 *        → the same payload plus `active` for the toggled kind.
 *
 * Contract notes
 * --------------
 * - **No account required.** The caller identity is resolved by
 *   `resolveReactionIdentity()` (session/API key → `user:<id>`, else the
 *   `f0ck_rid` cookie, else a salted ip+user-agent hash). Only the hash is
 *   stored; the raw rid never appears in a response.
 * - **Ratings.** The target's `contentRating` goes through the shared matrix:
 *   reads need `canReadRating`, writes need the stricter `canWriteRating`
 *   (anonymous + no 18+ cookie may only react to `safe`). No rating list is
 *   hardcoded here.
 * - **Idempotent.** `active` (when sent) makes the write a *set*, so a retried
 *   or double-clicked request lands on the same state. Without it the request
 *   toggles. The unique index turns a concurrent duplicate into a no-op
 *   (`11000` is swallowed), so a double click can never double the count.
 * - **CSRF.** No cross-site token is needed: the endpoint only mutates the
 *   caller's own reaction, the identity cookie is `httpOnly` + `sameSite=lax`
 *   (never sent on a cross-site POST from a modern browser), and the response
 *   is not readable cross-origin. Every mutation is rate limited per IP.
 * - **Counting** is an aggregation over the `(targetType, targetId, kind)`
 *   index — no denormalized counter that can drift from the rows.
 */

export const dynamic = "force-dynamic";

/** Mutations: 60 requests per minute per client IP. */
const REACTION_RATE_LIMIT = 60;
const REACTION_RATE_WINDOW_SECONDS = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

interface ResolvedTarget {
  /** Canonical target `_id` — all counts are keyed on this. */
  targetId: mongoose.Types.ObjectId;
  /** Target's content rating (comment → rating of its parent post). */
  rating: unknown;
}

function badRequest(error: string, code: string): NextResponse {
  return NextResponse.json({ error, code }, { status: 400 });
}

function toObjectId(value: unknown): mongoose.Types.ObjectId | null {
  if (value instanceof mongoose.Types.ObjectId) return value;
  if (typeof value === "string" && mongoose.isValidObjectId(value)) {
    return new mongoose.Types.ObjectId(value);
  }
  return null;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}

/**
 * Resolves the reaction target to its canonical ObjectId.
 *
 * Posts accept the canonical route id (numeric `id` first, then legacy
 * `numericId`, then ObjectId) via `findPostByAnyId`, so a post reached as
 * `/post/1234` and as its ObjectId shares one set of counts. Comments only have
 * ObjectIds; their rating is inherited from the parent post so a reaction can
 * never be used to probe hidden content.
 */
async function resolveTarget(
  targetType: ReactionTargetType,
  rawTargetId: string,
): Promise<ResolvedTarget | null> {
  if (targetType === "post") {
    // AD pages use an opaque rotating token as the route id; map it to the
    // canonical numeric id first so ad posts do not get a 404 here.
    const lookupId = resolvePostRouteId(rawTargetId) ?? rawTargetId;
    const post = await findPostByAnyId(Post, lookupId);
    if (!post) return null;
    const doc = post as { _id?: unknown; contentRating?: unknown };
    const targetId = toObjectId(doc._id);
    if (!targetId) return null;
    return { targetId, rating: doc.contentRating };
  }

  if (!mongoose.isValidObjectId(rawTargetId)) return null;
  const comment = await Comment.findById(rawTargetId)
    .select({ _id: 1, post: 1 })
    .lean();
  if (!comment) return null;

  const row = comment as { _id?: unknown; post?: unknown };
  const targetId = toObjectId(row._id);
  if (!targetId) return null;

  let rating: unknown;
  const parentPostId = toObjectId(row.post);
  if (parentPostId) {
    const parent = await Post.findById(parentPostId)
      .select({ contentRating: 1 })
      .lean();
    rating = (parent as { contentRating?: unknown } | null)?.contentRating;
  }
  return { targetId, rating };
}

/** Counts per kind for one target. */
async function loadCounts(
  targetType: ReactionTargetType,
  targetId: mongoose.Types.ObjectId,
): Promise<ReactionCounts> {
  const rows = await Reaction.aggregate([
    { $match: { targetType, targetId } },
    { $group: { _id: "$kind", count: { $sum: 1 } } },
  ]);
  return summarizeReactionCounts(rows as Array<Record<string, unknown>>);
}

/** Kinds the calling identity currently has on the target. */
async function loadMine(
  targetType: ReactionTargetType,
  targetId: mongoose.Types.ObjectId,
  identityHash: string,
): Promise<ReactionKind[]> {
  const rows = await Reaction.find({ targetType, targetId, identityHash })
    .select({ kind: 1 })
    .lean();
  return normalizeReactionKinds(
    (rows as Array<{ kind?: unknown }>).map((row) => row.kind),
  );
}

/** Hands a freshly minted `f0ck_rid` to the client (anonymous callers only). */
function withIdentityCookie(
  response: NextResponse,
  identity: ReactionIdentity,
): NextResponse {
  if (identity.ridToSet) {
    response.cookies.set(
      REACTION_COOKIE_NAME,
      identity.ridToSet,
      reactionCookieOptions(),
    );
  }
  return response;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const targetType = searchParams.get("targetType");
    const rawTargetId = searchParams.get("targetId");

    if (!isReactionTargetType(targetType)) {
      return badRequest("targetType must be 'post' or 'comment'", "INVALID_TARGET_TYPE");
    }
    const targetIdValue = parseReactionTargetId(rawTargetId);
    if (!targetIdValue) {
      return badRequest("targetId is required", "INVALID_TARGET_ID");
    }

    await dbConnect();

    const target = await resolveTarget(targetType, targetIdValue);
    if (!target) {
      return NextResponse.json(
        { error: "Target not found", code: "TARGET_NOT_FOUND" },
        { status: 404 },
      );
    }

    const access = await resolveContentAccess(request);
    if (!canReadRating(access, target.rating)) {
      return restrictedContentResponse(
        RESTRICTED_VIEW_MESSAGE,
        String(target.rating),
      );
    }

    const identity = await resolveReactionIdentity(request, access);
    const [counts, mine] = await Promise.all([
      loadCounts(targetType, target.targetId),
      loadMine(targetType, target.targetId, identity.identityHash),
    ]);

    return withIdentityCookie(
      NextResponse.json(
        buildReactionPayload({
          targetType,
          targetId: target.targetId.toString(),
          counts,
          mine,
        }),
        { headers: NO_STORE },
      ),
      identity,
    );
  } catch (error) {
    console.error("Error loading reactions:", error);
    return NextResponse.json(
      { error: "Failed to load reactions", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    // Per-IP bucket, namespaced so it cannot interfere with other routes.
    const limited = rateLimitLegacy(
      `reactions_post_${getClientIp(request)}`,
      REACTION_RATE_LIMIT,
      REACTION_RATE_WINDOW_SECONDS,
    );
    if (limited) return limited;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return badRequest("Invalid JSON body", "INVALID_BODY");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return badRequest("Invalid JSON body", "INVALID_BODY");
    }

    const data = body as Record<string, unknown>;
    const targetType = data.targetType;
    const kind = data.kind;
    const requestedActive = data.active;

    if (!isReactionTargetType(targetType)) {
      return badRequest("targetType must be 'post' or 'comment'", "INVALID_TARGET_TYPE");
    }
    const targetIdValue = parseReactionTargetId(data.targetId);
    if (!targetIdValue) {
      return badRequest("targetId is required", "INVALID_TARGET_ID");
    }
    if (!isReactionKind(kind)) {
      return badRequest(
        "kind must be one of fire, like, love, laugh, wow",
        "INVALID_KIND",
      );
    }
    if (requestedActive !== undefined && typeof requestedActive !== "boolean") {
      return badRequest("active must be a boolean", "INVALID_ACTIVE");
    }

    await dbConnect();

    const target = await resolveTarget(targetType, targetIdValue);
    if (!target) {
      return NextResponse.json(
        { error: "Target not found", code: "TARGET_NOT_FOUND" },
        { status: 404 },
      );
    }

    const access = await resolveContentAccess(request);
    if (!canReadRating(access, target.rating)) {
      return restrictedContentResponse(
        RESTRICTED_VIEW_MESSAGE,
        String(target.rating),
      );
    }
    if (!canWriteRating(access, target.rating)) {
      return restrictedUploadResponse(
        "Confirm you are 18+ to react to this content",
        String(target.rating),
      );
    }

    const identity = await resolveReactionIdentity(request, access);
    const filter = {
      targetType,
      targetId: target.targetId,
      kind,
      identityHash: identity.identityHash,
    };

    const existing = await Reaction.findOne(filter).select({ _id: 1 }).lean();
    // Explicit `active` = idempotent set (double clicks / retries); omitted =
    // toggle, which is what a plain button click means.
    const active =
      typeof requestedActive === "boolean" ? requestedActive : !existing;

    if (active && !existing) {
      try {
        await Reaction.create(filter);
      } catch (error) {
        // A concurrent identical request won the race — the row exists, which
        // is exactly the requested state.
        if (!isDuplicateKeyError(error)) throw error;
      }
    } else if (!active && existing) {
      await Reaction.deleteOne({ _id: (existing as { _id?: unknown })._id });
    }

    const [counts, mine] = await Promise.all([
      loadCounts(targetType, target.targetId),
      loadMine(targetType, target.targetId, identity.identityHash),
    ]);

    return withIdentityCookie(
      NextResponse.json(
        buildReactionPayload({
          targetType,
          targetId: target.targetId.toString(),
          counts,
          mine,
          active,
        }),
        { headers: NO_STORE },
      ),
      identity,
    );
  } catch (error) {
    console.error("Error updating reaction:", error);
    return NextResponse.json(
      { error: "Failed to update reaction", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
