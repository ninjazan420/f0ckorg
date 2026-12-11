import { create } from "zustand";

interface TagStore {
  tags: string[];
  addTag: (tag: string) => void;
  removeTag: (tag: string) => void;
  /** Replace the whole list (normalized + deduped). */
  setTags: (tags: string[]) => void;
  clearTags: () => void;
  getTags: () => string[];
}

/** Same normalization as every other tag layer: trim → lower → spaces to "_". */
function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, "_");
}

export const useTagStore = create<TagStore>((set, get) => ({
  tags: [],

  addTag: (tag: string) => {
    // Normalize tag
    const normalizedTag = normalizeTag(tag);

    // Only add if it doesn't already exist
    set((state) => {
      if (!normalizedTag || state.tags.includes(normalizedTag)) {
        return state;
      }
      return { tags: [...state.tags, normalizedTag] };
    });
  },

  removeTag: (tag: string) => {
    set((state) => ({
      tags: state.tags.filter((t) => t !== tag),
    }));
  },

  setTags: (tags: string[]) => {
    const normalized = [
      ...new Set(tags.map(normalizeTag).filter(Boolean)),
    ];
    set({ tags: normalized });
  },

  clearTags: () => {
    set({ tags: [] });
  },

  getTags: () => {
    return get().tags;
  },
}));
