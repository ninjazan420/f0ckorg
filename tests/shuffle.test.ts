import { describe, it, expect } from "vitest";
import {
  SHUFFLE_SEED_MAX,
  SHUFFLE_SEED_MIN,
  compareShuffled,
  createShuffleSeed,
  parseShuffleSeed,
  shuffleKey,
} from "@/lib/shuffle";

describe("parseShuffleSeed", () => {
  it("accepts integer seeds inside the supported range", () => {
    expect(parseShuffleSeed(String(SHUFFLE_SEED_MIN))).toBe(SHUFFLE_SEED_MIN);
    expect(parseShuffleSeed(String(SHUFFLE_SEED_MAX))).toBe(SHUFFLE_SEED_MAX);
    expect(parseShuffleSeed(123456)).toBe(123456);
    expect(parseShuffleSeed("123456")).toBe(123456);
  });

  it("rejects missing, empty and malformed values", () => {
    expect(parseShuffleSeed(null)).toBeNull();
    expect(parseShuffleSeed(undefined)).toBeNull();
    expect(parseShuffleSeed("")).toBeNull();
    expect(parseShuffleSeed("   ")).toBeNull();
    expect(parseShuffleSeed("abc")).toBeNull();
    expect(parseShuffleSeed("12.5")).toBeNull();
    expect(parseShuffleSeed(NaN)).toBeNull();
    expect(parseShuffleSeed({})).toBeNull();
    expect(parseShuffleSeed([1])).toBeNull();
  });

  it("rejects out-of-range and non-integer numbers", () => {
    expect(parseShuffleSeed(0)).toBeNull();
    expect(parseShuffleSeed(-1)).toBeNull();
    expect(parseShuffleSeed(SHUFFLE_SEED_MIN - 1)).toBeNull();
    expect(parseShuffleSeed(SHUFFLE_SEED_MAX + 1)).toBeNull();
    expect(parseShuffleSeed(1.5)).toBeNull();
    expect(parseShuffleSeed(Infinity)).toBeNull();
  });

  it("produces seeds that parse back to themselves", () => {
    for (let i = 0; i < 50; i++) {
      const seed = createShuffleSeed();
      expect(seed).toBeGreaterThanOrEqual(SHUFFLE_SEED_MIN);
      expect(seed).toBeLessThanOrEqual(SHUFFLE_SEED_MAX);
      expect(Number.isInteger(seed)).toBe(true);
      expect(parseShuffleSeed(String(seed))).toBe(seed);
    }
  });
});

describe("shuffleKey", () => {
  it("is deterministic for the same id and seed", () => {
    expect(shuffleKey(42, 7)).toBe(shuffleKey(42, 7));
    expect(shuffleKey(1, SHUFFLE_SEED_MAX)).toBe(
      shuffleKey(1, SHUFFLE_SEED_MAX),
    );
  });

  it("stays an unsigned 32-bit integer", () => {
    for (const id of [1, 2, 999, 123456, 2147483647]) {
      const key = shuffleKey(id, 12345);
      expect(Number.isInteger(key)).toBe(true);
      expect(key).toBeGreaterThanOrEqual(0);
      expect(key).toBeLessThanOrEqual(0xffffffff);
    }
  });

  it("changes when the seed changes", () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const a = ids.map((id) => shuffleKey(id, 111));
    const b = ids.map((id) => shuffleKey(id, 222));
    expect(a).not.toEqual(b);
  });

  it("spreads different ids over many distinct keys", () => {
    const keys = new Set(
      Array.from({ length: 200 }, (_, index) => shuffleKey(index + 1, 999)),
    );
    // A broken hash collapses ids onto a handful of buckets; a murmur
    // finalizer over 200 ids should be close to one key per id.
    expect(keys.size).toBeGreaterThan(190);
  });
});

describe("compareShuffled", () => {
  it("orders by key and falls back to the numeric id", () => {
    const entries = [
      { id: 3, key: 10 },
      { id: 1, key: 10 },
      { id: 2, key: 5 },
      { id: 4, key: 99 },
    ];
    expect(entries.sort(compareShuffled)).toEqual([
      { id: 2, key: 5 },
      { id: 1, key: 10 },
      { id: 3, key: 10 },
      { id: 4, key: 99 },
    ]);
  });

  it("is a total order (no two entries compare equal unless identical)", () => {
    expect(compareShuffled({ id: 5, key: 7 }, { id: 5, key: 7 })).toBe(0);
    expect(compareShuffled({ id: 5, key: 7 }, { id: 6, key: 7 })).toBeLessThan(0);
    expect(compareShuffled({ id: 6, key: 7 }, { id: 5, key: 7 })).toBeGreaterThan(0);
  });
});
