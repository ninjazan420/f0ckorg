import { describe, it, expect } from "vitest";
import React from "react";
import DOMPurify from "isomorphic-dompurify";
import { parseCommentFormatting } from "@/lib/commentFormatting";

// Mirrors the allowlist used in src/app/api/comments/route.ts and
// src/app/api/comments/[id]/route.ts. If the API config changes, update
// both places AND this test.
const COMMENT_SANITIZE_OPTIONS = {
  ALLOWED_TAGS: ["b", "i", "em", "strong", "a", "p", "br", "u", "s"],
  ALLOWED_ATTR: ["href", "title", "target"],
};

const countBr = (els: React.ReactElement[]) =>
  els.filter((el) => el.type === "br").length;

describe("parseCommentFormatting line breaks", () => {
  it("renders single newlines as <br>", () => {
    const els = parseCommentFormatting("line one\nline two");
    expect(countBr(els)).toBe(1);
  });

  it("keeps blank lines visible (two newlines -> two <br>)", () => {
    const els = parseCommentFormatting("a\n\nb", "t");
    expect(countBr(els)).toBe(2);
  });

  it("returns empty array for empty input", () => {
    expect(parseCommentFormatting("")).toEqual([]);
  });

  it("parses bold/italic/underline/strikethrough inline", () => {
    const els = parseCommentFormatting("**b** *i* __u__ ~~s~~", "t");
    const types = els.map((el) => el.type);
    expect(types).toContain("strong");
    expect(types).toContain("em");
    expect(types).toContain("u");
    expect(types).toContain("s");
  });

  it("does not treat <br> literally — API converts to newlines first", () => {
    // Frontend converts stored <br> back to \n before parsing.
    const stored = "a<br>b";
    const asDisplayed = stored.replace(/<br\s*\/?>/gi, "\n");
    const els = parseCommentFormatting(asDisplayed, "t");
    expect(countBr(els)).toBe(1);
  });
});

describe("comment DOMPurify allowlist (XSS safety)", () => {
  it("keeps u/s/br formatting tags", () => {
    const out = DOMPurify.sanitize("a<br>b<u>u</u><s>s</s>", COMMENT_SANITIZE_OPTIONS);
    expect(out).toContain("<br>");
    expect(out).toContain("<u>u</u>");
    expect(out).toContain("<s>s</s>");
  });

  it("strips script tags and event handlers", () => {
    const out = DOMPurify.sanitize(
      '<img src=x onerror=alert(1)><script>alert(2)</script>hello',
      COMMENT_SANITIZE_OPTIONS,
    );
    expect(out).not.toContain("<script");
    expect(out).not.toContain("onerror");
    expect(out).toContain("hello");
  });

  it("strips javascript: hrefs", () => {
    const out = DOMPurify.sanitize(
      '<a href="javascript:alert(1)">click</a>',
      COMMENT_SANITIZE_OPTIONS,
    );
    expect(out).not.toContain("javascript:");
  });
});
