import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import mongoose from "mongoose";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import ImageHashBlocklist from "@/models/ImageHashBlocklist";
import Post from "@/models/Post";
import { hashBands } from "@/lib/image-hash";
import { findPostByAnyId, getCanonicalPostId } from "@/lib/post-id";
import {
  buildBlocklistSearch,
  normalizeBlocklistSource,
  normalizeImageHash,
  parseActiveFilter,
  validateBlocklistReason,
} from "@/lib/image-hash-blocklist";
import { logModerationAction } from "@/lib/services/moderationService";
import { rateLimitLegacy } from "@/lib/rateLimit";

/**
 * Admin/moderation API for the perceptual-hash blocklist.
 *
 * The upload path reads this collection (`findBlockedHash` in
 * `src/lib/upload-duplicates.ts`); this route only manages entries and never
 * touches uploads itself. Every mutation is written to ModLog.
 */

interface StaffSession {
  userId: string;
  role: string;
}

async function requireStaff(): Promise<
  { ok: true; session: StaffSession } | { ok: false; response: NextResponse }
> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.role || !session.user.id) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!["moderator", "admin"].includes(session.user.role)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }
  return {
    ok: true,
    session: { userId: session.user.id, role: session.user.role },
  };
}

function limited(key: string, limit = 60): NextResponse | null {
  return rateLimitLegacy(key, limit, 60);
}

function serialize(doc: any) {
  return {
    id: doc._id.toString(),
    hash: doc.hash,
    reason: doc.reason || "",
    source: doc.source || "manual",
    active: doc.active !== false,
    addedBy:
      doc.addedBy && typeof doc.addedBy === "object" && doc.addedBy.username
        ? { id: String(doc.addedBy._id ?? ""), username: doc.addedBy.username }
        : null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function resolveHashFromPost(
  postId: unknown,
): Promise<
  | { ok: true; hash: string; postId: string; title: string }
  | { ok: false; status: number; error: string }
> {
  const raw = typeof postId === "number" ? String(postId) : postId;
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, status: 400, error: "A post ID is required." };
  }

  const post = await findPostByAnyId<any>(Post, raw, (query: any) =>
    query.select({ id: 1, numericId: 1, title: 1, "meta.imageHash": 1 }).lean(),
  );

  if (!post) {
    return { ok: false, status: 404, error: "Post not found." };
  }

  const hash = normalizeImageHash(post.meta?.imageHash);
  if (!hash) {
    return {
      ok: false,
      status: 400,
      error:
        "This post has no image hash yet. Uploads from before the hash backfill cannot be blocklisted by post ID.",
    };
  }

  return {
    ok: true,
    hash,
    postId: getCanonicalPostId(post) ?? raw,
    title: post.title || `Post #${getCanonicalPostId(post) ?? raw}`,
  };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff();
    if (!auth.ok) return auth.response;

    await dbConnect();

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get("limit") || "25", 10) || 25),
    );
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {};
    const active = parseActiveFilter(searchParams.get("active"));
    if (active !== undefined) filter.active = active;

    const search = buildBlocklistSearch(searchParams.get("q") || "");
    if (search) Object.assign(filter, search);

    const [rows, total, activeCount] = await Promise.all([
      ImageHashBlocklist.find(filter)
        .select({ hash: 1, reason: 1, source: 1, active: 1, addedBy: 1, createdAt: 1, updatedAt: 1 })
        .populate("addedBy", "username")
        .sort({ active: -1, updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ImageHashBlocklist.countDocuments(filter),
      ImageHashBlocklist.countDocuments({ active: true }),
    ]);

    return NextResponse.json({
      hashes: rows.map(serialize),
      counts: { total, active: activeCount },
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        hasMore: skip + rows.length < total,
      },
    });
  } catch (error) {
    console.error("Error fetching image hash blocklist:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaff();
    if (!auth.ok) return auth.response;

    const throttled = limited(`mod_image_hashes_add_${auth.session.userId}`);
    if (throttled) return throttled;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    await dbConnect();

    const reason = validateBlocklistReason(body?.reason);
    if (!reason) {
      return NextResponse.json(
        { error: "Please give a reason (at least 3 characters)." },
        { status: 400 },
      );
    }

    let hash = normalizeImageHash(body?.hash);
    let source = normalizeBlocklistSource(body?.source, "manual");
    let postRef: string | null = null;

    // A post ID is a convenience: the hash is read from the post itself.
    if (!hash && body?.postId !== undefined && body?.postId !== null) {
      const resolved = await resolveHashFromPost(body.postId);
      if (!resolved.ok) {
        return NextResponse.json(
          { error: resolved.error },
          { status: resolved.status },
        );
      }
      hash = resolved.hash;
      postRef = resolved.postId;
      source = normalizeBlocklistSource(body?.source, "post");
    }

    if (!hash) {
      return NextResponse.json(
        {
          error:
            "A 16-character hex image hash (or a post ID that has one) is required.",
        },
        { status: 400 },
      );
    }

    const bands = hashBands(hash);
    if (bands.length === 0) {
      return NextResponse.json(
        { error: "The image hash could not be indexed." },
        { status: 400 },
      );
    }

    const existing = await ImageHashBlocklist.findOne({ hash }).lean();
    const created = !existing;

    const doc = await ImageHashBlocklist.findOneAndUpdate(
      { hash },
      {
        $set: { bands, reason, source, active: true },
        $setOnInsert: {
          hash,
          addedBy: new mongoose.Types.ObjectId(auth.session.userId),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    if (!doc) {
      return NextResponse.json(
        { error: "The blocklist entry could not be saved." },
        { status: 500 },
      );
    }

    await logModerationAction({
      moderator: auth.session.userId,
      action: created ? "hash_block" : "hash_update",
      targetType: "imageHash",
      targetId: doc._id,
      reason,
      metadata: {
        hash: doc.hash,
        source,
        postId: postRef,
        active: true,
        created,
      },
    });

    return NextResponse.json(
      { success: true, created, hash: serialize(doc) },
      { status: created ? 201 : 200 },
    );
  } catch (error) {
    console.error("Error adding image hash blocklist entry:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireStaff();
    if (!auth.ok) return auth.response;

    const throttled = limited(`mod_image_hashes_edit_${auth.session.userId}`);
    if (throttled) return throttled;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    await dbConnect();

    const query: Record<string, unknown> = {};
    if (typeof body?.id === "string" && mongoose.isValidObjectId(body.id)) {
      query._id = body.id;
    } else {
      const hash = normalizeImageHash(body?.hash);
      if (!hash) {
        return NextResponse.json(
          { error: "Entry ID or a 16-character hex hash is required." },
          { status: 400 },
        );
      }
      query.hash = hash;
    }

    const update: Record<string, unknown> = {};
    let reason: string | null = null;
    if (typeof body?.reason === "string") {
      reason = validateBlocklistReason(body.reason);
      if (!reason) {
        return NextResponse.json(
          { error: "The reason needs at least 3 characters." },
          { status: 400 },
        );
      }
      update.reason = reason;
    }
    if (typeof body?.active === "boolean") update.active = body.active;

    if (Object.keys(update).length === 0) {
      return NextResponse.json(
        { error: "Nothing to update. Send `active` and/or `reason`." },
        { status: 400 },
      );
    }

    const doc = await ImageHashBlocklist.findOneAndUpdate(query, { $set: update }, {
      new: true,
    });

    if (!doc) {
      return NextResponse.json(
        { error: "Blocklist entry not found." },
        { status: 404 },
      );
    }

    await logModerationAction({
      moderator: auth.session.userId,
      action: "hash_update",
      targetType: "imageHash",
      targetId: doc._id,
      reason:
        reason || `Blocklist entry ${doc.active ? "re-enabled" : "disabled"}`,
      metadata: {
        hash: doc.hash,
        active: doc.active,
        reasonChanged: reason !== null,
      },
    });

    return NextResponse.json({ success: true, hash: serialize(doc) });
  } catch (error) {
    console.error("Error updating image hash blocklist entry:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireStaff();
    if (!auth.ok) return auth.response;

    if (auth.session.role !== "admin") {
      return NextResponse.json(
        { error: "Only admins can delete blocklist entries." },
        { status: 403 },
      );
    }

    const throttled = limited(
      `mod_image_hashes_delete_${auth.session.userId}`,
      30,
    );
    if (throttled) return throttled;

    await dbConnect();

    const { searchParams } = new URL(request.url);
    let id = searchParams.get("id");
    let hashParam = searchParams.get("hash");
    let reasonInput: unknown = null;

    // `DELETE` bodies are optional; read one when the query string is empty.
    if (!id && !hashParam) {
      try {
        const body = await request.json();
        id = typeof body?.id === "string" ? body.id : id;
        hashParam = typeof body?.hash === "string" ? body.hash : hashParam;
        reasonInput = body?.reason ?? null;
      } catch {
        // no body — fall through to the validation below
      }
    }

    const query: Record<string, unknown> = {};
    if (id && mongoose.isValidObjectId(id)) {
      query._id = id;
    } else {
      const hash = normalizeImageHash(hashParam);
      if (!hash) {
        return NextResponse.json(
          { error: "Entry ID or a 16-character hex hash is required." },
          { status: 400 },
        );
      }
      query.hash = hash;
    }

    const doc = await ImageHashBlocklist.findOneAndDelete(query);
    if (!doc) {
      return NextResponse.json(
        { error: "Blocklist entry not found." },
        { status: 404 },
      );
    }

    await logModerationAction({
      moderator: auth.session.userId,
      action: "hash_delete",
      targetType: "imageHash",
      targetId: doc._id,
      reason: validateBlocklistReason(reasonInput) || "removed from blocklist",
      metadata: { hash: doc.hash, hadReason: doc.reason || null },
    });

    return NextResponse.json({ success: true, hash: doc.hash });
  } catch (error) {
    console.error("Error deleting image hash blocklist entry:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
