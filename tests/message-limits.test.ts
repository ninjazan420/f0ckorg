import { describe, it, expect } from "vitest";
import {
  FREE_MAX_CONVERSATIONS,
  FREE_DAILY_MESSAGE_LIMIT,
  MAX_MESSAGE_LENGTH,
  MAX_ATTACHMENTS_PER_MESSAGE,
  attachmentSizeLimitBytes,
  canCreateConversation,
  canSendMessage,
  validateAttachments,
  validateMessageContent,
} from "@/lib/message-limits";

describe("canCreateConversation", () => {
  it("caps free users at FREE_MAX_CONVERSATIONS", () => {
    expect(canCreateConversation(0, false).allowed).toBe(true);
    expect(canCreateConversation(FREE_MAX_CONVERSATIONS - 1, false).allowed).toBe(true);
    const capped = canCreateConversation(FREE_MAX_CONVERSATIONS, false);
    expect(capped.allowed).toBe(false);
    expect(capped.reason).toMatch(/Premium/);
  });

  it("is unlimited for premium", () => {
    expect(canCreateConversation(1000, true).allowed).toBe(true);
  });
});

describe("canSendMessage", () => {
  it("caps free users per day", () => {
    expect(canSendMessage(0, false).allowed).toBe(true);
    const capped = canSendMessage(FREE_DAILY_MESSAGE_LIMIT, false);
    expect(capped.allowed).toBe(false);
    expect(capped.reason).toMatch(/Premium/);
  });

  it("is unlimited for premium", () => {
    expect(canSendMessage(10000, true).allowed).toBe(true);
  });
});

describe("validateMessageContent", () => {
  it("accepts text within the limit", () => {
    expect(validateMessageContent("hello", 0)).toEqual({ ok: true, value: "hello" });
  });

  it("rejects empty messages without attachments", () => {
    expect(validateMessageContent("   ", 0).ok).toBe(false);
  });

  it("accepts attachment-only messages", () => {
    expect(validateMessageContent("", 1)).toEqual({ ok: true, value: "" });
  });

  it("rejects overlong content", () => {
    expect(validateMessageContent("x".repeat(MAX_MESSAGE_LENGTH + 1), 0).ok).toBe(false);
  });
});

describe("validateAttachments", () => {
  const png = {
    url: "/uploads/messages/a.png",
    name: "a.png",
    size: 1024,
    mime: "image/png",
  };

  it("accepts empty/undefined attachments", () => {
    expect(validateAttachments(undefined, false)).toEqual({ ok: true, value: [] });
  });

  it("accepts valid attachments", () => {
    const out = validateAttachments([png], false);
    expect(out.ok).toBe(true);
  });

  it("rejects more than MAX_ATTACHMENTS_PER_MESSAGE", () => {
    const many = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, () => ({ ...png }));
    expect(validateAttachments(many, true).ok).toBe(false);
  });

  it("enforces the free 10MB cap and the premium 50MB cap", () => {
    expect(attachmentSizeLimitBytes(false)).toBe(10 * 1024 * 1024);
    expect(attachmentSizeLimitBytes(true)).toBe(50 * 1024 * 1024);
    const big = { ...png, size: 11 * 1024 * 1024 };
    expect(validateAttachments([big], false).ok).toBe(false);
    expect(validateAttachments([big], true).ok).toBe(true);
  });

  it("rejects non-whitelisted MIME types", () => {
    expect(
      validateAttachments([{ ...png, mime: "application/pdf" }], true).ok,
    ).toBe(false);
  });

  it("rejects non-https / non-upload URLs", () => {
    expect(
      validateAttachments([{ ...png, url: "http://evil.example/x.png" }], true).ok,
    ).toBe(false);
  });
});
