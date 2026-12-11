export type OtherUser = { id: string; username: string; avatar: string | null };

export type Attachment = { url: string; name: string; size: number; mime: string };

export type Conversation = {
  id: string;
  otherUser: OtherUser | null;
  lastMessage: {
    id: string;
    content: string;
    senderId: string;
    attachmentCount: number;
    createdAt: string;
  } | null;
  unreadCount: number;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  content: string;
  sender: OtherUser | null;
  attachments: Attachment[];
  /** True once the other participant has opened the thread. */
  read: boolean;
  createdAt: string;
};

/** Optimistic bubble shown while a send is in flight or has failed. */
export type PendingMessage = {
  id: string;
  content: string;
  /** Metadata only — the blob does not exist on the server yet. */
  attachments: Attachment[];
  createdAt: string;
  status: "sending" | "failed";
  /** Kept in memory only, so a failed send can be retried verbatim. */
  files: File[];
};

export type UserSuggestion = {
  id: string;
  username: string;
  name?: string;
  avatar?: string | null;
};

export type DayGroup = {
  key: string;
  label: string;
  items: Array<ChatMessage | PendingMessage>;
};
