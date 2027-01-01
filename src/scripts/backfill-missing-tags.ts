/**
 * Backfill Tag documents that are referenced by posts but no longer exist.
 *
 * Usage:
 *   Dry run (default, writes nothing):
 *     MONGODB_URI=... npx tsx src/scripts/backfill-missing-tags.ts
 *   Apply:
 *     MONGODB_URI=... npx tsx src/scripts/backfill-missing-tags.ts --apply
 *
 * Legacy/admin deletes could remove a Tag document while the tag name stayed
 * in `Post.tags`, so every post chip linked to a 404 `/tag/<name>` URL. This
 * recreates the missing canonical tag documents (never modifies existing
 * tags) and fills `postsCount` from the actual post collection.
 */
import mongoose from "mongoose";
import Post from "../models/Post";
import Tag from "../models/Tag";

const MONGODB_URI = process.env.MONGODB_URI || "";
const APPLY = process.argv.includes("--apply");

async function main() {
  if (!MONGODB_URI) {
    console.error("MONGODB_URI is required");
    process.exit(1);
  }
  await mongoose.connect(MONGODB_URI);
  console.log(`Connected to MongoDB (${APPLY ? "APPLY" : "DRY-RUN"})`);

  try {
    const rows = await Post.aggregate<{
      _id: string;
      postsCount: number;
    }>([
      { $unwind: "$tags" },
      {
        $project: {
          name: {
            $cond: [{ $eq: [{ $type: "$tags" }, "string"] }, "$tags", "$tags.name"],
          },
        },
      },
      { $match: { name: { $type: "string", $ne: "" } } },
      { $group: { _id: "$name", postsCount: { $sum: 1 } } },
    ]);

    const existingDocs = await Tag.find(
      {},
      { name: 1, aliases: 1 },
    ).lean();
    const known = new Set<string>();
    for (const doc of existingDocs) {
      if (typeof doc.name === "string") known.add(doc.name);
      for (const alias of (doc as { aliases?: unknown[] }).aliases ?? []) {
        if (typeof alias === "string") known.add(alias);
      }
    }

    const missing = rows.filter((row) => !known.has(row._id));
    console.log(`Posts reference ${rows.length} tags; ${missing.length} missing.`);
    for (const row of missing) {
      console.log(`  ${row._id} (${row.postsCount} post${row.postsCount === 1 ? "" : "s"})`);
    }
    if (!APPLY || missing.length === 0) return;

    let created = 0;
    for (const row of missing) {
      const name = row._id.trim().toLowerCase();
      if (!name) continue;
      const exists = await Tag.findOne({ name });
      if (exists) continue;
      await Tag.create({
        id: name,
        name,
        type: null,
        postsCount: row.postsCount,
        creator: null,
      });
      created += 1;
    }
    console.log(`Created ${created} tag document${created === 1 ? "" : "s"}.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("backfill-missing-tags failed:", error);
  process.exit(1);
});
