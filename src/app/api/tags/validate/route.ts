import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import { normalizeTagName } from "@/lib/tag-relations";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const tag = searchParams.get("tag");

    if (!tag) {
      return NextResponse.json(
        { error: "Tag parameter required" },
        { status: 400 },
      );
    }

    await dbConnect();

    const normalizedName = normalizeTagName(tag);
    if (!normalizedName) {
      return NextResponse.json(
        { error: "Tag parameter required" },
        { status: 400 },
      );
    }

    // Check if the tag exists - exact canonical match first, then aliases.
    // An alias resolves to its canonical tag so the client never creates a
    // duplicate tag for an alternate spelling.
    let tagExists = await Tag.findOne({
      $or: [{ name: normalizedName }, { id: normalizedName }],
    });
    if (!tagExists) {
      tagExists = await Tag.findOne({ aliases: normalizedName });
    }

    const canonicalName = tagExists ? tagExists.name : normalizedName;
    const isAlias = !!tagExists && tagExists.name !== normalizedName;

    // Count posts under the typed name, the canonical name and every alias:
    // legacy posts may still carry an alternate spelling until a merge.
    const postNames = [
      ...new Set([
        normalizedName,
        canonicalName,
        ...(tagExists?.aliases ?? []),
      ]),
    ];
    const postsWithTag = await Post.countDocuments({ tags: { $in: postNames } });

    return NextResponse.json({
      tagExists: !!tagExists,
      hasPostsWithTag: postsWithTag > 0,
      postsCount: postsWithTag,
      type: tagExists ? (tagExists.type ?? null) : null,
      canonicalName,
      isAlias,
    });
  } catch (error) {
    console.error("Error validating tag:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
