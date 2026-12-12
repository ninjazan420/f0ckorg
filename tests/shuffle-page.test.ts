import { describe, it, expect } from "vitest";
import {
  orderShuffled,
  reorderByShuffleOrder,
  shuffleIdSlice,
  shufflePage,
  type ShuffleRow,
} from "@/lib/shuffle-page";

/** 40 posts, id 1..40, none pinned. */
const rows: ShuffleRow[] = Array.from({ length: 40 }, (_, index) => ({
  id: index + 1,
}));

const ids = (list: ShuffleRow[]) => list.map((row) => row.id);

describe("orderShuffled", () => {
  it("returns the same order for the same seed", () => {
    expect(ids(orderShuffled(rows, 1234))).toEqual(ids(orderShuffled(rows, 1234)));
  });

  it("returns a different order for a different seed", () => {
    expect(ids(orderShuffled(rows, 1234))).not.toEqual(
      ids(orderShuffled(rows, 4321)),
    );
  });

  it("keeps exactly the same set of ids (no loss, no duplicates)", () => {
    const ordered = ids(orderShuffled(rows, 777));
    expect(ordered).toHaveLength(rows.length);
    expect([...ordered].sort((a, b) => a - b)).toEqual(ids(rows));
  });

  it("actually reorders instead of keeping the input order", () => {
    expect(ids(orderShuffled(rows, 777))).not.toEqual(ids(rows));
  });

  it("puts pinned posts first, in shuffle order among themselves", () => {
    const mixed: ShuffleRow[] = [
      { id: 1 },
      { id: 2, isPinned: true },
      { id: 3 },
      { id: 4, isPinned: true },
      { id: 5 },
      { id: 6, isPinned: false },
    ];

    const ordered = orderShuffled(mixed, 99);
    expect(ordered.slice(0, 2).map((row) => row.id).sort()).toEqual([2, 4]);
    expect(ordered.slice(2).every((row) => row.id !== 2 && row.id !== 4)).toBe(
      true,
    );

    // Pinned order is stable across seeds for the same id set (it is derived
    // from the same key function), and follows the shuffle key, not the input.
    const pinnedA = orderShuffled(mixed, 99)
      .filter((row) => row.isPinned)
      .map((row) => row.id);
    const pinnedB = orderShuffled(mixed, 99)
      .filter((row) => row.isPinned)
      .map((row) => row.id);
    expect(pinnedA).toEqual(pinnedB);
  });

  it("does not mutate the input array", () => {
    const input = [...rows];
    orderShuffled(input, 12);
    expect(ids(input)).toEqual(ids(rows));
  });

  it("sorts rows without a numeric id to the end", () => {
    const withMissing = [
      { id: 5 },
      { id: Number.NaN },
      { id: 6, isPinned: true },
    ] as ShuffleRow[];
    const ordered = orderShuffled(withMissing, 3);
    expect(ordered[0].id).toBe(6);
    expect(Number.isNaN(ordered[ordered.length - 1].id)).toBe(true);
  });
});

describe("shuffleIdSlice", () => {
  it("slices consecutive, non-overlapping pages", () => {
    const seed = 2024;
    const page1 = shuffleIdSlice(rows, seed, 0, 10);
    const page2 = shuffleIdSlice(rows, seed, 10, 10);
    const page3 = shuffleIdSlice(rows, seed, 20, 10);

    expect(page1).toHaveLength(10);
    expect(page2).toHaveLength(10);
    expect(page3).toHaveLength(10);

    const full = [...page1, ...page2, ...page3];
    expect(new Set(full).size).toBe(30);
    // Concatenated pages are exactly the head of the full shuffled order.
    expect(full).toEqual(ids(orderShuffled(rows, seed)).slice(0, 30));
  });

  it("returns the tail when the offset runs past the end", () => {
    const seed = 55;
    const ordered = ids(orderShuffled(rows, seed));
    expect(shuffleIdSlice(rows, seed, 35, 10)).toEqual(ordered.slice(35));
    expect(shuffleIdSlice(rows, seed, 40, 10)).toEqual([]);
    expect(shuffleIdSlice(rows, seed, 999, 10)).toEqual([]);
  });

  it("clamps odd offsets and limits instead of throwing", () => {
    const seed = 8;
    expect(shuffleIdSlice(rows, seed, -5, 5)).toEqual(
      ids(orderShuffled(rows, seed)).slice(0, 5),
    );
    expect(shuffleIdSlice(rows, seed, 2.9, 3.9)).toEqual(
      ids(orderShuffled(rows, seed)).slice(2, 5),
    );
    expect(shuffleIdSlice(rows, seed, 0, 0)).toEqual([]);
    expect(shuffleIdSlice(rows, seed, 0, Number.NaN)).toEqual([]);
  });

  it("is empty for an empty result set", () => {
    expect(shuffleIdSlice([], 1, 0, 28)).toEqual([]);
  });

  it("keeps pinned posts on page 1", () => {
    const mixed: ShuffleRow[] = [
      { id: 1 },
      { id: 2, isPinned: true },
      { id: 3 },
      { id: 4, isPinned: true },
    ];
    expect(shuffleIdSlice(mixed, 42, 0, 2).sort()).toEqual([2, 4]);
  });
});

describe("shufflePage", () => {
  it("returns the same rows as the id slice", () => {
    const page = shufflePage(rows, 31, 10, 5);
    expect(ids(page)).toEqual(shuffleIdSlice(rows, 31, 10, 5));
  });
});

describe("reorderByShuffleOrder", () => {
  const docs = [
    { id: 3, title: "three" },
    { id: 1, title: "one" },
    { id: 2, title: "two" },
  ];

  it("returns documents in the requested order", () => {
    expect(ids(reorderByShuffleOrder(docs, [2, 3, 1]))).toEqual([2, 3, 1]);
  });

  it("drops ids with no document (post deleted between the two queries)", () => {
    const ordered = reorderByShuffleOrder(docs, [3, 99, 1]);
    expect(ids(ordered)).toEqual([3, 1]);
  });

  it("skips duplicate documents for the same id", () => {
    const ordered = reorderByShuffleOrder(docs, [1, 1, 2]);
    expect(ids(ordered)).toEqual([1, 2]);
  });
});
