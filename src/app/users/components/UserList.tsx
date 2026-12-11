"use client";
import { useState, useEffect } from "react";
import { Filters } from "./UsersPage";
import { UsersList } from "./UsersList";
import type { UserListItem } from "./UserCard";

export interface UserListProps {
  filters: Filters;
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  isAdmin?: boolean;
  selectedUsers?: Set<string>;
  onSelectionChange?: (ids: Set<string>) => void;
  /** Serverseitig gerenderte erste Seite (identisches Markup wie der Client). */
  initialUsers?: UserListItem[];
}

export function UserList({
  filters,
  page,
  totalPages,
  onPageChange,
  isAdmin = false,
  selectedUsers = new Set(),
  onSelectionChange,
  initialUsers,
}: UserListProps) {
  const [users, setUsers] = useState<UserListItem[]>(initialUsers ?? []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actualTotalPages, setActualTotalPages] = useState(totalPages);
  const [userIds, setUserIds] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        setLoading(true);
        const searchParams = new URLSearchParams({
          page: page.toString(),
          limit: "20",
          search: filters.search,
          sortBy: filters.sortBy,
          roles: filters.roles.join(","),
          isPremium: filters.isPremium?.toString() || "",
          timeRange: filters.timeRange,
        });

        const response = await fetch(`/api/users?${searchParams}`);
        if (!response.ok) throw new Error("Error loading users");

        const data = await response.json();
        setUsers(data.users);

        const idMap = new Map<string, string>();
        for (const u of data.users as Array<{ username: string; id?: string; _id?: string }>) {
          const uid = u.id || u._id;
          if (uid) idMap.set(u.username, uid);
        }
        setUserIds(idMap);

        if (data.pagination && data.pagination.pages) {
          setActualTotalPages(data.pagination.pages);
        }

        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        setLoading(false);
      }
    };

    fetchUsers();
  }, [filters, page]);

  // if (loading) {
  //   return <div className="animate-pulse">Lade Benutzer...</div>;
  // }

  if (error) {
    return <div className="text-red-500">{error}</div>;
  }

  const currentPageIds = users
    .map((u) => userIds.get(u.username))
    .filter((id): id is string => !!id);

  const allSelected =
    currentPageIds.length > 0 &&
    currentPageIds.every((id) => selectedUsers.has(id));

  const toggleAll = () => {
    if (!onSelectionChange) return;
    const next = new Set(selectedUsers);
    if (allSelected) {
      for (const id of currentPageIds) next.delete(id);
    } else {
      for (const id of currentPageIds) next.add(id);
    }
    onSelectionChange(next);
  };

  const toggleOne = (username: string) => {
    if (!onSelectionChange) return;
    const id = userIds.get(username);
    if (!id) return;
    const next = new Set(selectedUsers);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    onSelectionChange(next);
  };

  return (
    <div className="space-y-6">
      {isAdmin && (
        <div className="flex items-center gap-2 px-1">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={toggleAll}
            className="h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
          />
          <span className="text-sm text-gray-500 dark:text-gray-400">
            Select all on this page
          </span>
        </div>
      )}
      <UsersList
        users={users}
        isAdmin={isAdmin}
        isSelected={(user) => {
          const id = userIds.get(user.username);
          return !!(id && selectedUsers.has(id));
        }}
        onToggleSelect={toggleOne}
      />

      {/* Pagination with corrected labels */}
      {actualTotalPages >= 1 && (
        <div className="flex items-center justify-between">
          {page > 1 ? (
            <button
              onClick={() => onPageChange(page - 1)}
              className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
            >
              ← Next
            </button>
          ) : (
            <div className="p-2 invisible">← Next</div>
          )}

          <div className="flex items-center space-x-2">
            {/* Dynamic page number rendering */}
            {Array.from({ length: Math.min(5, actualTotalPages) }, (_, i) => {
              // Calculate visible page numbers based on current page
              let pageNum;

              if (page <= 3) {
                // Close to the beginning: show first pages
                pageNum = i + 1;
              } else if (page >= actualTotalPages - 2) {
                // Close to the end: show last pages
                pageNum = actualTotalPages - 4 + i;
              } else {
                // Middle range around current page
                pageNum = page - 2 + i;
              }

              // Ensure page number is valid
              if (pageNum <= 0 || pageNum > actualTotalPages) {
                return null;
              }

              return (
                <button
                  key={pageNum}
                  onClick={() => onPageChange(pageNum)}
                  className={`px-3 py-1 rounded-md ${
                    pageNum === page
                      ? "bg-purple-600 text-white"
                      : "text-gray-600 dark:text-gray-400"
                  }`}
                >
                  {pageNum}
                </button>
              );
            }).filter(Boolean)}

            {/* Show trailing ellipsis and last page if needed */}
            {page < actualTotalPages - 2 && actualTotalPages > 5 && (
              <>
                <span className="text-gray-500">...</span>
                <button
                  onClick={() => onPageChange(actualTotalPages)}
                  className={`px-3 py-1 rounded-md text-gray-600 dark:text-gray-400`}
                >
                  {actualTotalPages}
                </button>
              </>
            )}
          </div>

          {page < actualTotalPages ? (
            <button
              onClick={() => onPageChange(page + 1)}
              className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
            >
              Previous →
            </button>
          ) : (
            <div className="p-2 invisible">Previous →</div>
          )}
        </div>
      )}
    </div>
  );
}
