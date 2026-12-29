import { describe, expect, it } from "vitest";
import {
  parseModerationTargets,
  parseModerationTargetValues,
} from "@/lib/moderation-targets";

describe("parseModerationTargets", () => {
  it("accepts post IDs, ObjectIds, full URLs, relative URLs and mixed lists", () => {
    const raw = [
      "1903",
      "1904, 1905",
      "https://f0ck.org/post/1906?utm_source=x",
      "https://f0ck.org/post/1907/",
      "/post/1908",
      "f0ck.org/post/1909",
      "6b2fbf3b2b3ecfc5091a4168",
      "<https://f0ck.org/post/1903>",
    ].join("\n");

    const parsed = parseModerationTargets(raw, "post");
    expect(parsed.ids).toEqual([
      "1903",
      "1904",
      "1905",
      "1906",
      "1907",
      "1908",
      "1909",
      "6b2fbf3b2b3ecfc5091a4168",
    ]);
    expect(parsed.invalid).toEqual([]);
  });

  it("rejects non-post URLs and malformed post IDs", () => {
    const parsed = parseModerationTargets(
      "https://f0ck.org/user/ninja\n/post/abc\nhttps://example.com/post/1903\n",
      "post",
    );
    expect(parsed.ids).toEqual([]);
    expect(parsed.invalid).toHaveLength(3);
  });

  it("parses comment, user and tag targets from URLs and raw values", () => {
    const commentId = "6b2fbf3b2b3ecfc5091a4168";
    expect(
      parseModerationTargets(
        `https://f0ck.org/comment/${commentId}\n/comments?comment=${commentId}`,
        "comment",
      ).ids,
    ).toEqual([commentId]);
    expect(
      parseModerationTargets(
        "https://f0ck.org/user/ninja\n/users?username=vio\n@alice",
        "user",
      ).ids,
    ).toEqual(["ninja", "vio", "alice"]);
    expect(
      parseModerationTargets(
        "https://f0ck.org/tag/meme\n/tags?tag=funny\nspongebob",
        "tag",
      ).ids,
    ).toEqual(["meme", "funny", "spongebob"]);
  });

  it("deduplicates submitted arrays and collects invalid entries", () => {
    const parsed = parseModerationTargetValues(
      [
        "https://f0ck.org/post/1903",
        "1903",
        "1904",
        "not-a-post",
      ],
      "post",
    );
    expect(parsed.ids).toEqual(["1903", "1904"]);
    expect(parsed.invalid).toEqual(["not-a-post"]);
  });
});
