import { describe, expect, it } from "vitest";
import { evaluateStaffIdentity } from "@/lib/staff-guard";

describe("evaluateStaffIdentity", () => {
  it("rejects missing users with 401", () => {
    expect(evaluateStaffIdentity(null)).toEqual({ ok: false, status: 401 });
  });

  it("accepts fresh admin and moderator rows for the default staff gate", () => {
    expect(evaluateStaffIdentity({ role: "admin" })).toEqual({
      ok: true,
      role: "admin",
    });
    expect(evaluateStaffIdentity({ role: "moderator" })).toEqual({
      ok: true,
      role: "moderator",
    });
  });

  it("rejects demoted users (stale JWT role no longer grants access)", () => {
    expect(evaluateStaffIdentity({ role: "user" })).toEqual({
      ok: false,
      status: 403,
    });
    expect(evaluateStaffIdentity({ role: "premium" })).toEqual({
      ok: false,
      status: 403,
    });
  });

  it("enforces admin-only routes for moderators", () => {
    expect(evaluateStaffIdentity({ role: "moderator" }, ["admin"])).toEqual({
      ok: false,
      status: 403,
    });
    expect(evaluateStaffIdentity({ role: "admin" }, ["admin"])).toEqual({
      ok: true,
      role: "admin",
    });
  });

  it("rejects banned accounts, including future-dated temporary bans", () => {
    expect(evaluateStaffIdentity({ role: "banned" })).toEqual({
      ok: false,
      status: 403,
    });
    expect(
      evaluateStaffIdentity({
        role: "admin",
        moderation: {
          bannedUntil: new Date(Date.now() + 60_000).toISOString(),
        },
      }),
    ).toEqual({ ok: false, status: 403 });
  });

  it("does not restore staff role after an expired ban (effective role is user)", () => {
    expect(
      evaluateStaffIdentity({
        role: "banned",
        moderation: {
          bannedUntil: new Date(Date.now() - 60_000).toISOString(),
        },
      }),
    ).toEqual({ ok: false, status: 403 });
  });
});
