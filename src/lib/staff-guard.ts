/**
 * Pure staff-access decision for a freshly loaded user document.
 *
 * Kept separate from the NextAuth/Mongo wiring so the demotion / ban rules are
 * unit-testable without a database: a stale JWT role claim must never grant
 * access, and a banned or demoted account must be refused even if it is still
 * marked as staff in the session token.
 */

import {
  isBanActive,
  resolveEffectiveRole,
  type ModerationAccessState,
} from "@/lib/moderation";

export type StaffRole = "admin" | "moderator";

export type StaffIdentityDecision =
  | { ok: true; role: StaffRole }
  | { ok: false; status: 401 | 403 };

export function evaluateStaffIdentity(
  user: (ModerationAccessState & { role?: string | null }) | null | undefined,
  allowedRoles: readonly StaffRole[] = ["admin", "moderator"],
): StaffIdentityDecision {
  if (!user) return { ok: false, status: 401 };
  if (isBanActive(user)) return { ok: false, status: 403 };

  const role = resolveEffectiveRole(user);
  if (role !== "admin" && role !== "moderator") {
    return { ok: false, status: 403 };
  }
  if (!allowedRoles.includes(role)) {
    return { ok: false, status: 403 };
  }
  return { ok: true, role };
}
