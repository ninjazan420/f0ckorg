/**
 * Tag relations (aliases + implications) — pure, DB-free helpers.
 *
 * An alias is an alternate spelling that resolves to one canonical tag
 * (`"bat man"` -> `"batman"`). An implication is a tag that is automatically
 * associated when another tag is present (`"batman"` implies `"dc"`).
 *
 * Everything here is deterministic and side-effect free so the API routes, the
 * tag page and the unit tests share exactly the same rules. No Mongoose, no
 * filesystem, no network.
 */

import { TAG_PATTERN } from "./tags";

/** Maximum number of aliases or implications one tag may carry. */
export const MAX_RELATION_ENTRIES = 100;

/** Maximum length of a single alias / implied tag name. */
export const MAX_RELATION_NAME_LENGTH = 64;

/** Hard stop for alias chain resolution (protects against dirty data). */
export const MAX_ALIAS_DEPTH = 12;

/** Alias -> canonical mapping, as a plain object or a Map. */
export type AliasMapInput =
  | Record<string, string>
  | ReadonlyMap<string, string>
  | Map<string, string>
  | null
  | undefined;

/** Tag -> implied tags mapping, as a plain object or a Map. */
export type ImplicationMapInput =
  | Record<string, readonly string[] | string[]>
  | ReadonlyMap<string, readonly string[]>
  | Map<string, readonly string[]>
  | null
  | undefined;

/**
 * Canonical form of a tag name: trimmed, lowercased, inner whitespace runs
 * collapsed to a single underscore. Mirrors `normalizeTag` in `src/lib/tags.ts`.
 */
export function normalizeTagName(name: unknown): string {
  if (typeof name !== "string") return "";
  return name.trim().toLowerCase().replace(/\s+/g, "_");
}

/**
 * Decode a tag name that came from a URL path segment.
 *
 * Measured: Next hands `params.name` over still percent-encoded for
 * non-ASCII escapes ("fuchsm%C3%A4dchenfreitag"), so looking up the raw value
 * 404'd every tag with an umlaut while plain ASCII tags worked. Query params
 * are decoded by Next, path segments are not - always run this first.
 */
export function decodeTagSegment(raw: unknown): string {
  if (typeof raw !== "string") return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    // Malformed escape: keep the raw value rather than throwing a 500.
    return raw;
  }
}

function aliasEntries(map: AliasMapInput): Array<[string, string]> {
  if (!map) return [];
  const rawEntries: Array<[string, string]> =
    map instanceof Map
      ? [...map.entries()]
      : (Object.entries(map) as Array<[string, string]>);

  const entries: Array<[string, string]> = [];
  for (const [rawAlias, rawCanonical] of rawEntries) {
    const alias = normalizeTagName(rawAlias);
    const canonical = normalizeTagName(rawCanonical);
    if (alias && canonical) entries.push([alias, canonical]);
  }
  return entries;
}

function implicationEntries(map: ImplicationMapInput): Array<[string, string[]]> {
  if (!map) return [];
  const rawEntries: Array<[string, readonly string[] | string[]]> =
    map instanceof Map
      ? [...map.entries()]
      : (Object.entries(map) as Array<[string, readonly string[] | string[]]>);

  const entries: Array<[string, string[]]> = [];
  for (const [rawKey, rawValues] of rawEntries) {
    const key = normalizeTagName(rawKey);
    if (!key) continue;
    const values = (Array.isArray(rawValues) ? rawValues : [])
      .map((value) => normalizeTagName(value))
      .filter(Boolean);
    entries.push([key, [...new Set(values)]]);
  }
  return entries;
}

/**
 * Follow an alias chain to its canonical tag.
 *
 * - Unknown names resolve to themselves (normalized).
 * - Chains are followed up to `MAX_ALIAS_DEPTH`.
 * - A cycle is dirty data: the normalized input is returned unchanged instead
 *   of looping forever (writers must reject cycles via `validateRelations`).
 */
export function resolveAlias(name: string, aliasMap: AliasMapInput = {}): string {
  const start = normalizeTagName(name);
  if (!start) return "";

  const map = new Map(aliasEntries(aliasMap));
  let current = start;
  const seen = new Set<string>([current]);

  for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth += 1) {
    const next = map.get(current);
    if (!next || next === current) break;
    if (seen.has(next)) return start; // cycle - no trustworthy canonical
    seen.add(next);
    current = next;
  }

  return current;
}

/**
 * Expand a tag list with all directly and transitively implied tags.
 *
 * Input order is preserved; implied tags are appended breadth-first and
 * deduplicated. Cycles in the implication map are safe (each tag is visited
 * once), so dirty data cannot hang a request.
 */
export function expandImplications(
  tags: readonly string[],
  implicationMap: ImplicationMapInput = {},
): string[] {
  const map = new Map<string, string[]>();
  for (const [key, values] of implicationEntries(implicationMap)) {
    const existing = map.get(key) ?? [];
    map.set(key, [...new Set([...existing, ...values])]);
  }

  const result: string[] = [];
  const seen = new Set<string>();
  const queue: string[] = [];

  for (const raw of tags) {
    const tag = normalizeTagName(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
    queue.push(tag);
  }

  for (let index = 0; index < queue.length; index += 1) {
    for (const implied of map.get(queue[index]) ?? []) {
      if (seen.has(implied)) continue;
      seen.add(implied);
      result.push(implied);
      queue.push(implied);
    }
  }

  return result;
}

/** Maximum number of "Related tags" chips a tag page shows. */
export const MAX_RELATED_TAGS = 8;

/** One co-occurring tag candidate: a name and how often it co-occurred. */
export interface RelatedTagCandidate {
  name: string;
  /** Posts that carry both this tag and the page tag. Higher sorts first. */
  count?: number;
}

/**
 * Pick the "Related tags" chips for a tag page.
 *
 * 1. `preferred` (the staff-curated `Tag.relatedTags`) wins, in the given order.
 * 2. The remaining slots are filled from `coOccurring`, sorted by count
 *    (descending) and then by name so the result is deterministic.
 *
 * The page tag itself, blanks and duplicates never make it into the list, and
 * the result is capped at `limit` (default `MAX_RELATED_TAGS`).
 */
export function selectRelatedTags(input: {
  tagName: string;
  preferred?: readonly unknown[];
  coOccurring?: readonly RelatedTagCandidate[];
  limit?: number;
}): string[] {
  const tagName = normalizeTagName(input.tagName);
  const limit = Math.max(
    0,
    Math.min(
      MAX_RELATED_TAGS,
      Number.isFinite(input.limit) ? Math.floor(input.limit as number) : MAX_RELATED_TAGS,
    ),
  );
  if (limit === 0) return [];

  const result: string[] = [];
  const seen = new Set<string>(tagName ? [tagName] : []);
  const push = (raw: unknown) => {
    const name = normalizeTagName(raw);
    if (!name || seen.has(name) || result.length >= limit) return;
    seen.add(name);
    result.push(name);
  };

  for (const candidate of input.preferred ?? []) push(candidate);

  if (result.length < limit) {
    const ranked = (input.coOccurring ?? [])
      .map((candidate) => ({
        name: normalizeTagName(candidate?.name),
        count: Number.isFinite(candidate?.count) ? Number(candidate.count) : 0,
      }))
      .filter((candidate) => candidate.name.length > 0)
      .sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name),
      );
    for (const candidate of ranked) push(candidate.name);
  }

  return result;
}

export interface TagRelationsInput {
  tagName: string;
  aliases?: readonly unknown[];
  implies?: readonly unknown[];
  /** Alias -> canonical map of the other tags (cycle / conflict detection). */
  existingAliases?: AliasMapInput;
  /** Tag -> implied tags map of the other tags (cycle detection). */
  existingImplications?: ImplicationMapInput;
}

export type TagRelationsValidation =
  | { ok: true; tagName: string; aliases: string[]; implies: string[] }
  | { ok: false; errors: string[] };

interface RelationListResult {
  values: string[];
  errors: string[];
}

function validateRelationList(
  kind: "alias" | "implication",
  rawEntries: readonly unknown[],
  tagName: string,
): RelationListResult {
  const values: string[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawEntries) {
    const value = normalizeTagName(raw);
    if (!value) {
      errors.push(`empty_${kind}`);
      continue;
    }
    if (value.length > MAX_RELATION_NAME_LENGTH) {
      errors.push(`${kind}_too_long:${value}`);
      continue;
    }
    if (value === tagName) {
      errors.push(`self_${kind}:${value}`);
      continue;
    }
    if (!TAG_PATTERN.test(value)) {
      errors.push(`${kind}_invalid_chars:${value}`);
      continue;
    }
    if (seen.has(value)) {
      errors.push(`duplicate_${kind}:${value}`);
      continue;
    }
    seen.add(value);
    values.push(value);
  }

  if (rawEntries.length > MAX_RELATION_ENTRIES) {
    errors.push(`too_many_${kind === "alias" ? "aliases" : "implications"}`);
  }

  return { values, errors };
}

function findAliasCycle(
  tagName: string,
  aliases: string[],
  existingAliases: AliasMapInput,
): string | null {
  const merged = new Map(aliasEntries(existingAliases));
  for (const alias of aliases) merged.set(alias, tagName);

  for (const alias of aliases) {
    const seen = new Set<string>();
    let current: string | undefined = alias;
    while (current) {
      if (seen.has(current)) return alias;
      seen.add(current);
      current = merged.get(current);
    }
  }

  return null;
}

function findImplicationCycle(
  tagName: string,
  implies: string[],
  existingImplications: ImplicationMapInput,
): string | null {
  const merged = new Map<string, string[]>();
  for (const [key, values] of implicationEntries(existingImplications)) {
    if (key === tagName) continue; // its implications are being replaced
    merged.set(key, values);
  }
  merged.set(tagName, [
    ...new Set([...(merged.get(tagName) ?? []), ...implies]),
  ]);

  // Iterative DFS with three colours so a long chain cannot blow the stack.
  const state = new Map<string, 1 | 2>(); // 1 = visiting, 2 = done
  const stack: Array<{ node: string; next: number }> = [
    { node: tagName, next: 0 },
  ];
  state.set(tagName, 1);

  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    const children = merged.get(frame.node) ?? [];
    if (frame.next >= children.length) {
      state.set(frame.node, 2);
      stack.pop();
      continue;
    }

    const child = children[frame.next];
    frame.next += 1;
    const childState = state.get(child);
    if (childState === 1) return child;
    if (childState === 2) continue;
    state.set(child, 1);
    stack.push({ node: child, next: 0 });
  }

  return null;
}

/**
 * Validate one tag's aliases + implications.
 *
 * Rejects (error codes): empty entries, self-aliases / self-implications,
 * duplicates (case/whitespace-insensitive), entries longer than
 * `MAX_RELATION_NAME_LENGTH`, more than `MAX_RELATION_ENTRIES` entries, alias
 * cycles and implication cycles (including cycles through existing relations).
 * Returns normalized, de-duplicated lists on success.
 */
export function validateRelations(
  input: TagRelationsInput,
): TagRelationsValidation {
  const tagName = normalizeTagName(input.tagName);
  if (!tagName) return { ok: false, errors: ["empty_tag_name"] };

  const aliases = validateRelationList("alias", input.aliases ?? [], tagName);
  const implies = validateRelationList(
    "implication",
    input.implies ?? [],
    tagName,
  );

  const errors = [...aliases.errors, ...implies.errors];

  const aliasCycle = findAliasCycle(
    tagName,
    aliases.values,
    input.existingAliases,
  );
  if (aliasCycle) errors.push(`alias_cycle:${aliasCycle}`);

  const implicationCycle = findImplicationCycle(
    tagName,
    implies.values,
    input.existingImplications,
  );
  if (implicationCycle) errors.push(`implication_cycle:${implicationCycle}`);

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    tagName,
    aliases: aliases.values,
    implies: implies.values,
  };
}
