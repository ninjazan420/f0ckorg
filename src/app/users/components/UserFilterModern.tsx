"use client";
import { useState, useEffect, useRef } from "react";
import { UserRole, SortBy } from "./UsersPage";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { ModernSearchInput } from "@/components/ui/ModernSearchInput";

interface UserFilterProps {
  filters: {
    search: string;
    roles: UserRole[];
    isPremium: boolean | null;
    sortBy: SortBy;
    timeRange: "all" | "day" | "week" | "month" | "year";
  };
  onFilterChange: (filters: UserFilterProps["filters"]) => void;
}

// Styled components replaced with Tailwind utility classes - see JSX below

export function UserFilterModern({ filters, onFilterChange }: UserFilterProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const filtersRef = useRef(filters);
  const onFilterChangeRef = useRef(onFilterChange);

  // Sync refs after every render
  useEffect(() => {
    filtersRef.current = filters;
    onFilterChangeRef.current = onFilterChange;
  });

  // Initialize filters from URL parameters
  useEffect(() => {
    if (!searchParams) return;
    const search = searchParams.get("search");
    const roles = (searchParams.get("roles")?.split(",") as UserRole[]) || [];
    const premium = searchParams.get("premium");
    const sortBy = searchParams.get("sort") as SortBy;
    const timeRange = searchParams.get("time") as
      | "all"
      | "day"
      | "week"
      | "month"
      | "year";

    const currentFilters = filtersRef.current;

    const newFilters = {
      ...currentFilters,
      search: search || "",
      roles: roles.length > 0 ? roles : currentFilters.roles,
      isPremium: premium ? premium === "true" : currentFilters.isPremium,
      sortBy: sortBy || currentFilters.sortBy,
      timeRange: timeRange || currentFilters.timeRange,
    };

    // Only update if something actually changed
    if (JSON.stringify(newFilters) !== JSON.stringify(currentFilters)) {
      onFilterChangeRef.current(newFilters);
    }
  }, [searchParams]);

  const updateURLParams = (newFilters: UserFilterProps["filters"]) => {
    const params = new URLSearchParams();

    if (newFilters.search) params.set("search", newFilters.search);
    if (newFilters.roles.length > 0)
      params.set("roles", newFilters.roles.join(","));
    if (newFilters.isPremium !== null)
      params.set("premium", newFilters.isPremium.toString());
    if (newFilters.sortBy !== "most_active")
      params.set("sort", newFilters.sortBy);
    if (newFilters.timeRange !== "all")
      params.set("time", newFilters.timeRange);

    const newUrl = `${pathname}?${params.toString()}`;
    router.push(newUrl, { scroll: false });
    onFilterChange(newFilters);
  };

  const handleRoleToggle = (role: UserRole) => {
    const newRoles = filters.roles.includes(role)
      ? filters.roles.filter((r) => r !== role)
      : [...filters.roles, role];
    updateURLParams({ ...filters, roles: newRoles });
  };

  const timeRangeOptions = [
    { value: "all", label: "🕒 All Time" },
    { value: "day", label: "📅 Today" },
    { value: "week", label: "📆 This Week" },
    { value: "month", label: "📅 This Month" },
    { value: "year", label: "📅 This Year" },
  ] as const;

  const sortOptions = [
    { value: "most_active", label: "🔥 Most Active" },
    { value: "newest", label: "🆕 Newest" },
    { value: "most_posts", label: "📝 Most Posts" },
    { value: "most_likes", label: "❤️ Most Liked" },
  ] as const;

  const roleOptions = [
    { value: "member", label: "👤 Member", color: "#6b7280" },
    { value: "premium", label: "⭐ Premium", color: "#f59e0b" },
    { value: "moderator", label: "🛡️ Moderator", color: "#10b981" },
    { value: "admin", label: "👑 Admin", color: "#ef4444" },
    { value: "banned", label: "🚫 Banned", color: "#6b7280" },
  ] as const;

  const hasAdvancedFilters =
    filters.roles.length !== 5 || filters.isPremium !== null;

  return (
    <div className="p-4 rounded-xl bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border border-white/20 dark:border-gray-600/30 shadow-lg transition-all">
      {/* Main Filter Row */}
      <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 mb-3">
        <ModernSearchInput
          placeholder="🔍 Search users..."
          value={filters.search}
          onChange={(value) => updateURLParams({ ...filters, search: value })}
          maxWidth="300px"
        />

        <select
          className="px-3.5 py-2 border-none rounded-xl bg-gray-100/80 dark:bg-gray-700/80 text-sm font-medium cursor-pointer transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 min-w-[120px]"
          value={filters.sortBy}
          onChange={(e) =>
            updateURLParams({ ...filters, sortBy: e.target.value as SortBy })
          }
        >
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <button
          className={`px-3.5 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap bg-gradient-to-r from-indigo-600 to-purple-700 text-white hover:shadow-lg relative overflow-hidden ${showAdvanced || hasAdvancedFilters ? "" : ""}`}
          onClick={() => setShowAdvanced(!showAdvanced)}
        >
          <span className="relative z-10">
            {hasAdvancedFilters ? "⚙️ Filters" : "⚙️ More"}
          </span>
        </button>
      </div>

      {/* Time Range Buttons */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 mb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-gray-600 dark:text-gray-400 font-medium">
            Time Range:
          </span>

          {timeRangeOptions.map((option) => {
            const colors = {
              all: { bg: "#10b981", light: "#d1fae5", dark: "#065f46" },
              day: { bg: "#f59e0b", light: "#fef3c7", dark: "#92400e" },
              week: { bg: "#ef4444", light: "#fee2e2", dark: "#991b1b" },
              month: { bg: "#8b5cf6", light: "#ede9fe", dark: "#5b21b6" },
              year: { bg: "#06b6d4", light: "#cffafe", dark: "#0e7490" },
            };
            const color =
              colors[option.value as keyof typeof colors] || colors.all;

            return (
              <button
                key={option.value}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer uppercase tracking-wider whitespace-nowrap transition-all ${
                  filters.timeRange === option.value
                    ? `${color.bg} text-white`
                    : "bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300"
                }`}
                onClick={() =>
                  updateURLParams({
                    ...filters,
                    timeRange: option.value as
                      | "all"
                      | "day"
                      | "week"
                      | "month"
                      | "year",
                  })
                }
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {/* Premium Toggle */}
        <div className="flex gap-2">
          <button
            className={`px-3.5 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap ${
              filters.isPremium === null
                ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                : "bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
            }`}
            onClick={() => updateURLParams({ ...filters, isPremium: null })}
          >
            All Users
          </button>
          <button
            className={`px-3.5 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap ${
              filters.isPremium === true
                ? "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300"
                : "bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
            }`}
            onClick={() => updateURLParams({ ...filters, isPremium: true })}
          >
            💎 Premium Only
          </button>
        </div>
      </div>

      {/* Advanced Filters */}
      <div
        className={`overflow-hidden transition-all ${showAdvanced ? "max-h-[500px] opacity-100" : "max-h-0 opacity-0"}`}
      >
        {/* User Roles */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="text-sm text-gray-600 dark:text-gray-400 font-medium">
            Roles:
          </span>
          {roleOptions.map((option) => {
            const roleColors = {
              member: { bg: "#6b7280", light: "#f3f4f6" },
              premium: { bg: "#f59e0b", light: "#fef3c7" },
              moderator: { bg: "#10b981", light: "#d1fae5" },
              admin: { bg: "#ef4444", light: "#fee2e2" },
              banned: { bg: "#6b7280", light: "#f3f4f6" },
            };
            const color =
              roleColors[option.value as keyof typeof roleColors] ||
              roleColors.member;

            return (
              <button
                key={option.value}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer uppercase tracking-wider whitespace-nowrap transition-all ${
                  filters.roles.includes(option.value as UserRole)
                    ? `${color.bg} text-white`
                    : "bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300"
                }`}
                onClick={() => handleRoleToggle(option.value as UserRole)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
