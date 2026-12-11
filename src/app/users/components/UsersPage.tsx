"use client";
import { useState, useCallback } from "react";
import { useSession } from "next-auth/react";
import { UserList } from "./UserList";
import { UserFilterModern } from "./UserFilterModern";
import { Footer } from "@/components/Footer";
import type { UserListItem } from "./UserCard";

export type UserRole = "member" | "premium" | "moderator" | "admin" | "banned";
export type SortBy = "newest" | "most_active" | "most_posts" | "most_likes";

export interface Filters {
  search: string;
  roles: UserRole[];
  isPremium: boolean | null;
  sortBy: SortBy;
  timeRange: "all" | "day" | "week" | "month" | "year";
}

export interface UsersPageProps {
  /**
   * Serverseitig gecachte erste Seite (Default-Filter). Wird als Startzustand
   * benutzt, damit die HTML-Antwort bereits echte Einträge enthält; der
   * Client-Fetch für Filter/Pagination bleibt unverändert.
   */
  initialUsers?: UserListItem[];
  /** Seitenzahl der serverseitig gerenderten ersten Seite. */
  initialTotalPages?: number;
}

export function UsersPage({
  initialUsers,
  initialTotalPages,
}: UsersPageProps = {}) {
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === "admin";

  const [filters, setFilters] = useState<Filters>({
    search: "",
    roles: ["member", "premium", "moderator", "admin", "banned"],
    isPremium: null,
    sortBy: "most_active",
    timeRange: "all",
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages] = useState(initialTotalPages ?? 20);
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleSelectionChange = useCallback((ids: Set<string>) => {
    setSelectedUsers(ids);
  }, []);

  const handleBulkDelete = useCallback(async () => {
    if (selectedUsers.size === 0) return;
    setIsDeleting(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userIds: Array.from(selectedUsers) }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Delete failed");
      }
      setSelectedUsers(new Set());
      setShowConfirmDialog(false);
      window.location.reload();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to delete users");
    } finally {
      setIsDeleting(false);
    }
  }, [selectedUsers]);

  return (
    <div className="min-h-screen flex flex-col">
      <div className="container mx-auto px-4 flex-grow space-y-6 pb-6">
        <UserFilterModern filters={filters} onFilterChange={setFilters} />
        <UserList
          filters={filters}
          page={currentPage}
          totalPages={totalPages}
          onPageChange={setCurrentPage}
          isAdmin={isAdmin}
          selectedUsers={selectedUsers}
          onSelectionChange={handleSelectionChange}
          initialUsers={initialUsers}
        />
      </div>

      {isAdmin && selectedUsers.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50">
          <div className="flex items-center gap-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 px-5 py-3 rounded-xl shadow-2xl border border-gray-700 dark:border-gray-300">
            <span className="text-sm font-medium">
              {selectedUsers.size} user{selectedUsers.size !== 1 ? "s" : ""} selected
            </span>
            <button
              onClick={() => setShowConfirmDialog(true)}
              disabled={isDeleting}
              className="px-4 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg text-sm font-medium transition-colors cursor-pointer"
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </button>
            <button
              onClick={() => setSelectedUsers(new Set())}
              disabled={isDeleting}
              className="px-4 py-1.5 bg-gray-700 dark:bg-gray-300 hover:bg-gray-600 dark:hover:bg-gray-400 disabled:opacity-50 rounded-lg text-sm font-medium transition-colors cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {showConfirmDialog && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60">
          <div className="bg-white dark:bg-gray-800 rounded-xl p-6 max-w-md w-full mx-4 shadow-2xl">
            <h3 className="text-lg font-semibold mb-2">Confirm Bulk Delete</h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
              Are you sure you want to permanently delete {selectedUsers.size} user
              {selectedUsers.size !== 1 ? "s" : ""} and all their data (posts,
              comments, tags)? This cannot be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowConfirmDialog(false)}
                disabled={isDeleting}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleBulkDelete}
                disabled={isDeleting}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white transition-colors cursor-pointer"
              >
                {isDeleting
                  ? "Deleting..."
                  : `Delete ${selectedUsers.size} user${selectedUsers.size !== 1 ? "s" : ""}`}
              </button>
            </div>
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
}
