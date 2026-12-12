import mongoose from "mongoose";
import { hashBands } from "@/lib/image-hash";

/**
 * Perceptual hashes that must never be uploaded again (known spam, abuse
 * material, tracking pixels). Hashes are stored as 16 hex chars plus four
 * 16-bit bands so the upload path can find candidates with an indexed query
 * before running the exact Hamming distance.
 */
export interface IImageHashBlocklist extends mongoose.Document {
  hash: string;
  bands: string[];
  reason: string;
  source?: string;
  addedBy?: mongoose.Types.ObjectId;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const imageHashBlocklistSchema = new mongoose.Schema(
  {
    hash: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[0-9a-f]{16}$/,
    },
    bands: {
      type: [String],
      default: [],
      index: true,
    },
    reason: {
      type: String,
      default: "",
      maxlength: 300,
    },
    source: {
      type: String,
      default: "manual",
      maxlength: 100,
    },
    addedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true },
);

imageHashBlocklistSchema.pre("validate", function () {
  if (this.hash) {
    this.hash = this.hash.toLowerCase();
    this.bands = hashBands(this.hash);
  }
});

const ImageHashBlocklist =
  mongoose.models.ImageHashBlocklist ||
  mongoose.model<IImageHashBlocklist>(
    "ImageHashBlocklist",
    imageHashBlocklistSchema,
  );

export default ImageHashBlocklist;
