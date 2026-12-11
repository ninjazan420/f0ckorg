"use client";

export type RoleBadgeKind = "banned" | "admin" | "moderator" | "premium" | "member";

export type BadgeRoleInput =
  | "user"
  | "premium"
  | "moderator"
  | "admin"
  | "banned"
  | "member"
  | string
  | null
  | undefined;

/**
 * Single source of truth for role-badge priority.
 *
 * Priority (highest first): banned > admin > moderator > premium > member.
 * A moderator with premium effects still shows "MOD", an admin always shows
 * "ADMIN". The premium badge is reserved for pure premium users
 * (role === "premium" or an active premium flag on a regular user).
 */
export function resolveRoleBadge(
  role: BadgeRoleInput,
  premium?: boolean | null,
): RoleBadgeKind {
  const r = (role || "").toLowerCase();
  if (r === "banned") return "banned";
  if (r === "admin") return "admin";
  if (r === "moderator") return "moderator";
  if (r === "premium" || premium === true) return "premium";
  return "member";
}

const BADGE_STYLES: Record<RoleBadgeKind, string> = {
  banned:
    "bg-black/40 text-white border border-black/50",
  admin:
    "bg-gradient-to-r from-red-500 to-orange-500 text-white",
  moderator:
    "bg-blue-500/40 text-white border border-blue-500/50",
  premium:
    "bg-purple-500/40 text-white border border-purple-500/50",
  member:
    "bg-gray-500/40 text-white border border-gray-500/50",
};

const BADGE_LABELS: Record<RoleBadgeKind, string> = {
  banned: "BANNED ✝",
  admin: "ADMIN",
  moderator: "MOD",
  premium: "PREMIUM",
  member: "MEMBER",
};

export function RoleBadge({
  role,
  premium,
  label,
  className = "",
  hideMember = false,
}: {
  role: BadgeRoleInput;
  premium?: boolean | null;
  label?: string;
  className?: string;
  hideMember?: boolean;
}) {
  const kind = resolveRoleBadge(role, premium);
  if (kind === "member" && hideMember) return null;
  return (
    <span
      className={`px-2 py-0.5 rounded text-[10px] font-medium ${BADGE_STYLES[kind]} ${className}`}
    >
      {label ?? BADGE_LABELS[kind]}
    </span>
  );
}
