export type ModerationTargetType = "post" | "comment" | "user" | "tag";

export interface ParsedModerationTargets {
  ids: string[];
  invalid: string[];
}

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;
const NUMERIC_ID_RE = /^\d+$/;

function isLeadingWrapper(char: string): boolean {
  return char === "<" || char === "(" || char === "[" || char === "{" ||
    char === '"' || char === "'";
}

function isTrailingWrapper(char: string): boolean {
  return char === ">" || char === ")" || char === "]" || char === "}" ||
    char === '"' || char === "'";
}

function isTrailingPunctuation(char: string): boolean {
  return char === "." || char === "," || char === ";";
}

function cleanToken(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isLeadingWrapper(value[start])) start++;
  while (end > start && isTrailingWrapper(value[end - 1])) end--;
  while (end > start && isTrailingPunctuation(value[end - 1])) end--;
  return value.slice(start, end).trim();
}

function isTokenSeparator(char: string): boolean {
  return char === "," || char.charCodeAt(0) <= 32;
}

function splitTokens(raw: string): string[] {
  const tokens: string[] = [];
  let start = -1;
  for (let index = 0; index <= raw.length; index++) {
    const char = index < raw.length ? raw[index] : "";
    const separator = index === raw.length || isTokenSeparator(char);
    if (!separator) {
      if (start === -1) start = index;
      continue;
    }
    if (start !== -1) {
      const cleaned = cleanToken(raw.slice(start, index));
      if (cleaned) tokens.push(cleaned);
      start = -1;
    }
  }
  return tokens;
}

interface ParsedReference {
  path: string;
  query: URLSearchParams;
  host: string;
}

function parseReference(token: string): ParsedReference | null {
  let candidate = token;
  if (/^(?:www\.)?f0ck\.org(?:\/|$)/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  if (candidate.startsWith("/")) {
    candidate = `https://f0ck.org${candidate}`;
  }

  try {
    if (/^https?:\/\//i.test(candidate)) {
      const url = new URL(candidate);
      return {
        path: url.pathname,
        query: url.searchParams,
        host: url.hostname.toLowerCase(),
      };
    }
  } catch {
    return null;
  }
  return null;
}

function isOwnReference(ref: ParsedReference): boolean {
  return (
    ref.host === "f0ck.org" ||
    ref.host === "www.f0ck.org" ||
    ref.host === "localhost"
  );
}

function decode(value: string | null | undefined): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

function parseSingle(token: string, targetType: ModerationTargetType): string | null {
  const ref = parseReference(token);
  if (ref && !isOwnReference(ref)) return null;

  if (targetType === "post") {
    if (ref) {
      const pathMatch = ref.path.match(/^\/(?:post|posts)\/([^/?#]+)/i);
      const raw = pathMatch?.[1] ?? ref.query.get("post") ?? ref.query.get("postId");
      const value = decode(raw);
      if (value && (NUMERIC_ID_RE.test(value) || OBJECT_ID_RE.test(value))) {
        return value;
      }
      return null;
    }
    const pathMatch = token.match(/(?:^|\/)post\/([^/?#]+)/i);
    const value = decode(pathMatch?.[1] ?? token);
    if (NUMERIC_ID_RE.test(value) || OBJECT_ID_RE.test(value)) return value;
    return null;
  }

  if (targetType === "comment") {
    if (ref) {
      const pathMatch = ref.path.match(/^\/(?:comment|comments)\/([^/?#]+)/i);
      const raw = pathMatch?.[1] ?? ref.query.get("comment") ?? ref.query.get("commentId");
      const value = decode(raw);
      return OBJECT_ID_RE.test(value) ? value : null;
    }
    const value = decode(token);
    return OBJECT_ID_RE.test(value) ? value : null;
  }

  if (targetType === "user") {
    if (ref) {
      const pathMatch = ref.path.match(/^\/(?:user|users)\/([^/?#]+)/i);
      const raw =
        pathMatch?.[1] ??
        ref.query.get("username") ??
        ref.query.get("user") ??
        null;
      const value = decode(raw);
      return value && value.toLowerCase() !== "users" ? value : null;
    }
    const pathMatch = token.match(/(?:^|\/)user\/([^/?#]+)/i);
    const value = decode(pathMatch?.[1] ?? token).replace(/^@/, "");
    if (!value || value.includes("/") || value === "user" || value === "users") {
      return null;
    }
    return value;
  }

  // tag
  if (ref) {
    const pathMatch = ref.path.match(/^\/(?:tag|tags)\/([^/?#]+)/i);
    const raw =
      pathMatch?.[1] ??
      ref.query.get("tag") ??
      ref.query.get("name") ??
      null;
    const value = decode(raw);
    return value && value.toLowerCase() !== "tags" ? value : null;
  }
  const pathMatch = token.match(/(?:^|\/)tag\/([^/?#]+)/i);
  const value = decode(pathMatch?.[1] ?? token);
  if (!value || value.includes("/") || value === "tag" || value === "tags") {
    return null;
  }
  return value;
}

/**
 * Parse a pasted moderation target list. Accepts raw IDs as well as post,
 * comment, profile and tag URLs (full URL or site-relative path). Results are
 * de-duplicated case-insensitively while preserving the first spelling.
 */
export function parseModerationTargets(
  raw: string,
  targetType: ModerationTargetType,
): ParsedModerationTargets {
  const ids: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const token of splitTokens(raw)) {
    const parsed = parseSingle(token, targetType);
    if (!parsed) {
      invalid.push(token);
      continue;
    }
    const key = parsed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ids.push(parsed);
  }

  return { ids, invalid };
}

/** Server helper: normalize an array (or string) of submitted targets. */
export function parseModerationTargetValues(
  values: unknown,
  targetType: ModerationTargetType,
): ParsedModerationTargets {
  const list = Array.isArray(values)
    ? values
    : typeof values === "string"
      ? [values]
      : [];
  const ids: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    if (typeof item !== "string") {
      invalid.push(String(item ?? ""));
      continue;
    }
    const parsed = parseModerationTargets(item, targetType);
    invalid.push(...parsed.invalid);
    for (const id of parsed.ids) {
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      ids.push(id);
    }
  }
  return { ids, invalid };
}
