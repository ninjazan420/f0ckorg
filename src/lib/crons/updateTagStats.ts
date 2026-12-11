import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import { getStartOfDay, getStartOfWeek } from "@/lib/timezone";

export async function updateTagStats(): Promise<{
  success: boolean;
  updatedTagCount: number;
}> {
  console.log("Starting scheduled tag statistics update...");

  try {
    await dbConnect();

    const today = getStartOfDay();
    const weekStart = getStartOfWeek();

    const tags = await Tag.find({});
    console.log(`Updating statistics for ${tags.length} tags...`);

    let updatedCount = 0;

    for (const tag of tags) {
      try {
        const [postsToday, postsThisWeek, totalPosts] = await Promise.all([
          Post.countDocuments({ tags: tag.name, createdAt: { $gte: today } }),
          Post.countDocuments({
            tags: tag.name,
            createdAt: { $gte: weekStart },
          }),
          Post.countDocuments({ tags: tag.name }),
        ]);

        await Tag.findByIdAndUpdate(tag._id, {
          newPostsToday: postsToday,
          newPostsThisWeek: postsThisWeek,
          postsCount: totalPosts,
        });

        updatedCount++;
      } catch (tagError) {
        console.error(`Error updating tag ${tag.name}:`, tagError);
      }
    }

    console.log(`Successfully updated ${updatedCount} of ${tags.length} tags.`);
    return { success: true, updatedTagCount: updatedCount };
  } catch (error) {
    console.error("Error in tag statistics update:", error);
    return { success: false, updatedTagCount: 0 };
  }
}
