import { withAuth, createErrorResponse } from "@/lib/api-utils";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import TagCategory from "@/models/TagCategory";
import { isPremiumUser } from "@/lib/premium-access";
import { NextResponse } from "next/server";
import mongoose from "mongoose";

const NAME_MAX = 50;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function serialize(c: any) {
  return {
    id: c._id?.toString(),
    name: c.name,
    color: c.color ?? null,
    tags: (c.tagIds ?? []).map((t: any) => ({
      id: t._id?.toString?.() ?? String(t),
      name: t.name ?? String(t),
      type: t.type ?? null,
    })),
    tagCount: c.tagIds?.length ?? 0,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

/**
 * GET /api/user/tag-categories — list own custom tag categories.
 * Reading is allowed for every logged-in user; creation/updates are Premium.
 */
export async function GET(req: Request) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    await dbConnect();
    const categories = await TagCategory.find({ owner: session.user.id })
      .populate("tagIds", "name type")
      .sort({ createdAt: 1 })
      .lean();
    const premium = await isPremiumUser(session.user.id);
    return NextResponse.json({
      categories: categories.map(serialize),
      total: categories.length,
      premium,
    });
  });
  return handler(req);
}

/**
 * POST /api/user/tag-categories { name, color?, tagIds? } — Premium only.
 * Custom tag categories are a Premium feature; free tier gets 403.
 */
export async function POST(req: Request) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    if (!(await isPremiumUser(session.user.id))) {
      return NextResponse.json(
        {
          error:
            "Custom tag categories require Premium. Upgrade to organize favorites into categories!",
        },
        { status: 403 },
      );
    }

    const body = await req.json().catch(() => null);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const color = body?.color ?? null;
    const tagIds = Array.isArray(body?.tagIds) ? body.tagIds : [];

    if (!name) {
      return createErrorResponse("Category name is required");
    }
    if (name.length > NAME_MAX) {
      return createErrorResponse("Category name must be 50 characters or less");
    }
    if (color !== null && !COLOR_RE.test(color)) {
      return createErrorResponse("Color must be a hex value like #a855f7");
    }

    await dbConnect();

    const existing = await TagCategory.findOne({
      owner: session.user.id,
      name,
    }).lean();
    if (existing) {
      return createErrorResponse("Category with this name already exists", 409);
    }

    const validTagIds = tagIds.filter((t: unknown) =>
      mongoose.Types.ObjectId.isValid(String(t)),
    );
    if (validTagIds.length > 0) {
      const found = await Tag.countDocuments({
        _id: { $in: validTagIds },
      });
      if (found !== validTagIds.length) {
        return createErrorResponse("One or more tags do not exist");
      }
    }

    const category = await TagCategory.create({
      name,
      owner: session.user.id,
      color,
      tagIds: validTagIds,
    });
    await category.populate("tagIds", "name type");

    return NextResponse.json(
      {
        message: "Category created successfully",
        category: serialize(category.toObject()),
      },
      { status: 201 },
    );
  });
  return handler(req);
}
