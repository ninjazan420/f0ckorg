import { describe, it, expect } from "vitest";
import { resolveRoleBadge } from "@/components/RoleBadge";

describe("resolveRoleBadge priority", () => {
  it("shows ADMIN for admins, even with premium flag", () => {
    expect(resolveRoleBadge("admin")).toBe("admin");
    expect(resolveRoleBadge("admin", true)).toBe("admin");
    expect(resolveRoleBadge("ADMIN", true)).toBe("admin");
  });

  it("shows MOD for moderators, never PREMIUM", () => {
    expect(resolveRoleBadge("moderator")).toBe("moderator");
    expect(resolveRoleBadge("moderator", true)).toBe("moderator");
  });

  it("shows PREMIUM only for pure premium users", () => {
    expect(resolveRoleBadge("premium")).toBe("premium");
    expect(resolveRoleBadge("premium", true)).toBe("premium");
    expect(resolveRoleBadge("user", true)).toBe("premium");
    expect(resolveRoleBadge("user", false)).toBe("member");
    expect(resolveRoleBadge("user")).toBe("member");
  });

  it("shows BANNED with highest priority", () => {
    expect(resolveRoleBadge("banned")).toBe("banned");
    expect(resolveRoleBadge("banned", true)).toBe("banned");
  });

  it("falls back to MEMBER for unknown roles", () => {
    expect(resolveRoleBadge(undefined)).toBe("member");
    expect(resolveRoleBadge("member")).toBe("member");
    expect(resolveRoleBadge("whatever")).toBe("member");
  });
});
