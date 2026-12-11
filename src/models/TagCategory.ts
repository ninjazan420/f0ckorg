import mongoose, { Schema } from "mongoose";

export interface ITagCategory extends mongoose.Document {
  name: string;
  owner: mongoose.Types.ObjectId;
  color: string | null;
  /** Tag favorites (Tag _ids) grouped in this category. */
  tagIds: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const TagCategorySchema = new Schema<ITagCategory>(
  {
    name: {
      type: String,
      required: [true, "Category name is required"],
      trim: true,
      minlength: 1,
      maxlength: 50,
    },
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    color: {
      type: String,
      default: null,
      validate: {
        validator: function (v: string | null) {
          return v === null || /^#[0-9a-fA-F]{6}$/.test(v);
        },
        message: "Color must be a hex value like #a855f7 or null.",
      },
    },
    tagIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "Tag",
      },
    ],
  },
  {
    timestamps: true,
  },
);

// One owner cannot have two categories with the same name.
TagCategorySchema.index({ owner: 1, name: 1 }, { unique: true });

TagCategorySchema.set("toJSON", {
  virtuals: true,
  transform: function (doc, ret: any) {
    ret.id = ret._id?.toString();
    ret._id = undefined;
    ret.__v = undefined;
    return ret;
  },
});
TagCategorySchema.set("toObject", { virtuals: true });

export default mongoose.models.TagCategory ||
  mongoose.model<ITagCategory>("TagCategory", TagCategorySchema);
