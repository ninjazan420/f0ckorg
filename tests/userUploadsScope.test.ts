import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { toObjectIdList, userPostScopeMatch } from "@/lib/user-uploads";

// LIVE-Befund (User ninja): `Post.countDocuments({author: userId})` = 180,
// `user.uploads` = 181, `user.stats.uploads` (stale) = 182. One post lived
// ONLY in the uploads array — an author-only count loses it silently.

const A = new Types.ObjectId("67c423d92a3c58bb85669eb3");
const B = new Types.ObjectId("6ac746326b1f4a2b8c9d0e1f");

describe("toObjectIdList", () => {
  it("accepts ObjectIds, strings and mixed arrays", () => {
    expect(toObjectIdList([A, B.toString()])).toEqual([A, B]);
  });

  it("drops broken references instead of throwing", () => {
    expect(toObjectIdList([null, "", undefined, "not-hex", 42, A])).toEqual([A]);
  });

  it("returns an empty list for non-arrays", () => {
    expect(toObjectIdList(undefined)).toEqual([]);
    expect(toObjectIdList(null)).toEqual([]);
    expect(toObjectIdList("nope")).toEqual([]);
  });
});

describe("userPostScopeMatch", () => {
  it("keeps a pure author match when the uploads array is empty", () => {
    expect(userPostScopeMatch("67c423d92a3c58bb85669eb3", [])).toEqual({
      author: A,
    });
  });

  it("spreads to an $or over author and uploads-array references", () => {
    const scope = userPostScopeMatch(A, [B]);
    expect(scope).toEqual({
      $or: [{ author: A }, { _id: { $in: [B] } }],
    });
  });

  it("accepts an ObjectId or a string user id alike", () => {
    expect(userPostScopeMatch(A.toString(), [])).toEqual({ author: A });
  });
});
