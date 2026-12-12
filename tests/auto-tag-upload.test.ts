import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mergeAutoTagLabels,
  requestAutoTagsFromBuffer,
} from "@/lib/auto-tag";

describe("mergeAutoTagLabels", () => {
  it("keeps user tags first and appends suggestions", () => {
    expect(
      mergeAutoTagLabels(["my_tag"], [{ label: "cat", score: 0.9 }], 20),
    ).toEqual(["my_tag", "cat"]);
  });

  it("de-duplicates and trims", () => {
    expect(
      mergeAutoTagLabels(
        ["cat", "  dog "],
        [
          { label: "cat", score: 0.9 },
          { label: "dog", score: 0.8 },
          { label: " bird ", score: 0.7 },
        ],
        20,
      ),
    ).toEqual(["cat", "dog", "bird"]);
  });

  it("caps at the maximum", () => {
    expect(
      mergeAutoTagLabels(
        ["a", "b"],
        [
          { label: "c", score: 1 },
          { label: "d", score: 1 },
          { label: "e", score: 1 },
        ],
        3,
      ),
    ).toEqual(["a", "b", "c"]);
  });

  it("ignores empty labels", () => {
    expect(
      mergeAutoTagLabels([], [{ label: "  ", score: 1 }], 20),
    ).toEqual([]);
  });
});

describe("requestAutoTagsFromBuffer", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.AUTO_TAG_URL = "http://sidecar.test";
    process.env.AUTO_TAG_TOKEN = "test-token";
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.AUTO_TAG_URL;
    delete process.env.AUTO_TAG_TOKEN;
    vi.restoreAllMocks();
  });

  it("posts the base64 payload and sanitizes labels", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({ tags: [{ label: "Cat", score: 0.9 }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const tags = await requestAutoTagsFromBuffer(
      Buffer.from("fake-image"),
      "image/webp",
    );

    expect(tags).toEqual([{ label: "cat", score: 0.9 }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://sidecar.test/tags");
    const body = JSON.parse(String(init.body));
    expect(body.imageBase64).toBe(
      Buffer.from("fake-image").toString("base64"),
    );
    expect(body.mimeType).toBe("image/webp");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer test-token",
    );
  });

  it("returns null for an empty or oversized buffer", async () => {
    const fetchMock = vi.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    expect(await requestAutoTagsFromBuffer(Buffer.alloc(0))).toBeNull();
    expect(
      await requestAutoTagsFromBuffer(Buffer.alloc(9 * 1024 * 1024)),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns null when the sidecar fails", async () => {
    global.fetch = vi.fn(async () => {
      return new Response("down", { status: 503 });
    }) as unknown as typeof fetch;

    expect(await requestAutoTagsFromBuffer(Buffer.from("x"))).toBeNull();
  });
});
