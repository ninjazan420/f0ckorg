import { describe, expect, it } from "vitest";
import { isGiphyUrl, safeUrl } from "@/lib/utils";

describe("safeUrl", () => {
  it("keeps same-origin absolute paths", () => {
    expect(safeUrl("/uploads/abc.jpg")).toBe("/uploads/abc.jpg");
    expect(safeUrl("/post/42")).toBe("/post/42");
  });

  it("keeps http(s) URLs and normalises them", () => {
    expect(safeUrl("https://media.giphy.com/x.gif")).toBe(
      "https://media.giphy.com/x.gif",
    );
    expect(safeUrl("http://example.com/a.png")).toBe("http://example.com/a.png");
  });

  it("rejects script and data schemes", () => {
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("JaVaScRiPt:alert(1)")).toBeNull();
    expect(safeUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeUrl("vbscript:msgbox(1)")).toBeNull();
  });

  it("rejects protocol-relative and empty values", () => {
    expect(safeUrl("//evil.example/x.gif")).toBeNull();
    expect(safeUrl("")).toBeNull();
    expect(safeUrl("   ")).toBeNull();
    expect(safeUrl(null)).toBeNull();
    expect(safeUrl(undefined)).toBeNull();
  });

  it("percent-encodes attribute metacharacters", () => {
    expect(safeUrl('/uploads/x" onerror="alert(1)')).not.toContain('"');
    expect(safeUrl("/post/1'><script>")).toBe("/post/1%27%3E%3Cscript%3E");
  });
});

describe("isGiphyUrl", () => {
  it("accepts giphy.com and its subdomains", () => {
    expect(isGiphyUrl("https://giphy.com/gifs/x")).toBe(true);
    expect(isGiphyUrl("https://media.giphy.com/media/x/giphy.gif")).toBe(true);
  });

  it("rejects look-alike hosts and other schemes", () => {
    expect(isGiphyUrl("https://giphy.com.evil.example/x.gif")).toBe(false);
    expect(isGiphyUrl("https://evil.example/?giphy.com")).toBe(false);
    expect(isGiphyUrl("javascript:alert('giphy.com')")).toBe(false);
    expect(isGiphyUrl(null)).toBe(false);
  });
});
