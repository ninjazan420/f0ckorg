import mongoose from "mongoose";

interface IPost extends mongoose.Document {
  id: number;
  numericId: number;
  title: string;
  description: string;
  imageUrl: string;
  thumbnailUrl: string;
  /** Where the image came from (http(s) URL of the original source). */
  source?: string;
  author: mongoose.Types.ObjectId;
  /** Name des originalen Uploaders (für migrierte Posts ohne User-Account) */
  uploaderName?: string;
  contentRating: "safe" | "sketchy" | "unsafe";
  tags: string[];
  meta: {
    width: number;
    height: number;
    size: number;
    format: string;
    source: string | null;
    isVideo: boolean;
    /** Animierter Upload (GIF/APNG/animiertes WebP). Persistiert in processUpload. */
    isAnimated?: boolean;
    /** Echte Videolänge in Sekunden (0/unbekannt → JSON-LD-Feld entfällt). */
    duration?: number;
    /** 64-bit difference hash (16 hex chars) for duplicate detection. */
    imageHash?: string;
    /** 16-bit bands of `imageHash`, indexed for candidate lookup. */
    imageHashBands?: string[];
    /** 0..100 heuristic upload spam score (see src/lib/upload-spam.ts). */
    spamScore?: number;
    /** Human-readable reasons behind `spamScore`. */
    spamReasons?: string[];
  };
  /**
   * Top-level Spiegel von meta.isAnimated für das Frontend
   * (PostDetails/Lightbox lesen `post.isAnimated`).
   */
  isAnimated?: boolean;
  stats: {
    views: number;
    likes: number;
    dislikes: number;
    comments: number;
    favorites: number;
  };
  createdAt: Date;
  updatedAt: Date;
  hasCommentsDisabled?: boolean;
  isPinned?: boolean;
  isAd?: boolean;
}

const postSchema = new mongoose.Schema(
  {
    id: {
      type: Number,
      unique: true,
    },
    numericId: {
      type: Number,
      unique: true,
    },
    title: {
      type: String,
      required: [true, "Title is required"],
    },
    description: {
      type: String,
      default: "",
    },
    imageUrl: {
      type: String,
      default: "",
    },
    thumbnailUrl: {
      type: String,
      default: "",
    },
    // Where the image came from (http(s) URL of the original source).
    source: {
      type: String,
      maxlength: 500,
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
      default: null,
    },
    uploaderName: {
      type: String,
      default: null,
    },
    contentRating: {
      type: String,
      enum: ["safe", "sketchy", "unsafe"],
      default: "safe",
    },
    tags: [
      {
        type: String,
      },
    ],
    meta: {
      width: { type: Number, default: 0 },
      height: { type: Number, default: 0 },
      size: { type: Number, default: 0 },
      format: { type: String, default: "jpeg" },
      source: { type: String, default: null },
      isVideo: { type: Boolean, default: false },
      isAnimated: { type: Boolean, default: false },
      duration: { type: Number, default: 0 },
      imageHash: { type: String, default: null },
      imageHashBands: { type: [String], default: [], index: true },
      spamScore: { type: Number, default: 0, min: 0, max: 100 },
      spamReasons: { type: [String], default: [] },
    },
    isAnimated: { type: Boolean, default: false },
    stats: {
      views: { type: Number, default: 0 },
      likes: { type: Number, default: 0 },
      dislikes: { type: Number, default: 0 },
      comments: { type: Number, default: 0 },
      favorites: { type: Number, default: 0 },
    },
    likedBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
    dislikedBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
    hasCommentsDisabled: {
      type: Boolean,
      default: false,
    },
    isPinned: {
      type: Boolean,
      default: false,
    },
    isAd: {
      type: Boolean,
      default: false,
    },
    reports: [
      {
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        reason: {
          type: String,
          required: true,
        },
        createdAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },
  {
    timestamps: true,
  },
);

// Pre-save middleware for automatic ID generation.
// KANONISCHE REGEL: `id` ist die URL-ID, `numericId` ist ein Legacy-Spiegel
// (numericId === id). Beide werden aus EINER einzigen max-Abfrage abgeleitet,
// damit sie unter Nebenläufigkeit nicht driften. Falls nur eines gesetzt ist,
// wird das andere gespiegelt statt unabhängig neu zu vergeben.
postSchema.pre("save", async function (this: any) {
  if (this.isNew && (this.id == null || this.numericId == null)) {
    const mirror = this.id ?? this.numericId;
    if (mirror != null) {
      // Eines ist gesetzt (z.B. via insertMany/Seed) → spiegeln, kein max+1.
      this.id = mirror;
      this.numericId = mirror;
    } else {
      const lastPost = await mongoose
        .model("Post")
        .findOne({}, { id: 1 })
        .sort({ id: -1 })
        .select("id")
        .lean();
      const next = ((lastPost as any)?.id || 0) + 1;
      this.id = next;
      this.numericId = next;
    }
  }

  // Normalize Tags
  if (this.isModified("tags")) {
    this.tags = this.tags.map((tag: string) =>
      tag.toLowerCase().trim().replace(/\s+/g, "_"),
    );

    // Remove duplicates
    this.tags = [...new Set(this.tags)];

    console.log("Normalized post tags:", this.tags);
  }
});

// Pre-findOneAndUpdate hook for upsert operations - only run on upsert
postSchema.pre("findOneAndUpdate", async function () {
  const options = this.getOptions();

  // Only run this hook for upsert operations
  if (!options.upsert) return;

  const update = this.getUpdate() as mongoose.UpdateQuery<any> | null;

  if (!update) return;

  // Check if id is already set in $setOnInsert
  const hasIdInUpdate =
    update.$setOnInsert && (update.$setOnInsert as any).id !== undefined;
  const hasNumericIdInUpdate =
    update.$setOnInsert && (update.$setOnInsert as any).numericId !== undefined;

  // Kanonisch: beide aus EINER max(id)-Abfrage ableiten, numericId spiegelt id.
  if (!hasIdInUpdate || !hasNumericIdInUpdate) {
    const preset = hasIdInUpdate
      ? (update.$setOnInsert as any).id
      : hasNumericIdInUpdate
        ? (update.$setOnInsert as any).numericId
        : undefined;
    let next: number;
    if (preset !== undefined) {
      next = preset;
    } else {
      const lastPost = await mongoose
        .model("Post")
        .findOne({}, { id: 1 })
        .sort({ id: -1 })
        .lean();
      next = (lastPost ? (lastPost as any).id + 1 : 1) as number;
    }

    // Always use $setOnInsert for upserts - only newly inserted docs get an ID
    (update as any).$setOnInsert = (update as any).$setOnInsert || {};
    if (!hasIdInUpdate) (update as any).$setOnInsert.id = next;
    if (!hasNumericIdInUpdate)
      (update as any).$setOnInsert.numericId = hasIdInUpdate
        ? (update as any).$setOnInsert.id
        : next;
    // Falls nur numericId gesetzt war, id spiegeln
    if (hasNumericIdInUpdate && !hasIdInUpdate) {
      (update as any).$setOnInsert.id = (update as any).$setOnInsert.numericId;
    }
  }
});

const Post = mongoose.models.Post || mongoose.model<IPost>("Post", postSchema);

export default Post;
