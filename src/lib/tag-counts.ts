import mongoose from "mongoose";
import Tag from "@/models/Tag";
import User from "@/models/User";

/**
 * Self-healing tag follower counts.
 *
 * `Tag.followersCount` is a denormalized counter maintained on follow/unfollow,
 * but tags followed before the counter existed read 0 forever ("Following" next
 * to "0 followers"). These helpers reconcile the counter with the real number
 * of `User.tags` references on read and persist the repair, so no manual
 * backfill step is ever needed.
 */

export async function healTagFollowersCount(
  tagId: mongoose.Types.ObjectId | string,
): Promise<number> {
  const tag = await Tag.findById(tagId).select("_id followersCount").lean();
  if (!tag) return 0;
  const current = tag.followersCount ?? 0;
  if (current > 0) return current;
  const real = await User.countDocuments({ tags: tag._id });
  if (real !== current) {
    await Tag.findByIdAndUpdate(tag._id, { $set: { followersCount: real } });
  }
  return real;
}

/**
 * Batched variant for list pages: one aggregation + one bulk write, and only
 * when at least one tag of the page has a zero counter.
 */
export async function healTagFollowersCounts(
  tagIds: Array<mongoose.Types.ObjectId | string>,
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const ids = tagIds.map((id) => new mongoose.Types.ObjectId(id));
  if (ids.length === 0) return result;
  const rows = await User.aggregate([
    { $match: { tags: { $in: ids } } },
    { $unwind: "$tags" },
    { $match: { tags: { $in: ids } } },
    { $group: { _id: "$tags", n: { $sum: 1 } } },
  ]);
  const byId = new Map<string, number>(
    rows.map((r) => [r._id.toString(), r.n as number]),
  );
  const bulk = ids.map((id) => {
    const n = byId.get(id.toString()) ?? 0;
    result.set(id.toString(), n);
    return {
      updateOne: {
        filter: { _id: id, $or: [{ followersCount: 0 }, { followersCount: { $exists: false } }] },
        update: { $set: { followersCount: n } },
      },
    };
  });
  await Tag.bulkWrite(bulk);
  return result;
}
