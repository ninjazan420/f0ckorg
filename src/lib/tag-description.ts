/**
 * Tag descriptions (the tag "wiki") — pure, DB-free helpers.
 *
 * A description is curated plain text written by staff. It is never HTML:
 * the site renders it as a React text node, so markup would only show up
 * literally. The rules live here so the API routes, the model and the unit
 * tests share exactly one normalisation.
 *
 * No Mongoose, no filesystem, no network.
 */

/** Maximum stored length of a tag description (characters, not bytes). */
export const MAX_TAG_DESCRIPTION_LENGTH = 600;

/** Maximum length of the trimmed meta description derived from it. */
export const MAX_TAG_META_DESCRIPTION_LENGTH = 160;

export type TagDescriptionError =
  | "invalid_type"
  | "too_long"
  | "control_characters";

export type TagDescriptionResult =
  | { ok: true; value: string }
  | { ok: false; error: TagDescriptionError };

/** `<tag …>` / `</tag>` / `<!-- … -->` — anything that looks like markup. */
const HTML_LIKE_PATTERN = /<[^>]*>/g;
/** C0/C1 control characters except tab (\t) and newline (\n). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** Counts user-perceived characters (emoji stay one character). */
export function tagDescriptionLength(value: string): number {
  return Array.from(value).length;
}

/**
 * Normalise a submitted tag description.
 *
 * - non-strings are rejected (`invalid_type`) instead of being stringified
 * - CRLF / CR become LF, control characters are dropped
 * - markup is stripped (the field is plain text, never HTML)
 * - horizontal whitespace runs collapse, blank lines collapse to one,
 *   each line and the whole value are trimmed
 * - an empty result is valid: that is how staff clear a description
 * - more than `MAX_TAG_DESCRIPTION_LENGTH` characters is rejected
 *   (`too_long`) rather than silently truncated
 */
export function normalizeTagDescription(input: unknown): TagDescriptionResult {
  if (typeof input !== "string") return { ok: false, error: "invalid_type" };

  const withoutMarkup = input.replace(HTML_LIKE_PATTERN, " ");
  if (CONTROL_CHARS_PATTERN.test(withoutMarkup)) {
    return { ok: false, error: "control_characters" };
  }

  const value = withoutMarkup
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{2,}/g, "\n\n")
    .trim();

  if (tagDescriptionLength(value) > MAX_TAG_DESCRIPTION_LENGTH) {
    return { ok: false, error: "too_long" };
  }

  return { ok: true, value };
}

/**
 * Single-line summary of a description for `<meta>`/OpenGraph tags:
 * newlines collapse to spaces and long text is cut at a word boundary with an
 * ellipsis. Returns "" for blank input.
 */
export function toTagMetaDescription(
  value: unknown,
  maxLength: number = MAX_TAG_META_DESCRIPTION_LENGTH,
): string {
  if (typeof value !== "string") return "";
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (!singleLine) return "";
  if (tagDescriptionLength(singleLine) <= maxLength) return singleLine;

  const characters = Array.from(singleLine);
  const cut = characters.slice(0, Math.max(1, maxLength - 1)).join("");
  const lastSpace = cut.lastIndexOf(" ");
  const head = lastSpace > maxLength * 0.5 ? cut.slice(0, lastSpace) : cut;
  return `${head.replace(/[\s,;:.-]+$/, "")}…`;
}

/** Human-readable message for one validation error code. */
export function tagDescriptionErrorMessage(error: TagDescriptionError): string {
  switch (error) {
    case "too_long":
      return `Description must be ${MAX_TAG_DESCRIPTION_LENGTH} characters or fewer.`;
    case "control_characters":
      return "Description contains unsupported control characters.";
    default:
      return "Description must be plain text.";
  }
}
