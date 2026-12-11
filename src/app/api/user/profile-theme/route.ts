import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";

import User from "@/models/User";
import dbConnect from "@/lib/db/mongodb";
import { authOptions } from "@/lib/auth";
import { isEffectivePremium, type PremiumAccessUser } from "@/lib/premium-access";
import {
  PROFILE_HEADER_OVERLAYS,
  normalizeHeaderPosition,
  normalizeProfileTheme,
  type ProfileHeaderOverlay,
  type ProfileTheme,
} from "@/lib/premiumStyles";

/**
 * Premium profile theme (header overlay / opacity / blur / position).
 *
 * GET   — own theme + the entitlement flag the editor needs, so the account
 *         page does not have to guess whether to show the editor.
 * PATCH — partial update, premium only. Every field is validated and clamped
 *         on the server; the stored value is always a complete theme object.
 */

interface OwnerState {
  username: string;
  isPremium: boolean;
  theme: ProfileTheme;
  avatar: string | null;
  nicknameStyle: unknown;
  avatarFrame: unknown;
}

const POSITION_KEYWORD = /^(left|center|centre|right|top|bottom)$/;
const POSITION_PERCENT = /^(\d{1,3}(?:\.\d+)?)%$/;

/**
 * Strict server-side check for a submitted object-position: one or two tokens,
 * each a known keyword or a 0-100 % value. `normalizeHeaderPosition` then
 * produces the canonical `<x>% <y>%` form.
 */
function isValidHeaderPosition(value: string): boolean {
  const tokens = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 2) return false;
  return tokens.every((token) => {
    if (POSITION_KEYWORD.test(token)) return true;
    const match = POSITION_PERCENT.exec(token);
    if (!match) return false;
    return Number(match[1]) <= 100;
  });
}

async function loadOwner(userId: string): Promise<OwnerState | null> {
  const user = await User.findById(userId)
    .select("username avatar role isPremium premium profileTheme")
    .lean();
  if (!user) return null;
  const raw = user as unknown as {
    username?: string;
    avatar?: string | null;
    role?: string;
    isPremium?: boolean;
    premium?: {
      isActive?: boolean;
      endDate?: Date | null;
      nicknameStyle?: unknown;
      avatarFrame?: unknown;
    };
    profileTheme?: unknown;
  };
  return {
    username: raw.username ?? "",
    isPremium: isEffectivePremium(raw as PremiumAccessUser),
    theme: normalizeProfileTheme(raw.profileTheme),
    avatar: raw.avatar ?? null,
    nicknameStyle: raw.premium?.nicknameStyle ?? null,
    avatarFrame: raw.premium?.avatarFrame ?? null,
  };
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }

    await dbConnect();
    const owner = await loadOwner(session.user.id);
    if (!owner) {
      return NextResponse.json({ error: "User not found", success: false }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      isPremium: owner.isPremium,
      profileTheme: owner.theme,
      preview: {
        username: owner.username,
        avatar: owner.avatar,
        nicknameStyle: owner.nicknameStyle,
        avatarFrame: owner.avatarFrame,
      },
    });
  } catch (error) {
    console.error("Profile theme GET error:", error);
    return NextResponse.json(
      { error: "Error loading the profile theme", success: false },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }
    const userId = session.user.id;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body", success: false },
        { status: 400 },
      );
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Expected a JSON object", success: false },
        { status: 400 },
      );
    }
    const input = body as Record<string, unknown>;

    await dbConnect();
    const owner = await loadOwner(userId);
    if (!owner) {
      return NextResponse.json({ error: "User not found", success: false }, { status: 404 });
    }
    if (!owner.isPremium) {
      return NextResponse.json(
        {
          error: "Profile themes are a premium feature.",
          success: false,
          requiresPremium: true,
        },
        { status: 403 },
      );
    }

    const next: ProfileTheme = { ...owner.theme };
    let changed = false;
    const errors: Record<string, string> = {};

    if ("headerOverlay" in input && input.headerOverlay !== undefined) {
      const value = input.headerOverlay;
      if (
        typeof value === "string" &&
        PROFILE_HEADER_OVERLAYS.includes(value as ProfileHeaderOverlay)
      ) {
        next.headerOverlay = value as ProfileHeaderOverlay;
        changed = true;
      } else {
        errors.headerOverlay = `Must be one of: ${PROFILE_HEADER_OVERLAYS.join(", ")}`;
      }
    }

    if ("headerOpacity" in input && input.headerOpacity !== undefined) {
      const value = Number(input.headerOpacity);
      if (Number.isFinite(value)) {
        // Clamp instead of rejecting: a slider can never send an invalid range,
        // and clamping keeps stored values inside the schema bounds.
        next.headerOpacity = Math.min(100, Math.max(0, Math.round(value)));
        changed = true;
      } else {
        errors.headerOpacity = "Must be a number between 0 and 100";
      }
    }

    if ("headerBlur" in input && input.headerBlur !== undefined) {
      const value = Number(input.headerBlur);
      if (Number.isFinite(value)) {
        next.headerBlur = Math.min(20, Math.max(0, Math.round(value)));
        changed = true;
      } else {
        errors.headerBlur = "Must be a number between 0 and 20";
      }
    }

    if ("headerPosition" in input && input.headerPosition !== undefined) {
      const value = input.headerPosition;
      if (typeof value === "string" && isValidHeaderPosition(value)) {
        next.headerPosition = normalizeHeaderPosition(value);
        changed = true;
      } else {
        errors.headerPosition = 'Use an anchor like "50% 0%" or "top left"';
      }
    }

    if (Object.keys(errors).length > 0) {
      return NextResponse.json(
        { error: "Invalid profile theme values", success: false, fields: errors },
        { status: 400 },
      );
    }
    if (!changed) {
      return NextResponse.json(
        { error: "No theme values provided", success: false },
        { status: 400 },
      );
    }

    await User.updateOne(
      { _id: userId },
      { $set: { profileTheme: next } },
      { runValidators: false },
    );

    return NextResponse.json({ success: true, profileTheme: next });
  } catch (error) {
    console.error("Profile theme PATCH error:", error);
    return NextResponse.json(
      { error: "Error saving the profile theme", success: false },
      { status: 500 },
    );
  }
}
