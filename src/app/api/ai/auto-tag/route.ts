import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import { resolveContentAccess } from "@/lib/content-access";
import { isPremiumUser } from "@/lib/premium-access";
import { isStaffRole } from "@/lib/premium-entitlement";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  autoTagAccessDecision,
  isAllowedAutoTagImageUrl,
  isAutoTagConfigured,
  requestAutoTags,
  toAbsoluteAutoTagImageUrl,
} from "@/lib/auto-tag";

/**
 * POST /api/ai/auto-tag — premium/staff tag suggestions (suggestions only).
 *
 * Body (one of the two is required):
 *   { postId: number }        use the stored image of that post
 *   { imageUrl: string }      same-origin /uploads/... path or https://f0ck.org/...
 *
 * Response 200: { tags: [{ label, score }] }   (max 8, nothing written)
 * Response 401: not signed in
 * Response 403: signed in but neither premium nor staff
 * Response 400: neither/both invalid, or an image URL outside the allow-list
 * Response 404: postId not found
 * Response 429: more than 20 calls per hour for this user
 * Response 502: the tagging service failed
 * Response 503: AUTO_TAG_URL is not configured (code AUTO_TAG_DISABLED)
 *
 * The sidecar fetches the image itself, so the URL allow-list is an SSRF guard,
 * not cosmetic validation: see `isAllowedAutoTagImageUrl`.
 */

const RATE_LIMIT_PER_HOUR = 20;
const RATE_WINDOW_SECONDS = 3600;

function errorBody(error: string, code: string, status: number) {
  return NextResponse.json({ error, code }, { status });
}

export async function POST(req: NextRequest) {
  try {
    if (!isAutoTagConfigured()) {
      return errorBody(
        "Auto-tagging is not configured on this server",
        "AUTO_TAG_DISABLED",
        503,
      );
    }

    // The premium lookup and the optional postId path both read MongoDB; one
    // (cached) connect covers both.
    await dbConnect();

    const access = await resolveContentAccess(req);
    const staff = isStaffRole(access.role);
    const premium =
      access.authenticated && access.userId && !staff
        ? await isPremiumUser(access.userId)
        : false;

    const decision = autoTagAccessDecision({
      authenticated: access.authenticated,
      role: access.role,
      premium,
    });

    if (decision === "unauthenticated") {
      return errorBody(
        "Sign in to use auto-tagging",
        "AUTH_REQUIRED",
        401,
      );
    }
    if (decision === "forbidden") {
      return errorBody(
        "Auto-tagging is a premium feature",
        "PREMIUM_REQUIRED",
        403,
      );
    }

    const userId = access.userId;
    if (!userId) {
      return errorBody("Sign in to use auto-tagging", "AUTH_REQUIRED", 401);
    }

    const rateLimited = rateLimitLegacy(
      `auto_tag_${userId}`,
      RATE_LIMIT_PER_HOUR,
      RATE_WINDOW_SECONDS,
    );
    if (rateLimited) return rateLimited;

    const body = (await req.json().catch(() => null)) as {
      postId?: unknown;
      imageUrl?: unknown;
    } | null;

    if (!body || typeof body !== "object") {
      return errorBody("A JSON body is required", "INVALID_BODY", 400);
    }

    const source = await resolveImageSource(body, req);
    if ("status" in source) {
      return errorBody(source.error, source.code, source.status);
    }

    const tags = await requestAutoTags(source.imageUrl);
    if (!tags) {
      return errorBody(
        "Auto-tagging is unavailable right now. Try again later.",
        "AUTO_TAG_UNAVAILABLE",
        502,
      );
    }

    return NextResponse.json({ tags });
  } catch (error) {
    console.error("Error running auto-tagging:", error);
    return errorBody(
      "Auto-tagging failed. Please try again.",
      "AUTO_TAG_FAILED",
      500,
    );
  }
}

type ImageSource =
  | { imageUrl: string }
  | { error: string; code: string; status: number };

/**
 * Resolves the image the sidecar should look at, enforcing the SSRF allow-list
 * for both input forms. `postId` wins when both are present.
 */
async function resolveImageSource(
  body: { postId?: unknown; imageUrl?: unknown },
  req: NextRequest,
): Promise<ImageSource> {
  const origin = new URL(req.url).origin;

  if (body.postId !== undefined && body.postId !== null) {
    const postId = Number(body.postId);
    if (!Number.isInteger(postId) || postId <= 0) {
      return { error: "postId must be a positive integer", code: "INVALID_POST_ID", status: 400 };
    }

    const post = await Post.findOne({ id: postId })
      .select("id imageUrl thumbnailUrl")
      .lean();

    if (!post) {
      return { error: "Post not found", code: "POST_NOT_FOUND", status: 404 };
    }

    const candidate =
      (post as { imageUrl?: string }).imageUrl ||
      (post as { thumbnailUrl?: string }).thumbnailUrl ||
      "";

    if (!isAllowedAutoTagImageUrl(candidate)) {
      return {
        error: "The stored image is not in an allowed location",
        code: "IMAGE_NOT_ALLOWED",
        status: 400,
      };
    }

    const absolute = toAbsoluteAutoTagImageUrl(candidate, { origin });
    if (!absolute) {
      return {
        error: "The image URL cannot be resolved to a public address",
        code: "IMAGE_NOT_RESOLVABLE",
        status: 400,
      };
    }
    return { imageUrl: absolute };
  }

  if (body.imageUrl !== undefined && body.imageUrl !== null) {
    if (typeof body.imageUrl !== "string") {
      return { error: "imageUrl must be a string", code: "INVALID_IMAGE_URL", status: 400 };
    }
    if (!isAllowedAutoTagImageUrl(body.imageUrl)) {
      return {
        error:
          "Only same-origin /uploads/ paths and https://f0ck.org URLs are allowed",
        code: "IMAGE_NOT_ALLOWED",
        status: 400,
      };
    }
    const absolute = toAbsoluteAutoTagImageUrl(body.imageUrl, { origin });
    if (!absolute) {
      return {
        error: "The image URL cannot be resolved to a public address",
        code: "IMAGE_NOT_RESOLVABLE",
        status: 400,
      };
    }
    return { imageUrl: absolute };
  }

  return {
    error: "Either postId or imageUrl is required",
    code: "MISSING_SOURCE",
    status: 400,
  };
}
