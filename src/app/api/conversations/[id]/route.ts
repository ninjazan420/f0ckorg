import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Conversation from "@/models/Conversation";
import mongoose from "mongoose";

/**
 * GET /api/conversations/[id] — thread header (other participant).
 * Only participants may read. Auth required.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { error: "Invalid conversation id" },
        { status: 400 },
      );
    }

    await dbConnect();
    const conversation = await Conversation.findById(id)
      .populate("participants", "username avatar")
      .lean();
    if (!conversation) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }
    const isParticipant = ((conversation as any).participants ?? []).some(
      (p: any) => String(p._id) === session.user.id,
    );
    if (!isParticipant) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const other = ((conversation as any).participants ?? []).find(
      (p: any) => String(p._id) !== session.user.id,
    );
    return NextResponse.json({
      conversation: {
        id: String((conversation as any)._id),
        otherUser: other
          ? {
              id: String(other._id),
              username: other.username,
              avatar: other.avatar ?? null,
            }
          : null,
        updatedAt: (conversation as any).updatedAt,
      },
    });
  } catch (error) {
    console.error("Error fetching conversation:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * DELETE /api/conversations/[id] — delete a conversation and all its
 * messages. Only participants may delete. Auth required.
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { error: "Invalid conversation id" },
        { status: 400 },
      );
    }

    await dbConnect();
    const conversation = await Conversation.findById(id).lean();
    if (!conversation) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }
    const isParticipant = ((conversation as any).participants ?? []).some(
      (p: any) => String(p) === session.user.id,
    );
    if (!isParticipant) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const Message = (await import("@/models/Message")).default;
    await Message.deleteMany({ conversation: (conversation as any)._id });
    await Conversation.findByIdAndDelete((conversation as any)._id);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting conversation:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
