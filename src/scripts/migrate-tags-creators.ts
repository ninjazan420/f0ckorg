import mongoose from "mongoose";
import Tag from "../models/Tag";
import User from "../models/User";

const MONGODB_URI = process.env.MONGODB_URI || "";

async function migrateTagCreators() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log("Connected to MongoDB");

    // Find all tags without creator
    const tagsWithoutCreator = await Tag.find({ creator: null });
    console.log(`Found ${tagsWithoutCreator.length} tags without creator`);

    // Default user for existing tags (e.g. admin)
    const adminUser = await User.findOne({ role: "admin" });

    if (!adminUser) {
      console.error("Admin user not found");
      return;
    }

    // Assign admin as creator to each tag
    for (const tag of tagsWithoutCreator) {
      tag.creator = adminUser._id;
      await tag.save();
      console.log(`Updated tag ${tag.name} with creator ${adminUser.username}`);
    }

    console.log("Migration completed");
  } catch (error) {
    console.error("Error during migration:", error);
  } finally {
    await mongoose.disconnect();
  }
}

migrateTagCreators();
