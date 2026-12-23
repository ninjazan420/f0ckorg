import { getClientIp } from "@/lib/client-ip";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import crypto from "node:crypto";
import { isInternalOrPrivateIP } from "@/lib/upload";
import dbConnect from "@/lib/db/mongodb";
import { rateLimitLegacy } from "@/lib/rateLimit";
import mongoose from "mongoose";

const webhookSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    url: {
      type: String,
      required: true,
    },
    events: [
      {
        type: String,
        enum: ["new_comment", "new_like", "new_follower"],
      },
    ],
    secret: {
      type: String,
      default: null,
    },
    active: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

const Webhook =
  mongoose.models.Webhook || mongoose.model("Webhook", webhookSchema);

const VALID_EVENTS = ["new_comment", "new_like", "new_follower"];

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    const webhooks = await Webhook.find({ user: session.user.id })
      .sort({ createdAt: -1 })
      .lean();

    return NextResponse.json({
      webhooks: webhooks.map((w: any) => ({
        id: w._id.toString(),
        url: w.url,
        events: w.events,
        active: w.active,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      })),
    });
  } catch (error) {
    console.error("Error fetching webhooks:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(request);
    const rateLimitKey = `webhook_create_${session.user.id}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 10, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    const body = await request.json();
    const { url, events } = body;

    if (!url || typeof url !== "string") {
      return NextResponse.json(
        { error: "URL is required" },
        { status: 400 },
      );
    }

    try {
      const parsed = new URL(url);
      // Only HTTPS webhooks — a plaintext hook exposes payloads in transit
      // and there is no legitimate reason to POST secrets over HTTP.
      if (parsed.protocol !== "https:") {
        return NextResponse.json(
          { error: "Webhook URL must use HTTPS" },
          { status: 400 },
        );
      }
      // Block internal/private targets so this can never become an SSRF
      // vector once a dispatcher is wired in.
      const { isInternalOrPrivateIP } = await import("@/lib/upload");
      if (await isInternalOrPrivateIP(parsed.hostname)) {
        return NextResponse.json(
          { error: "Webhook URL must point to a public host" },
          { status: 400 },
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid URL format" },
        { status: 400 },
      );
    }

    if (!Array.isArray(events) || events.length === 0) {
      return NextResponse.json(
        { error: "At least one event is required" },
        { status: 400 },
      );
    }

    const invalidEvents = events.filter((e: string) => !VALID_EVENTS.includes(e));
    if (invalidEvents.length > 0) {
      return NextResponse.json(
        { error: `Invalid events: ${invalidEvents.join(", ")}` },
        { status: 400 },
      );
    }

    await dbConnect();

    const existingCount = await Webhook.countDocuments({ user: session.user.id });
    if (existingCount >= 10) {
      return NextResponse.json(
        { error: "Maximum 10 webhooks per user" },
        { status: 400 },
      );
    }

    const secret = crypto.randomBytes(16).toString("hex");

    const webhook = await Webhook.create({
      user: session.user.id,
      url,
      events,
      secret,
      active: true,
    });

    return NextResponse.json({
      id: webhook._id.toString(),
      url: webhook.url,
      events: webhook.events,
      secret: webhook.secret,
      active: webhook.active,
      createdAt: webhook.createdAt,
    });
  } catch (error) {
    console.error("Error creating webhook:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Webhook ID is required" },
        { status: 400 },
      );
    }

    await dbConnect();

    const webhook = await Webhook.findOneAndDelete({
      _id: id,
      user: session.user.id,
    });

    if (!webhook) {
      return NextResponse.json(
        { error: "Webhook not found" },
        { status: 404 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting webhook:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
