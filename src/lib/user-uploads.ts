/**
 * Upload-Scope eines Users — EINE Definition, drei Konsumenten.
 *
 * LIVE-Befund (User ninja): `Post.countDocuments({ author: userId })` = 180,
 * `user.uploads` = 181, `user.stats.uploads` (stale) = 182. Ein Post stand
 * NUR im `uploads`-Array, sein `author` zeigte woandershin. Jeder Endpunkt,
 * der Uploads nur über `author` zählt, verliert diese Posts STILL.
 *
 * Kanonische Regel:
 *   Uploads = Posts mit `author === userId`  ∪  Posts mit `_id ∈ user.uploads`
 *
 * Als `$or` in einer Query formuliert dedupliziert MongoDB automatisch (ein
 * Dokument matcht, nicht ein Branch), doppelte Einträge im `uploads`-Array
 * zählen also nie doppelt. Gelöschte Posts (Referenz im Array, Dokument
 * weg) matchen in BEIDEN Branches nicht → kein Phantom-Count.
 *
 * KEINE stillen Teilmengen: nur exakte User-ID-Referenzen werden gematcht,
 * niemals Username-Substrings.
 */

import { Types } from "mongoose";

/**
 * Normalisiert beliebige Referenz-Arrays in echte ObjectIds. Kaputte
 * Einträge (null, "", "nicht-hex") werden verworfen statt die Query zu
 * sprengen — lautlos, aber mit Guard: ein ungültiger Ref kann nie ein
 * Match vortäuschen.
 */
export function toObjectIdList(values: unknown): Types.ObjectId[] {
  if (!Array.isArray(values)) return [];
  const ids: Types.ObjectId[] = [];
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    try {
      // String(value) statt value: Lean-Docs liefern ObjectIds, reine
      // JS-Arrays liefern Strings — beides muss hier durchgehen.
      ids.push(new Types.ObjectId(String(value)));
    } catch {
      continue;
    }
  }
  return ids;
}

/**
 * Baut den Match-Filter "alle Uploads eines Users".
 * - kein `uploads`-Array (oder leer) → reiner `author`-Match (wie vorher,
 *   aber ohne Phantom-Gefahr durch `$in: []`)
 * - sonst `$or` über author-Match UND uploads-Array-Refs
 */
export function userPostScopeMatch(
  userId: string | Types.ObjectId,
  uploadIds: Types.ObjectId[],
): { author: Types.ObjectId } | { $or: Array<Record<string, unknown>> } {
  const authorId =
    typeof userId === "string" ? new Types.ObjectId(userId) : userId;
  if (uploadIds.length === 0) {
    return { author: authorId };
  }
  return {
    $or: [{ author: authorId }, { _id: { $in: uploadIds } }],
  };
}
