import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import ApiKey, { maskApiKey } from "@/models/ApiKey";
import User from "@/models/User";
import { PREMIUM_TIERS } from "@/lib/stripe";
import { Types } from "mongoose";
import { isEffectivePremium } from "@/lib/premium-access";

const TIER_MAX_KEYS: Record<string, number> = {
  free: 0,
  basic: 1,
  pro: 3,
  enterprise: 5,
};

function getUserTier(user: any): string {
  if (["admin", "moderator"].includes(user?.role)) return "enterprise";
  if (!isEffectivePremium(user)) return "free";
  return user?.premium?.tier || "basic";
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    const keys = await ApiKey.find({ userId: session.user.id })
      .sort({ createdAt: -1 })
      .lean();

    // Transform keys since .lean() bypasses toJSON (mask: first8...last4)
    const transformedKeys = keys.map((key: any) => ({
      id: key._id?.toString(),
      key: maskApiKey(key.keyHash),
      name: key.name,
      scope: key.scope || "full",
      lastUsed: key.lastUsed,
      createdAt: key.createdAt,
      isActive: key.isActive,
      rateLimit: key.rateLimit,
    }));

    return NextResponse.json({ keys: transformedKeys });
  } catch (error) {
    console.warn("Error fetching API keys:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { name, scope } = await request.json();
    if (!name || typeof name !== "string" || name.trim().length === 0) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }
    if (scope !== undefined && scope !== "read" && scope !== "full") {
      return NextResponse.json(
        { error: "Invalid scope. Allowed values: read, full" },
        { status: 400 },
      );
    }

    await dbConnect();

    const user = await User.findById(session.user.id).lean();
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const tier = getUserTier(user);
    const maxKeys = TIER_MAX_KEYS[tier];

    if (tier === "free") {
      return NextResponse.json(
        { error: "API keys require a premium subscription. Upgrade at /premium" },
        { status: 403 },
      );
    }

    const existingKeys = await ApiKey.countDocuments({
      userId: session.user.id,
      isActive: true,
    });

    if (existingKeys >= maxKeys) {
      return NextResponse.json(
        { error: `Maximum ${maxKeys} API keys allowed for ${tier} tier. Upgrade your plan for more keys.` },
        { status: 403 },
      );
    }

    const { key, keyHash } = (ApiKey as any).generateKey();
    const tierConfig = PREMIUM_TIERS[tier as keyof typeof PREMIUM_TIERS];

    const apiKey = await ApiKey.create({
      keyHash,
      userId: session.user.id,
      name: name.trim().substring(0, 100),
      scope: scope === "read" ? "read" : "full",
      rateLimit: tierConfig?.rateLimit || 30,
      isActive: true,
    });

    return NextResponse.json({
      id: apiKey._id.toString(),
      key,
      name: apiKey.name,
      scope: apiKey.scope,
      rateLimit: apiKey.rateLimit,
      createdAt: apiKey.createdAt,
    }, { status: 201 });
  } catch (error) {
    console.warn("Error creating API key:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { keyId } = await request.json();
    if (!keyId || typeof keyId !== "string") {
      return NextResponse.json({ error: "keyId is required" }, { status: 400 });
    }

    if (!Types.ObjectId.isValid(keyId)) {
      return NextResponse.json({ error: "Invalid key ID" }, { status: 400 });
    }

    await dbConnect();

    const deleted = await ApiKey.findOneAndDelete({
      _id: new Types.ObjectId(keyId),
      userId: session.user.id,
    });

    if (!deleted) {
      return NextResponse.json({ error: "API key not found" }, { status: 404 });
    }

    return NextResponse.json({ message: "API key revoked successfully" });
  } catch (error) {
    console.warn("Error deleting API key:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
