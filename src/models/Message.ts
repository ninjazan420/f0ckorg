import mongoose from "mongoose";

export interface IAttachment {
  url: string;
  name: string;
  size: number;
  mime: string;
}

export interface IMessage extends mongoose.Document {
  conversation: mongoose.Types.ObjectId;
  sender: mongoose.Types.ObjectId;
  /**
   * Plaintext content — only present on documents written before at-rest
   * encryption existed (and when encryption is disabled). Read-only for
   * legacy rows: `readMessageContent()` in `@/lib/message-view` is the single
   * source of truth for message text.
   */
  content: string;
  /**
   * AES-256-GCM ciphertext of `content` ("v1." + base64url(iv|tag|ct)).
   * Empty for attachment-only messages and when encryption is unconfigured.
   * See `@/lib/message-crypto`.
   */
  contentEncrypted: string | null;
  attachments: IAttachment[];
  read: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const attachmentSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: Number, required: true, min: 1 },
    mime: { type: String, required: true },
  },
  { _id: false },
);

const messageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    content: {
      type: String,
      default: "",
      maxlength: 2000,
    },
    // Encrypted at rest (AES-256-GCM). Kept separate from `content` so legacy
    // plaintext rows stay readable while new rows store ciphertext only.
    // Migration of leftover plaintext rows happens lazily on read — see
    // `migrateLegacyContent()` in `@/lib/message-view`.
    contentEncrypted: {
      type: String,
      default: null,
    },
    attachments: {
      type: [attachmentSchema],
      default: [],
    },
    read: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  { timestamps: true },
);

messageSchema.index({ conversation: 1, createdAt: -1 });
messageSchema.index({ sender: 1, createdAt: -1 });

const Message =
  mongoose.models.Message || mongoose.model<IMessage>("Message", messageSchema);

export default Message;
