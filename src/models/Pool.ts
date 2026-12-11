import mongoose from "mongoose";

interface IPool extends mongoose.Document {
  name: string;
  description: string;
  creator: mongoose.Types.ObjectId;
  contributors: mongoose.Types.ObjectId[];
  posts: mongoose.Types.ObjectId[];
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
      required: true,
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
