import mongoose, { Schema, Model } from "mongoose";
import { MAX_RELATION_NAME_LENGTH } from "../lib/tag-relations";
import { MAX_TAG_DESCRIPTION_LENGTH } from "../lib/tag-description";

export type TagType = "character" | "copyright" | "artist" | "meta";

export interface ITag extends mongoose.Document {
  id: string;
  name: string;
  type: TagType | null;
  postsCount: number;
  newPostsToday: number;
  newPostsThisWeek: number;
  /**
   * Number of users with this tag in `User.tags` (tag favorites).
   * Maintained incrementally by POST/DELETE /api/user/tags via `$inc`;
   * backfilled by `src/scripts/backfill-tag-followers.ts`.
   */
  followersCount: number;
  relatedTags: string[];
  /** Alternate spellings that resolve to this canonical tag. */
  aliases: string[];
  /** Tags automatically associated when this tag is used. */
  implies: string[];
  /**
   * Curated plain-text wiki text (no HTML). Written only by staff through
   * `PUT /api/tags/[id]`; empty means "no description yet".
   */
  description: string;
  creator: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

interface TagModel extends Model<ITag> {
  getInstance(): Promise<ITag>;
  getPopularTags(limit?: number): Promise<ITag[]>;
  findOrCreate(tagName: string, userId?: string): Promise<ITag | null>;
  updateStats(): Promise<boolean>;
}

function detectTagTypeFromName(name: string): TagType | null {
  const lower = name.toLowerCase();
  if (lower.startsWith("char:") || lower.startsWith("character:")) return "character";
  if (lower.startsWith("artist:")) return "artist";
  if (lower.startsWith("copyright:") || lower.startsWith("series:")) return "copyright";
  if (lower.startsWith("meta:") || lower.startsWith("general:")) return "meta";
  return null;
}

const TagSchema = new Schema<ITag>(
  {
    id: {
      type: String,
      unique: true,
      required: true,
    },
    name: {
      type: String,
      unique: true,
      required: [true, "Tag name is required"],
      lowercase: true,
      trim: true,
      validate: {
        validator: function (v: string) {
          return /^[a-z0-9äöüß_:-]+$/.test(v);
        },
        message: (props) =>
          `${props.value} is not a valid tag name. Use only lowercase letters, numbers, hyphens, underscores, and German umlauts.`,
      },
    },
    type: {
      type: String,
      enum: ["character", "copyright", "artist", "meta"],
      default: null,
    },
    creator: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    postsCount: {
      type: Number,
      default: 0,
    },
    followersCount: {
      type: Number,
      default: 0,
      min: 0,
      index: true,
    },
    newPostsToday: {
      type: Number,
      default: 0,
    },
    newPostsThisWeek: {
      type: Number,
      default: 0,
    },
    relatedTags: [
      {
        type: String,
        ref: "Tag",
      },
    ],
    aliases: [
      {
        type: String,
        lowercase: true,
        trim: true,
        maxlength: MAX_RELATION_NAME_LENGTH,
      },
    ],
    implies: [
      {
        type: String,
        lowercase: true,
        trim: true,
        maxlength: MAX_RELATION_NAME_LENGTH,
      },
    ],
    description: {
      type: String,
      trim: true,
      maxlength: MAX_TAG_DESCRIPTION_LENGTH,
      default: "",
    },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
  },
);

// Relation lookups: /tag/<alias> resolves through `aliases`, implication
// expansion reads `implies` per tag. Both are multikey indexes.
TagSchema.index({ aliases: 1 });
TagSchema.index({ implies: 1 });

// Middleware to generate ID if not provided.
// Mongoose 9 no longer passes a `next` callback to save middleware here, so
// the hook must not call `next()` (doing so broke Tag.create with
// "next is not a function" and left post tags without Tag documents).
TagSchema.pre("save", function (this: ITag) {
  if (!this.id) {
    this.id = this.name.toLowerCase().replace(/[^a-z0-9_:-]/g, "_");
  }
});

// Middleware to update post counts
TagSchema.methods.updateCounts = async function (this: ITag) {
  // This would be implemented to count posts with this tag
  // and update the newPostsToday and newPostsThisWeek fields
};

// Static method to get popular tags
TagSchema.statics.getPopularTags = async function (limit = 20) {
  return this.find().sort({ postsCount: -1 }).limit(limit);
};

// Static method to find or create tag
TagSchema.statics.findOrCreate = async function (
  tagName: string,
  userId?: string,
  tagType?: TagType,
) {
  if (!tagName || typeof tagName !== "string" || tagName.trim() === "") {
    console.error("Invalid tag name provided:", tagName);
    return null;
  }

  const normalized = tagName.toLowerCase().trim().replace(/\s+/g, "_");
  console.log("Normalized tag name:", normalized);

  try {
    // First try to find the tag
    let tag = await this.findOne({ name: normalized });

    if (!tag) {
      console.log("Tag not found, creating new tag:", normalized);

      // Create new tag with creator if provided
      const tagData: any = {
        id: normalized,
        name: normalized,
        type: tagType || detectTagTypeFromName(normalized),
      };

      // Füge den Creator hinzu, wenn eine User-ID vorhanden ist
      if (userId) {
        console.log("Setting creator ID for new tag:", userId);
        tagData.creator = userId;
      } else {
        console.log("No creator ID provided for tag");
      }

      tag = new this(tagData);

      try {
        await tag.save();
        console.log("Tag created successfully:", tag._id);
      } catch (saveError) {
        console.error("Error saving tag:", saveError);

        // Check if tag was created by another request in parallel
        tag = await this.findOne({ name: normalized });
        if (!tag) {
          throw saveError;
        } else {
          console.log("Tag was created in parallel, using existing tag");
        }
      }
    } else {
      console.log("Using existing tag:", tag._id);
    }

    return tag;
  } catch (error) {
    console.error("findOrCreate error:", error);
    throw error;
  }
};

// Neue statische Methode zum Aktualisieren der Tag-Statistiken
TagSchema.statics.updateStats = async function () {
  try {
    const Post = mongoose.model("Post");

    // Heute, diese Woche
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);
    weekStart.setHours(0, 0, 0, 0);

    // Alle Tags finden
    const tags = await this.find({});

    for (const tag of tags) {
      // Zähle Posts heute
      const postsToday = await Post.countDocuments({
        tags: tag.name,
        createdAt: { $gte: today },
      });

      // Zähle Posts diese Woche
      const postsThisWeek = await Post.countDocuments({
        tags: tag.name,
        createdAt: { $gte: weekStart },
      });

      // Zähle Gesamtanzahl der Posts
      const totalPosts = await Post.countDocuments({
        tags: tag.name,
      });

      // Tag aktualisieren
      await this.findByIdAndUpdate(tag._id, {
        newPostsToday: postsToday,
        newPostsThisWeek: postsThisWeek,
        postsCount: totalPosts,
      });
    }

    return true;
  } catch (error) {
    console.error("Error updating tag stats:", error);
    return false;
  }
};

// Stelle sicher, dass wir ein neues Schema erstellen, wenn das Modell nicht existiert
export default mongoose.models.Tag || mongoose.model<ITag>("Tag", TagSchema);
