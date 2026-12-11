import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { revalidatePath } from "next/cache";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import ModLog from "@/models/ModLog";
import {
  normalizeTagName,
  resolveAlias,
  validateRelations,
} from "@/lib/tag-relations";

/**
 * Staff-only tag relations API.
 *
 * GET  /api/admin/tags/relations?tag=<name|id|alias>
 *      -> { tag: { id, name, type, aliases, implies } }
 * GET  /api/admin/tags/relations?search=<text>&limit=<n>
 *      -> { tags: [{ name, type, aliases, implies }] } (only tags with relations)
 * PUT  /api/admin/tags/relations
 *      body: { tag: string, aliases?: string[], implies?: string[] }
 *      -> { message, tag: { id, name, aliases, implies } }
 *
 * Both verbs require an admin or moderator session. PUT validates through the
 * pure `validateRelations` helper and writes one ModLog entry with the before /
 * after state.
 */

const STAFF_ROLES = ["admin", "moderator"] as const;

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function requireStaff() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return {
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    } as const;
  }
  if (
    !session.user.role ||
    !(STAFF_ROLES as readonly string[]).includes(session.user.role)
  ) {
    return {
      error: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    } as const;
  }
  return { session } as const;
}

/** Exact canonical match first (name / slug), then alias resolution. */
async function findTag(raw: string) {
  const name = normalizeTagName(raw);
  if (!name) return null;
  const exact = await Tag.findOne({ $or: [{ name }, { id: name }] });
  if (exact) return exact;
  return Tag.findOne({ aliases: name });
}

function serializeTag(tag: any) {
  return {
    id: tag.id || tag._id?.toString?.(),
    name: tag.name,
    type: tag.type ?? null,
    aliases: Array.isArray(tag.aliases) ? tag.aliases : [],
    implies: Array.isArray(tag.implies) ? tag.implies : [],
  };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff();
    if ("error" in auth) return auth.error;

    await dbConnect();

    const { searchParams } = new URL(request.url);
    const tagParam = searchParams.get("tag");

    if (tagParam) {
      const tag = await findTag(tagParam);
      if (!tag) {
        return NextResponse.json({ error: "Tag not found" }, { status: 404 });
      }
      return NextResponse.json({ tag: serializeTag(tag) });
    }

    const search = normalizeTagName(searchParams.get("search") || "");
    const parsedLimit = parseInt(searchParams.get("limit") || "50", 10);
    const limit = Math.min(
      Math.max(Number.isFinite(parsedLimit) ? parsedLimit : 50, 1),
      200,
    );

    const query: Record<string, unknown> = {
      $or: [
        { aliases: { $exists: true, $ne: [] } },
        { implies: { $exists: true, $ne: [] } },
      ],
    };
    if (search) {
      query.name = { $regex: escapeRegex(search), $options: "i" };
    }

    const rows = await Tag.find(query)
      .select("name type aliases implies")
      .sort({ name: 1 })
      .limit(limit)
      .lean();

    return NextResponse.json({
      tags: rows.map((row: any) => ({
        name: row.name,
        type: row.type ?? null,
        aliases: Array.isArray(row.aliases) ? row.aliases : [],
        implies: Array.isArray(row.implies) ? row.implies : [],
      })),
    });
  } catch (error) {
    console.error("Error fetching tag relations:", error);
    return NextResponse.json(
      { error: "Failed to fetch tag relations" },
      { status: 500 },
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await requireStaff();
    if ("error" in auth) return auth.error;
    const session = auth.session;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 },
      );
    }

    const tagParam = typeof body.tag === "string" ? body.tag.trim() : "";
    if (!tagParam) {
      return NextResponse.json(
        { error: "tag is required" },
        { status: 400 },
      );
    }
    if (body.aliases === undefined && body.implies === undefined) {
      return NextResponse.json(
        { error: "Nothing to update: provide aliases and/or implies" },
        { status: 400 },
      );
    }
    if (body.aliases !== undefined && !Array.isArray(body.aliases)) {
      return NextResponse.json(
        { error: "aliases must be an array" },
        { status: 400 },
      );
    }
    if (body.implies !== undefined && !Array.isArray(body.implies)) {
      return NextResponse.json(
        { error: "implies must be an array" },
        { status: 400 },
      );
    }

    await dbConnect();

    const tag = await findTag(tagParam);
    if (!tag) {
      return NextResponse.json({ error: "Tag not found" }, { status: 404 });
    }

    // Existing relations of the other tags drive cycle + conflict detection.
    const [aliasRows, implicationRows, allNames] = await Promise.all([
      Tag.find(
        { aliases: { $exists: true, $ne: [] } },
        { name: 1, aliases: 1 },
      ).lean(),
      Tag.find(
        { implies: { $exists: true, $ne: [] } },
        { name: 1, implies: 1 },
      ).lean(),
      Tag.distinct("name"),
    ]);

    const aliasMap: Record<string, string> = {};
    for (const row of aliasRows) {
      const canonical = normalizeTagName((row as any).name);
      for (const rawAlias of (row as any).aliases ?? []) {
        const alias = normalizeTagName(rawAlias);
        if (alias && canonical && !aliasMap[alias]) aliasMap[alias] = canonical;
      }
    }

    const implicationMap: Record<string, string[]> = {};
    for (const row of implicationRows) {
      const key = normalizeTagName((row as any).name);
      if (!key || key === tag.name) continue; // its own list is replaced
      implicationMap[key] = ((row as any).implies ?? [])
        .map((value: unknown) => normalizeTagName(value))
        .filter(Boolean);
    }

    const knownNames = new Set(
      (allNames as unknown[]).map((name) => normalizeTagName(name)).filter(Boolean),
    );

    const nextAliases =
      body.aliases !== undefined ? body.aliases : tag.aliases ?? [];
    const nextImplies =
      body.implies !== undefined ? body.implies : tag.implies ?? [];

    const validation = validateRelations({
      tagName: tag.name,
      aliases: nextAliases,
      implies: nextImplies,
      existingAliases: aliasMap,
      existingImplications: implicationMap,
    });

    if (!validation.ok) {
      return NextResponse.json(
        { error: "Invalid tag relations", errors: validation.errors },
        { status: 400 },
      );
    }

    const errors: string[] = [];

    // An alias must not equal another real tag name (it would be shadowed by
    // the exact-name lookup) or another tag's alias (ambiguous resolution).
    for (const alias of validation.aliases) {
      if (alias !== tag.name && knownNames.has(alias)) {
        errors.push(`alias_conflicts_with_tag:${alias}`);
      }
      const owner = resolveAlias(alias, aliasMap);
      if (owner !== alias && owner !== tag.name) {
        errors.push(`alias_taken:${alias}`);
      }
    }

    // Implications resolve through the full alias chain and must point at a
    // real canonical tag.
    const resolvedImplies: string[] = [];
    for (const implied of validation.implies) {
      const canonical = resolveAlias(implied, aliasMap);
      if (canonical === tag.name) {
        errors.push(`self_implication:${implied}`);
        continue;
      }
      if (!knownNames.has(canonical)) {
        errors.push(`unknown_implied_tag:${implied}`);
        continue;
      }
      if (!resolvedImplies.includes(canonical)) resolvedImplies.push(canonical);
    }

    if (errors.length > 0) {
      return NextResponse.json(
        { error: "Invalid tag relations", errors },
        { status: 400 },
      );
    }

    const previousState = {
      aliases: [...(tag.aliases ?? [])],
      implies: [...(tag.implies ?? [])],
    };

    tag.aliases = validation.aliases;
    tag.implies = resolvedImplies;
    await tag.save();

    try {
      await ModLog.create({
        moderator: session.user.id,
        action: "tag_type_change",
        targetType: "tag",
        targetId: tag._id,
        reason: "Moderation - tag aliases/implications update",
        metadata: {
          previousState,
          newState: {
            aliases: [...(tag.aliases ?? [])],
            implies: [...(tag.implies ?? [])],
          },
        },
      });
    } catch (logError) {
      console.warn("Tag relations change not logged:", logError);
    }

    revalidatePath("/sitemap_tags.xml");
    revalidatePath(`/tag/${tag.name}`);

    return NextResponse.json({
      message: "Tag relations updated",
      tag: serializeTag(tag),
    });
  } catch (error) {
    console.error("Error updating tag relations:", error);
    return NextResponse.json(
      { error: "Failed to update tag relations" },
      { status: 500 },
    );
  }
}
