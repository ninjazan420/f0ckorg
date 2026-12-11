/**
 * Serialisation helpers that turn stored Message documents into the shapes the
 * messages API returns. Centralising this keeps the at-rest decryption
 * (`readMessageContent`) in exactly one place per read path, so no route can
 * accidentally hand plaintext ciphertext to a client — or plaintext from the
 * legacy field when the encrypted one exists.
 */

import {
  isMessageEncryptionEnabled,
  isEncryptedPayload,
  readMessageContent,
  reencryptLegacyMessage,
} from "./message-crypto";

export interface ClientMessage {
  id: string;
  content: string;
  sender: { id: string; username: string; avatar: string | null } | null;
  attachments: Array<{ url: string; name: string; size: number; mime: string }>;
  read: boolean;
  createdAt: Date | string;
}

/** Documents still holding plaintext from before at-rest encryption existed. */
const legacyIdsSeen = new Set<string>();

/**
 * Message text as the client should see it: decrypted when possible, the
 * neutral placeholder when the payload cannot be authenticated. Never the raw
 * stored value, never a ciphertext blob.
 */
export function messageContentForClient(
  doc: { content?: string | null; contentEncrypted?: string | null } | null | undefined,
): string {
  return readMessageContent(doc);
}

/**
 * Lazy migration: when a read path encounters a pre-encryption document,
 * re-encrypt it once per process. Fire-and-forget, so a failing migration
 * degrades to "still plaintext" instead of an error for the reader.
 */
export function migrateLegacyContent(doc: {
  _id: unknown;
  content?: string | null;
  contentEncrypted?: string | null;
}): void {
  if (!isMessageEncryptionEnabled()) return;
  if (isEncryptedPayload(doc.contentEncrypted)) return;
  const plaintext = typeof doc.content === "string" ? doc.content : "";
  if (!plaintext) return;

  const id = String(doc._id);
  if (legacyIdsSeen.has(id)) return;
  legacyIdsSeen.add(id);
  void reencryptLegacyMessage(doc._id, plaintext);
}

function toSender(m: any) {
  if (!m.sender) return null;
  return {
    id: String(m.sender._id ?? m.sender.id ?? m.sender),
    username: m.sender.username,
    avatar: m.sender.avatar ?? null,
  };
}

/** Full thread message → client shape. */
export function serializeMessage(m: any): ClientMessage {
  migrateLegacyContent(m);
  return {
    id: String(m._id),
    content: messageContentForClient(m),
    sender: toSender(m),
    attachments: (m.attachments ?? []).map((a: any) => ({
      url: a.url,
      name: a.name,
      size: a.size,
      mime: a.mime,
    })),
    read: !!m.read,
    createdAt: m.createdAt,
  };
}

/**
 * Conversation-list preview. Only the fields the list needs, truncated to 120
 * characters exactly like before.
 */
export function serializeConversationPreview(lastMessage: any) {
  if (!lastMessage) return null;
  migrateLegacyContent(lastMessage);
  return {
    id: String(lastMessage._id),
    content: messageContentForClient(lastMessage).substring(0, 120),
    senderId: String(lastMessage.sender),
    attachmentCount: (lastMessage.attachments ?? []).length,
    createdAt: lastMessage.createdAt,
  };
}
