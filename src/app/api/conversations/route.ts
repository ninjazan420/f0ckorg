import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Conversation, { buildPairKey } from "@/models/Conversation";
import Message from "@/models/Message";
import User from "@/models/User";
import mongoose from "mongoose";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { isPremiumUser } from "@/lib/premium-access";
import { canCreateConversation } from "@/lib/message-limits";
import { serializeConversationPreview } from "@/lib/message-view";

/**
 * GET /api/conversations — list own conversations (newest first).
 * Each entry carries the other participant, the last message and the
 * unread count for the viewer. Auth required.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    await dbConnect();

    const me = new mongoose.Types.ObjectId(session.user.id);
    const conversations = await Conversation.find({ participants: me })
      .sort({ lastMessageAt: -1 })
      .limit(50)
      .populate("participants", "username avatar")
      .lean();

    const result = await Promise.all(
      conversations.map(async (c: any) => {
        const other = (c.participants ?? []).find(
          (p: any) => String(p._id) !== session.user.id,
        );
        const [lastMessage, unreadCount] = await Promise.all([
          Message.findOne({ conversation: c._id })
            .sort({ createdAt: -1 })
            .select("content contentEncrypted sender createdAt attachments read")
            .lean(),
          Message.countDocuments({
            conversation: c._id,
            sender: { $ne: me },
            read: false,
          }),
        ]);
        return {
          id: String(c._id),
          otherUser: other
            ? {
                id: String(other._id),
                username: other.username,
                avatar: other.avatar ?? null,
              }
            : null,
          // Decrypted preview — ciphertext never leaves the server.
          lastMessage: serializeConversationPreview(lastMessage),
          unreadCount,
          updatedAt: c.updatedAt,
        };
      }),
    );

    return NextResponse.json({ conversations: result });
  } catch (error) {
    console.error("Error listing conversations:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/conversations { username } — find-or-create a DM thread.
 * Free tier is capped at FREE_MAX_CONVERSATIONS (server-enforced count);
 * premium is unlimited. Auth required.
 */
export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(req);
    const limited = rateLimitLegacy(
      `conversation_create_${session.user.id}_${ip}`,
      10,
      60,
    );
    if (limited) return limited;

    const body = await req.json().catch(() => null);
    const username =
      typeof body?.username === "string" ? body.username.trim() : "";
    if (!username) {
      return NextResponse.json(
        { error: "Username is required" },
        { status: 400 },
      );
    }

    await dbConnect();
    const other = await User.findOne({
      // Exact username, case-insensitive (same semantics as @mentions).
      username: { $regex: new RegExp(`^${username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
    })
      .select("_id username avatar")
      .lean();
    if (!other) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    if (String((other as any)._id) === session.user.id) {
      return NextResponse.json(
        { error: "You cannot message yourself" },
        { status: 400 },
      );
    }

    const pairKey = buildPairKey(session.user.id, String((other as any)._id));
    const existing = await Conversation.findOne({ pairKey })
      .populate("participants", "username avatar")
      .lean();
    if (existing) {
      return NextResponse.json({
        conversation: serializeConversation(existing, session.user.id),
        created: false,
      });
    }

    // Tier gate: count REAL conversations before creating a new one.
    const premium = await isPremiumUser(session.user.id);
    const currentCount = await Conversation.countDocuments({
      participants: new mongoose.Types.ObjectId(session.user.id),
    });
    const gate = canCreateConversation(currentCount, premium);
    if (!gate.allowed) {
      return NextResponse.json(
        {
          error: gate.reason,
          currentCount,
          limit: 10,
          isUnlimited: false,
        },
        { status: 403 },
      );
    }

    const [a, b] = [session.user.id, String((other as any)._id)].sort();
    const created = await Conversation.create({
      participants: [
        new mongoose.Types.ObjectId(a),
        new mongoose.Types.ObjectId(b),
      ],
      pairKey,
    });
    const populated = await Conversation.findById(created._id)
      .populate("participants", "username avatar")
      .lean();

    return NextResponse.json({
      conversation: serializeConversation(populated, session.user.id),
      created: true,
    });
  } catch (error: any) {
    // Duplicate pairKey (race between two creates) → client retries the
    // find-or-create, which now returns the existing thread.
    if (error?.code === 11000) {
      return NextResponse.json(
        { error: "Conversation already exists — please retry" },
        { status: 409 },
      );
    }
    console.error("Error creating conversation:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

function serializeConversation(c: any, viewerId: string) {
  const other = (c.participants ?? []).find(
    (p: any) => String(p._id) !== viewerId,
  );
  return {
    id: String(c._id),
    otherUser: other
      ? {
          id: String(other._id),
          username: other.username,
          avatar: other.avatar ?? null,
        }
      : null,
    updatedAt: c.updatedAt,
  };
}
