import mongoose from "mongoose";

/**
 * When a post entered this pool. Additive to `posts` (which stays the plain
 * ObjectId[] membership list): pools created before this field existed have
 * no entries here and their new-item counters fall back to Post.createdAt
 * (see src/lib/pool-stats.ts).
 */
interface IPoolPostMeta {
  postId: mongoose.Types.ObjectId;
  addedAt: Date;
}

interface IPool extends mongoose.Document {
  name: string;
  description: string;
  /** Null when the creator deleted their account (pool stays anonymous). */
  creator: mongoose.Types.ObjectId | null;
  contributors: mongoose.Types.ObjectId[];
  posts: mongoose.Types.ObjectId[];
  postsWithMeta: IPoolPostMeta[];
  contentRating: "safe" | "sketchy" | "unsafe";
  isPublic: boolean;
  coverImage?: string;
  stats: {
    views: number;
    itemCount: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

const poolPostMetaSchema = new mongoose.Schema(
  {
    postId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Post",
      required: true,
    },
    addedAt: {
      type: Date,
      required: true,
    },
  },
  { _id: false },
);

const poolSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Pool name is required"],
      trim: true,
      minlength: 1,
      maxlength: 100,
    },
    description: {
      type: String,
      default: "",
      maxlength: 500,
    },
    creator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
      default: null,
    },
    contributors: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    posts: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Post",
      },
    ],
    // Additive per-post admission stamps (see IPoolPostMeta). Managed by the
    // add/remove-post pool routes alongside `posts`; `posts` itself is
    // unchanged in meaning and remains the membership source of truth.
    postsWithMeta: {
      type: [poolPostMetaSchema],
      default: [],
    },
    contentRating: {
      type: String,
      enum: ["safe", "sketchy", "unsafe"],
      default: "safe",
    },
    isPublic: {
      type: Boolean,
      default: true,
    },
    coverImage: {
      type: String,
      default: null,
    },
    stats: {
      views: { type: Number, default: 0 },
    },
  },
  {
    timestamps: true,
  },
);

poolSchema.virtual("itemCount").get(function () {
  return this.posts?.length || 0;
});

poolSchema.set("toJSON", {
  virtuals: true,
  transform: function (doc, ret: any) {
    ret.id = ret._id?.toString();
    ret._id = undefined;
    ret.__v = undefined;
    return ret;
  },
});
poolSchema.set("toObject", { virtuals: true });

const Pool = mongoose.models.Pool || mongoose.model<IPool>("Pool", poolSchema);

export default Pool;
