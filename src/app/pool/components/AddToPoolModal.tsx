"use client";

import { useState, useEffect, useMemo } from "react";
import { useSession } from "next-auth/react";
import { toast } from "react-hot-toast";

interface Pool {
  id: string;
  name: string;
  itemCount: number;
}

interface AddToPoolModalProps {
  postId: string;
  onClose: () => void;
}

export function AddToPoolModal({ postId, onClose }: AddToPoolModalProps) {
  const { data: session } = useSession();
  const [pools, setPools] = useState<Pool[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showCreateNew, setShowCreateNew] = useState(false);
  const [newPoolName, setNewPoolName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [submittingPoolId, setSubmittingPoolId] = useState<string | null>(null);

  const filteredPools = useMemo(() => {
    if (!searchQuery.trim()) return pools;
    const q = searchQuery.toLowerCase();
    return pools.filter((p) => p.name.toLowerCase().includes(q));
  }, [pools, searchQuery]);

  useEffect(() => {
    const fetchUserPools = async () => {
      try {
        setFetchError(null);
        const response = await fetch("/api/user/pools?includePrivate=true");
        if (response.ok) {
          const data = await response.json();
          setPools(data.pools || []);
        } else {
          const data = await response.json();
          setFetchError(data.error || "Failed to load pools");
        }
      } catch (error) {
        setFetchError("Network error. Please try again.");
      } finally {
        setLoading(false);
      }
    };

    if (session?.user?.id) {
      fetchUserPools();
    } else {
      setLoading(false);
    }
  }, [session]);

  const handleAddToPool = async (poolId: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setSubmittingPoolId(poolId);
    try {
      const response = await fetch(`/api/pools/${poolId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId, action: "add" }),
      });

      if (response.ok) {
        toast.success("Added to pool");
        onClose();
      } else {
        const data = await response.json();
        toast.error(data.error || "Failed to add to pool");
      }
    } catch (error) {
      toast.error("Network error. Please try again.");
    } finally {
      setIsSubmitting(false);
      setSubmittingPoolId(null);
    }
  };

  const handleCreateAndAdd = async () => {
    if (!newPoolName.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      // 1. Create Pool
      const createResponse = await fetch("/api/pools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newPoolName, isPublic: true }),
      });

      if (!createResponse.ok) {
        const data = await createResponse.json();
        throw new Error(data.error || "Failed to create pool");
      }

      const { pool } = await createResponse.json();

      // 2. Add to newly created pool
      const addResponse = await fetch(`/api/pools/${pool.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId, action: "add" }),
      });

      if (addResponse.ok) {
        toast.success("Pool created and post added");
      } else {
        toast.success("Pool created, but failed to add post");
      }
      onClose();
    } catch (error: any) {
      toast.error(error.message || "An error occurred");
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleView = () => {
    setShowCreateNew((prev) => !prev);
    setNewPoolName("");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl border border-gray-200 dark:border-gray-800 w-full max-w-md overflow-hidden">
        <div className="p-4 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center">
          <h3 className="text-lg font-medium">Add to Pool</h3>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
          >
            ✕
          </button>
        </div>

        <div className="p-4 max-h-[60vh] overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <div className="w-6 h-6 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
              <span className="ml-3 text-gray-500">Loading your pools...</span>
            </div>
          ) : fetchError ? (
            <div className="text-center py-8">
              <p className="text-red-500 mb-2">{fetchError}</p>
              <button
                onClick={() => {
                  setLoading(true);
                  setFetchError(null);
                }}
                className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors text-sm"
              >
                Retry
              </button>
            </div>
          ) : pools.length === 0 && !showCreateNew ? (
            <div className="text-center py-8">
              <p className="text-gray-500 mb-4">
                You don&apos;t have any pools yet.
              </p>
              <button
                onClick={() => setShowCreateNew(true)}
                className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors"
              >
                Create New Pool
              </button>
            </div>
          ) : showCreateNew ? (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Pool Name
                </label>
                <input
                  type="text"
                  value={newPoolName}
                  onChange={(e) => setNewPoolName(e.target.value)}
                  className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
                  placeholder="My New Pool"
                  autoFocus
                />
              </div>
              <div className="flex gap-2">
                <button
                  onClick={toggleView}
                  className="flex-1 px-4 py-2 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateAndAdd}
                  disabled={isSubmitting || !newPoolName.trim()}
                  className="flex-1 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {isSubmitting ? "Creating..." : "Create & Add"}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <svg
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search pools..."
                  className="w-full pl-10 pr-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
                  autoFocus
                />
              </div>
              <div className="text-xs text-gray-500 px-1">
                {filteredPools.length} of {pools.length} pools
              </div>
              <div className="space-y-2 max-h-[35vh] overflow-y-auto">
                {filteredPools.length === 0 ? (
                  <div className="text-center py-6 text-gray-500">
                    {searchQuery ? (
                      <p>No pools match &quot;{searchQuery}&quot;</p>
                    ) : (
                      <p>No pools available</p>
                    )}
                  </div>
                ) : (
                  filteredPools.map((pool) => (
                    <button
                      key={pool.id}
                      onClick={() => handleAddToPool(pool.id)}
                      disabled={isSubmitting}
                      className="w-full text-left p-3 rounded-lg border border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors flex justify-between items-center group disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-purple-100 dark:bg-purple-900/30 flex items-center justify-center flex-shrink-0">
                          <svg
                            className="w-4 h-4 text-purple-600 dark:text-purple-400"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                            />
                          </svg>
                        </div>
                        <span className="font-medium truncate group-hover:text-purple-600 transition-colors">
                          {pool.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="text-xs text-gray-500">
                          {pool.itemCount} items
                        </span>
                        {submittingPoolId === pool.id && (
                          <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
              <button
                onClick={toggleView}
                className="w-full p-3 rounded-lg border border-dashed border-gray-300 dark:border-gray-700 text-gray-500 hover:border-purple-500 hover:text-purple-500 transition-colors text-sm"
              >
                + Create New Pool
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
