import mongoose from "mongoose";
import DOMPurify from "isomorphic-dompurify";

interface IBlog extends mongoose.Document {
  title: string;
  slug: string;
  content: string;
  excerpt: string;
  /** Null when the author deleted their account. */
  author: mongoose.Types.ObjectId | null;
  tags: string[];
  published: boolean;
  featuredImage?: string;
  createdAt: Date;
  updatedAt: Date;
}

function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 200);
}

const blogSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    slug: {
      type: String,
      unique: true,
      index: true,
    },
    content: {
      type: String,
      required: true,
    },
    excerpt: {
      type: String,
      maxlength: 250,
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
      default: null,
    },
    tags: [
      {
        type: String,
        trim: true,
        lowercase: true,
        maxlength: 50,
      },
    ],
    published: {
      type: Boolean,
      default: false,
    },
    featuredImage: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

blogSchema.pre("validate", function () {
  if (this.title && (!this.slug || this.isModified("title"))) {
    let base = generateSlug(this.title);
    if (!base) base = "untitled";
    this.slug = base;
    this.title = DOMPurify.sanitize(this.title);
  }
  if (this.content && this.isModified("content")) {
    this.content = DOMPurify.sanitize(this.content);
  }
  if (this.content && (!this.excerpt || this.isModified("content"))) {
    this.excerpt = this.content.replace(/[#*`[\]]/g, "").slice(0, 200);
  }
});

blogSchema.set("toJSON", {
  transform: function (_doc, ret: Record<string, unknown>) {
    ret.id = ret._id?.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

const Blog =
  mongoose.models.Blog || mongoose.model<IBlog>("Blog", blogSchema);

export default Blog;
