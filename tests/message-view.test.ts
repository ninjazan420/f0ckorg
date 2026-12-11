import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const updateOne = vi.fn(async (_filter: unknown, _update: unknown) => ({
  modifiedCount: 1,
}));

vi.mock("@/models/Message", () => ({
  default: { updateOne },
}));

const KEY = "c".repeat(64);

function setKey(value: string | undefined) {
  if (value === undefined) delete process.env.MESSAGE_ENCRYPTION_KEY;
  else process.env.MESSAGE_ENCRYPTION_KEY = value;
}

async function loadView() {
  vi.resetModules();
  return import("@/lib/message-view");
}

beforeEach(() => {
  vi.resetModules();
  updateOne.mockClear();
});

afterEach(() => {
  setKey(undefined);
});

describe("messageContentForClient", () => {
  it("returns the decrypted text for an encrypted document", async () => {
    setKey(KEY);
    const { encryptMessage } = await loadCrypto();
    const view = await loadView();
    const contentEncrypted = encryptMessage("hello there")!;
    expect(view.messageContentForClient({ contentEncrypted })).toBe("hello there");
  });

  it("returns legacy plaintext for pre-migration documents", async () => {
    setKey(KEY);
    const view = await loadView();
    expect(view.messageContentForClient({ content: "legacy" })).toBe("legacy");
  });
});

describe("serializeMessage", () => {
  it("never exposes the stored ciphertext blob", async () => {
    setKey(KEY);
    const { encryptMessage } = await loadCrypto();
    const view = await loadView();
    const contentEncrypted = encryptMessage("top secret")!;

    const out = view.serializeMessage({
      _id: "507f1f77bcf86cd799439011",
      contentEncrypted,
      content: "",
      sender: { _id: "u1", username: "alice", avatar: "/a.png" },
      attachments: [],
      read: true,
      createdAt: new Date("2026-01-01T10:00:00Z"),
    });

    expect(out.content).toBe("top secret");
    expect(JSON.stringify(out)).not.toContain(contentEncrypted);
    expect(out).not.toHaveProperty("contentEncrypted");
    expect(out.sender).toEqual({ id: "u1", username: "alice", avatar: "/a.png" });
    expect(out.read).toBe(true);
  });

  it("maps attachment metadata through untouched", async () => {
    setKey(KEY);
    const view = await loadView();
    const attachments = [
      { url: "/uploads/messages/a.png", name: "a.png", size: 10, mime: "image/png" },
    ];
    const out = view.serializeMessage({
      _id: "m1",
      content: "",
      sender: null,
      attachments,
      read: false,
      createdAt: new Date(),
    });
    expect(out.attachments).toEqual(attachments);
    expect(out.sender).toBeNull();
  });

  it("degrades to a neutral placeholder on a wrong key", async () => {
    setKey("d".repeat(64));
    const { encryptMessage } = await loadCrypto();
    const contentEncrypted = encryptMessage("gone")!;
    setKey("e".repeat(64));
    const view = await loadView();
    const out = view.serializeMessage({
      _id: "m2",
      contentEncrypted,
      content: "",
      sender: null,
      attachments: [],
      read: false,
      createdAt: new Date(),
    });
    expect(out.content).not.toContain("gone");
    expect(out.content).toMatch(/cannot be decrypted/);
  });
});

describe("serializeConversationPreview", () => {
  it("returns null when there is no last message", async () => {
    setKey(KEY);
    const view = await loadView();
    expect(view.serializeConversationPreview(null)).toBeNull();
  });

  it("decrypts and truncates the preview to 120 characters", async () => {
    setKey(KEY);
    const { encryptMessage } = await loadCrypto();
    const long = "y".repeat(300);
    const view = await loadView();
    const preview = view.serializeConversationPreview({
      _id: "m3",
      contentEncrypted: encryptMessage(long)!,
      content: "",
      sender: "u9",
      attachments: [],
    createdAt: new Date("2026-02-02T00:00:00Z"),
    });
    expect(preview?.content).toHaveLength(120);
    expect(preview?.senderId).toBe("u9");
  });
});

describe("migrateLegacyContent", () => {
  it("re-encrypts a legacy document exactly once", async () => {
    setKey(KEY);
    const view = await loadView();
    const doc = { _id: "507f1f77bcf86cd799439011", content: "legacy plaintext", contentEncrypted: null };

    view.migrateLegacyContent(doc);
    view.migrateLegacyContent(doc);

    await vi.waitFor(() => expect(updateOne).toHaveBeenCalledTimes(1));
    const [filter, update] = updateOne.mock.calls[0] as unknown as [
      { contentEncrypted: unknown },
      { $unset: Record<string, string>; $set: { contentEncrypted: string } },
    ];
    expect(filter.contentEncrypted).toBeNull();
    expect(update.$unset).toEqual({ content: "" });
    expect(update.$set.contentEncrypted).toContain("v1.");
    expect(JSON.stringify(update)).not.toContain("legacy plaintext");
  });

  it("skips documents that are already encrypted", async () => {
    setKey(KEY);
    const { encryptMessage } = await loadCrypto();
    const view = await loadView();
    view.migrateLegacyContent({
      _id: "m4",
      contentEncrypted: encryptMessage("x")!,
      content: "",
    });
    await Promise.resolve();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it("skips empty and ciphertext-free documents", async () => {
    setKey(KEY);
    const view = await loadView();
    view.migrateLegacyContent({ _id: "m5", content: "", contentEncrypted: null });
    await Promise.resolve();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it("does nothing when encryption is disabled", async () => {
    setKey(undefined);
    const view = await loadView();
    view.migrateLegacyContent({ _id: "m6", content: "plain", contentEncrypted: null });
    await Promise.resolve();
    expect(updateOne).not.toHaveBeenCalled();
  });
});

async function loadCrypto() {
  return import("@/lib/message-crypto");
}
