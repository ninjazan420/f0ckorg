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

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/user/tag-categories/[id] — read one own category. */
export async function GET(req: Request, { params }: Ctx) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return createErrorResponse("Invalid category ID");
    }
    await dbConnect();
    const category = await TagCategory.findOne({
      _id: id,
      owner: session.user.id,
    })
      .populate("tagIds", "name type")
      .lean();
    if (!category) {
      return createErrorResponse("Category not found", 404);
    }
    return NextResponse.json({ category: serialize(category) });
  });
  return handler(req);
}

/**
 * PUT /api/user/tag-categories/[id] { name?, color?, tagIds? } — Premium only.
 */
export async function PUT(req: Request, { params }: Ctx) {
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
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return createErrorResponse("Invalid category ID");
    }
    const body = await req.json().catch(() => null);
    await dbConnect();
    const category = await TagCategory.findOne({
      _id: id,
      owner: session.user.id,
    });
    if (!category) {
      return createErrorResponse("Category not found", 404);
    }

    if (body?.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return createErrorResponse("Category name cannot be empty");
      if (name.length > NAME_MAX) {
        return createErrorResponse("Category name must be 50 characters or less");
      }
      const clash = await TagCategory.findOne({
        owner: session.user.id,
        name,
        _id: { $ne: category._id },
      }).lean();
      if (clash) {
        return createErrorResponse("Category with this name already exists", 409);
      }
      category.name = name;
    }
    if (body?.color !== undefined) {
      if (body.color !== null && !COLOR_RE.test(String(body.color))) {
        return createErrorResponse("Color must be a hex value like #a855f7");
      }
      category.color = body.color;
    }
    if (body?.tagIds !== undefined) {
      if (!Array.isArray(body.tagIds)) {
        return createErrorResponse("tagIds must be an array");
      }
      const validTagIds = body.tagIds.filter((t: unknown) =>
        mongoose.Types.ObjectId.isValid(String(t)),
      );
      if (validTagIds.length !== body.tagIds.length) {
        return createErrorResponse("One or more tag IDs are invalid");
      }
      const found = await Tag.countDocuments({ _id: { $in: validTagIds } });
      if (validTagIds.length > 0 && found !== validTagIds.length) {
        return createErrorResponse("One or more tags do not exist");
      }
      category.tagIds = validTagIds;
    }

    await category.save();
    await category.populate("tagIds", "name type");
    return NextResponse.json({
      message: "Category updated successfully",
      category: serialize(category.toObject()),
    });
  });
  return handler(req);
}

/** DELETE /api/user/tag-categories/[id] — Premium only. */
export async function DELETE(req: Request, { params }: Ctx) {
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
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return createErrorResponse("Invalid category ID");
    }
    await dbConnect();
    const deleted = await TagCategory.findOneAndDelete({
      _id: id,
      owner: session.user.id,
    });
    if (!deleted) {
      return createErrorResponse("Category not found", 404);
    }
    return NextResponse.json({ message: "Category deleted successfully" });
  });
  return handler(req);
}
