import mongoose from "mongoose";
import crypto from "crypto";

export type ApiKeyScope = "read" | "full";

export interface IApiKey {
  _id: mongoose.Types.ObjectId;
  keyHash: string;
  userId: mongoose.Types.ObjectId;
  name: string;
  scope: ApiKeyScope;
  lastUsed: Date | null;
  createdAt: Date;
  expiresAt: Date | null;
  isActive: boolean;
  rateLimit: number;
}

/** Masked display format: first8...last4 (full key is only shown once at creation). */
export function maskApiKey(key: string): string {
  if (!key || key.length <= 12) return "••••";
  return `${key.substring(0, 8)}...${key.substring(key.length - 4)}`;
}

const apiKeySchema = new mongoose.Schema(
  {
    keyHash: {
      type: String,
      required: true,
      unique: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    scope: {
      type: String,
      enum: ["read", "full"],
      default: "full",
    },
    lastUsed: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    rateLimit: {
      type: Number,
      default: 30,
    },
  },
  {
    timestamps: true,
  },
);

apiKeySchema.set("toJSON", {
  transform: function (_doc: any, ret: any) {
    ret.id = ret._id?.toString();
    ret._id = undefined;
    ret.__v = undefined;
    ret.keyHash = undefined;
    if (ret.key) {
      ret.key = maskApiKey(ret.key);
    }
    return ret;
  },
});

apiKeySchema.set("toObject", { virtuals: true });

apiKeySchema.statics.generateKey = function (): { key: string; keyHash: string } {
  const raw = "f0ck_" + crypto.randomBytes(32).toString("hex");
  const keyHash = crypto.createHash("sha256").update(raw).digest("hex");
  return { key: raw, keyHash };
};

apiKeySchema.statics.hashKey = function (key: string): string {
  return crypto.createHash("sha256").update(key).digest("hex");
};

const ApiKey = mongoose.models.ApiKey || mongoose.model<IApiKey>("ApiKey", apiKeySchema);

export default ApiKey;
