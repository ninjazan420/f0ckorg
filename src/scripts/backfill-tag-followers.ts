/**
 * Backfill `Tag.followersCount` from the source of truth (`User.tags`).
 *
 * Usage:
 *   Dry run (default, writes nothing):
 *     MONGODB_URI=... npx tsx src/scripts/backfill-tag-followers.ts
 *   Apply:
 *     MONGODB_URI=... npx tsx src/scripts/backfill-tag-followers.ts --apply
 *
 * Aggregation counts how many users reference each tag id in `User.tags`,
 * then sets `Tag.followersCount` to that exact number (tags with no
 * followers are reset to 0). Always prints a summary table in dry-run mode.
 */
import mongoose from "mongoose";
import Tag from "../models/Tag";
import User from "../models/User";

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
    const counts = await User.aggregate([
      { $unwind: "$tags" },
      { $group: { _id: "$tags", count: { $sum: 1 } } },
    ]);
    const wanted = new Map<string, number>(
      counts.map((row) => [String(row._id), row.count]),
    );
    console.log(`Found ${wanted.size} tags with at least one follower`);

    const tags = await Tag.find({}).select("_id name followersCount").lean();
    let updated = 0;
    let unchanged = 0;
    for (const tag of tags) {
      const id = String(tag._id);
      const want = wanted.get(id) ?? 0;
      const have = typeof tag.followersCount === "number" ? tag.followersCount : 0;
      if (have === want) {
        unchanged += 1;
        continue;
      }
      if (APPLY) {
        await Tag.updateOne({ _id: tag._id }, { $set: { followersCount: want } });
      } else {
        console.log(`  ${tag.name}: ${have} -> ${want}`);
      }
      updated += 1;
    }

    console.log(
      `${APPLY ? "Updated" : "Would update"} ${updated} tags, ${unchanged} already correct.`,
    );
    if (!APPLY) {
      console.log("Re-run with --apply to write changes.");
    }
  } catch (error) {
    console.error("Backfill failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();
