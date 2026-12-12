"use client";
import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { normalizeTagName } from "@/lib/tag-relations";
import {
  MAX_TAG_DESCRIPTION_LENGTH,
  normalizeTagDescription,
  tagDescriptionErrorMessage,
  tagDescriptionLength,
} from "@/lib/tag-description";

interface TagModeratorProps {
  tagId: string;
  tagName: string;
  currentType?: string;
  onTypeChange?: (type: string) => void;
  /** Current wiki text (plain text, "" when the tag has none). */
  currentDescription?: string;
  /** Called with the saved (server-normalised) description. */
  onDescriptionChange?: (description: string) => void;
}

const TAG_TYPES = ["character", "copyright", "artist", "meta"] as const;

const inputClass =
  "min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-purple-500/60 disabled:opacity-50";
const addButtonClass =
  "shrink-0 rounded-lg border border-zinc-600 px-3 py-1.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40";

function RelationChips({
  label,
  values,
  onChange,
  input,
  setInput,
  placeholder,
  disabled,
  id,
}: {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  input: string;
  setInput: (value: string) => void;
  placeholder: string;
  disabled: boolean;
  id: string;
}) {
  const add = () => {
    const value = normalizeTagName(input);
    if (!value) return;
    if (!values.includes(value)) onChange([...values, value]);
    setInput("");
  };

  return (
    <li className="border-b border-zinc-700/50 px-4 py-2.5">
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-medium text-zinc-400"
      >
        {label} ({values.length})
      </label>

      <div className="mb-2 flex flex-wrap gap-1.5">
        {values.length === 0 ? (
          <span className="text-xs text-zinc-500">None</span>
        ) : (
          values.map((value) => (
            <span
              key={value}
              className="inline-flex items-center gap-1 rounded-full border border-zinc-600 bg-zinc-800 px-2 py-0.5 text-xs text-zinc-200"
            >
              {value}
              <button
                type="button"
                onClick={() => onChange(values.filter((v) => v !== value))}
                disabled={disabled}
                aria-label={`Remove ${value}`}
                className="text-zinc-400 transition-colors hover:text-red-400 disabled:opacity-40"
              >
                ×
              </button>
            </span>
          ))
        )}
      </div>

      <div className="flex items-center gap-2">
        <input
          id={id}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
          disabled={disabled}
          className={inputClass}
        />
        <button
          type="button"
          onClick={add}
          disabled={disabled || !normalizeTagName(input)}
          className={addButtonClass}
        >
          Add
        </button>
      </div>
    </li>
  );
}

export function TagModerator({
  tagId,
  tagName,
  currentType = "",
  onTypeChange,
  currentDescription = "",
  onDescriptionChange,
}: TagModeratorProps) {
  const { data: session } = useSession();
  const [isProcessing, setIsProcessing] = useState(false);
  const [type, setType] = useState<string>(currentType);
  const [isSavingType, setIsSavingType] = useState(false);
  const [typeMessage, setTypeMessage] = useState<string | null>(null);

  // Description (tag wiki) draft. `savedDescription` is the last value the
  // server confirmed, so Save/Cancel and the dirty check stay predictable.
  const [description, setDescription] = useState<string>(currentDescription);
  const [savedDescription, setSavedDescription] =
    useState<string>(currentDescription);
  const [isSavingDescription, setIsSavingDescription] = useState(false);
  const [descriptionMessage, setDescriptionMessage] = useState<string | null>(
    null,
  );
  const [descriptionError, setDescriptionError] = useState<string | null>(null);

  const [aliases, setAliases] = useState<string[]>([]);
  const [implies, setImplies] = useState<string[]>([]);
  const [aliasInput, setAliasInput] = useState("");
  const [implyInput, setImplyInput] = useState("");
  const [relationsLoading, setRelationsLoading] = useState(false);
  const [isSavingRelations, setIsSavingRelations] = useState(false);
  const [relationsMessage, setRelationsMessage] = useState<string | null>(null);

  const isStaff =
    !!session?.user?.role && ["moderator", "admin"].includes(session.user.role);

  // Load current aliases / implications once staff identity is known.
  useEffect(() => {
    if (!isStaff || !tagId) return;
    let cancelled = false;

    setRelationsLoading(true);
    setRelationsMessage(null);

    fetch(`/api/admin/tags/relations?tag=${encodeURIComponent(tagId)}`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.error || "Could not load tag relations");
        }
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setAliases(Array.isArray(data.tag?.aliases) ? data.tag.aliases : []);
        setImplies(Array.isArray(data.tag?.implies) ? data.tag.implies : []);
      })
      .catch((error) => {
        if (!cancelled) {
          setRelationsMessage(
            error instanceof Error
              ? error.message
              : "Could not load tag relations",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRelationsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isStaff, tagId]);

  // Only show if user is a moderator or admin
  if (!isStaff) {
    return null;
  }

  const handleTypeSave = async () => {
    if (type === currentType) return;
    setIsSavingType(true);
    setTypeMessage(null);
    try {
      const response = await fetch(`/api/tags/${encodeURIComponent(tagId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Could not save tag type");
      }
      setTypeMessage("Type saved.");
      onTypeChange?.(type);
    } catch (error) {
      setTypeMessage(error instanceof Error ? error.message : "Could not save tag type");
    } finally {
      setIsSavingType(false);
    }
  };

  const descriptionLength = tagDescriptionLength(description);
  const descriptionTooLong = descriptionLength > MAX_TAG_DESCRIPTION_LENGTH;
  const descriptionDirty =
    description.trim() !== savedDescription.trim();

  const handleDescriptionSave = async () => {
    const normalized = normalizeTagDescription(description);
    if (!normalized.ok) {
      setDescriptionError(
        tagDescriptionErrorMessage(normalized.error),
      );
      return;
    }
    if (!descriptionDirty) return;

    setIsSavingDescription(true);
    setDescriptionError(null);
    setDescriptionMessage(null);
    try {
      const response = await fetch(`/api/tags/${encodeURIComponent(tagId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Could not save the description");
      }
      const saved =
        typeof data.tag?.description === "string"
          ? data.tag.description
          : normalized.value;
      setDescription(saved);
      setSavedDescription(saved);
      setDescriptionMessage("Description saved.");
      onDescriptionChange?.(saved);
    } catch (error) {
      setDescriptionError(
        error instanceof Error
          ? error.message
          : "Could not save the description",
      );
    } finally {
      setIsSavingDescription(false);
    }
  };

  const handleDescriptionCancel = () => {
    setDescription(savedDescription);
    setDescriptionError(null);
    setDescriptionMessage(null);
  };

  const handleRelationsSave = async () => {
    setIsSavingRelations(true);
    setRelationsMessage(null);
    try {
      const response = await fetch("/api/admin/tags/relations", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: tagId, aliases, implies }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const details = Array.isArray(data.errors)
          ? ` (${data.errors.join(", ")})`
          : "";
        throw new Error((data.error || "Could not save tag relations") + details);
      }
      setAliases(Array.isArray(data.tag?.aliases) ? data.tag.aliases : aliases);
      setImplies(Array.isArray(data.tag?.implies) ? data.tag.implies : implies);
      setRelationsMessage("Relations saved.");
    } catch (error) {
      setRelationsMessage(
        error instanceof Error ? error.message : "Could not save tag relations",
      );
    } finally {
      setIsSavingRelations(false);
    }
  };

  const handleDeleteTag = async () => {
    if (confirm(`Are you sure you want to delete the tag "${tagName}"?`)) {
      try {
        setIsProcessing(true);
        const response = await fetch("/api/moderation/tags", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tagId,
            reason: "Moderation - Tag deletion",
          }),
        });

        if (response.ok) {
          console.log("Tag successfully deleted!");
          if (typeof toast !== "undefined") {
            toast.success("Tag has been deleted");
          }
          // Return to tags overview
          window.location.href = "/tags";
        } else {
          const errorData = await response.json();
          throw new Error(errorData.error || "Error deleting tag");
        }
      } catch (error) {
        console.error("Error deleting tag:", error);
        if (typeof toast !== "undefined") {
          toast.error(
            error instanceof Error ? error.message : "An error occurred",
          );
        } else {
          alert("Error deleting tag");
        }
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const relationsDisabled = relationsLoading || isSavingRelations;

  return (
    <div className="mb-4 overflow-hidden rounded-xl border border-zinc-700/50 bg-gradient-to-br from-zinc-900 to-zinc-900/90 shadow-md">
      <div className="px-4 py-3">
        <div className="flex items-center gap-2 text-zinc-100">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width={20}
            height={20}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z" />
            <path d="M12 7v6l3 3" />
          </svg>
          <h3 className="font-medium">Moderator Tools</h3>
        </div>
      </div>

      <ul className="border-t border-zinc-700/50">
        <li className="border-b border-zinc-700/50 px-4 py-2.5">
          <label htmlFor={`tag-type-${tagId}`} className="block text-xs font-medium text-zinc-400 mb-1.5">
            Tag type
          </label>
          <div className="flex items-center gap-2">
            <select
              id={`tag-type-${tagId}`}
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setTypeMessage(null);
              }}
              disabled={isSavingType}
              className="flex-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-purple-500/60 disabled:opacity-50"
            >
              {TAG_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleTypeSave}
              disabled={isSavingType || type === currentType}
              className="shrink-0 rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSavingType ? "Saving…" : "Save"}
            </button>
          </div>
          {typeMessage && (
            <p className="mt-1.5 text-xs text-zinc-400" role="status">{typeMessage}</p>
          )}
        </li>

        <li className="border-b border-zinc-700/50 px-4 py-2.5">
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <label
              htmlFor={`tag-description-${tagId}`}
              className="block text-xs font-medium text-zinc-400"
            >
              Description (tag wiki)
            </label>
            <span
              className={`shrink-0 text-[11px] tabular-nums ${
                descriptionTooLong ? "text-red-400" : "text-zinc-500"
              }`}
            >
              {descriptionLength}/{MAX_TAG_DESCRIPTION_LENGTH}
            </span>
          </div>
          <textarea
            id={`tag-description-${tagId}`}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              setDescriptionError(null);
              setDescriptionMessage(null);
            }}
            rows={5}
            placeholder="Plain text only — what this tag is about, who or what it collects."
            disabled={isSavingDescription}
            aria-invalid={descriptionTooLong || !!descriptionError}
            aria-describedby={`tag-description-help-${tagId}`}
            className="w-full resize-y rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-purple-500/60 disabled:opacity-50"
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={handleDescriptionSave}
              disabled={
                isSavingDescription || !descriptionDirty || descriptionTooLong
              }
              className="rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSavingDescription ? "Saving…" : "Save description"}
            </button>
            <button
              type="button"
              onClick={handleDescriptionCancel}
              disabled={isSavingDescription || !descriptionDirty}
              className={addButtonClass}
            >
              Cancel
            </button>
          </div>
          <p
            id={`tag-description-help-${tagId}`}
            className="mt-1.5 text-xs text-zinc-500"
          >
            Plain text, markup is stripped. An empty field removes the
            description. Saved in the moderation log.
          </p>
          {descriptionError && (
            <p className="mt-1.5 text-xs text-red-400" role="alert">
              {descriptionError}
            </p>
          )}
          {descriptionMessage && (
            <p className="mt-1.5 text-xs text-zinc-400" role="status">
              {descriptionMessage}
            </p>
          )}
        </li>

        <RelationChips
          id={`tag-aliases-${tagId}`}
          label="Aliases"
          values={aliases}
          onChange={setAliases}
          input={aliasInput}
          setInput={setAliasInput}
          placeholder="alternate spelling (e.g. bat man)"
          disabled={relationsDisabled}
        />

        <RelationChips
          id={`tag-implies-${tagId}`}
          label="Implies"
          values={implies}
          onChange={setImplies}
          input={implyInput}
          setInput={setImplyInput}
          placeholder="tag associated automatically"
          disabled={relationsDisabled}
        />

        <li className="border-b border-zinc-700/50 px-4 py-2.5">
          <button
            type="button"
            onClick={handleRelationsSave}
            disabled={relationsDisabled}
            className="rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSavingRelations ? "Saving…" : "Save relations"}
          </button>
          {relationsMessage && (
            <p className="mt-1.5 text-xs text-zinc-400" role="status">
              {relationsMessage}
            </p>
          )}
        </li>

        <li className="border-b border-zinc-700/50 last:border-b-0">
          <button
            onClick={handleDeleteTag}
            disabled={isProcessing}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-sm text-red-400 hover:bg-zinc-800/40 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width={18}
              height={18}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 6h18"></path>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path>
              <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
            {isProcessing ? "Deleting..." : "Delete Tag"}
          </button>
        </li>
      </ul>
    </div>
  );
}
