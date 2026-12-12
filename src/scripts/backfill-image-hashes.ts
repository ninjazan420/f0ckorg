/**
 * Backfill perceptual hashes (dHash + bands) for posts that predate 7.0.0.
 *
 * Usage (from the repository root, so `public/` resolves):
 *   Dry run (default — reads files, writes nothing):
 *     MONGODB_URI=... npx tsx src/scripts/backfill-image-hashes.ts
 *   Write:
 *     MONGODB_URI=... npx tsx src/scripts/backfill-image-hashes.ts --apply
 *
 * Options:
 *   --apply            write `meta.imageHash` + `meta.imageHashBands`
 *   --dry-run          force read-only mode (overrides --apply)
 *   --batch=<n>        posts per batch (default 100, max 500)
 *   --limit=<n>        stop after n posts (0 = all, default 0)
 *   --public-dir=<p>   media root (default <cwd>/public)
 *
 * Only the two hash fields are written — never rating, tags, stats or the
 * spam score. Posts are read with an `id > cursor` cursor (never `skip`), so a
 * large archive is walked in bounded memory. Missing/unreadable media is
 * skipped, never fatal. Idempotent: posts that already carry a hash are not
 * queried again.
 */

import fs from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";

import Post from "../models/Post";
import { computeDHash, hashBands } from "../lib/image-hash";
import { resolveHashSourceFiles } from "../lib/image-hash-backfill";

const MONGODB_URI = process.env.MONGODB_URI || "";
const DRY_RUN_FLAG = process.argv.includes("--dry-run");
const APPLY = process.argv.includes("--apply") && !DRY_RUN_FLAG;

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 500;
/** How many sample paths to name when media is missing. */
const MAX_MISSING_SAMPLES = 5;

function readNumberArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const raw = process.argv.find((arg) => arg.startsWith(prefix));
  if (!raw) return fallback;
  const parsed = parseInt(raw.slice(prefix.length), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function readStringArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const raw = process.argv.find((arg) => arg.startsWith(prefix));
  if (!raw) return fallback;
  const value = raw.slice(prefix.length).trim();
  return value || fallback;
}

const BATCH_SIZE = Math.min(
  MAX_BATCH_SIZE,
  Math.max(1, readNumberArg("batch", DEFAULT_BATCH_SIZE)),
);
const MAX_POSTS = readNumberArg("limit", 0);
const PUBLIC_DIR = path.resolve(
  readStringArg("public-dir", path.join(process.cwd(), "public")),
);

interface Tally {
  hashed: number;
  pending: number;
  skipped: number;
  failed: number;
}

interface BackfillCandidate {
  id?: number;
  imageUrl?: string;
  thumbnailUrl?: string;
  meta?: { isVideo?: boolean; imageHash?: string | null };
}

/** First existing, non-empty file of the post's candidates. */
async function findReadableFile(candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile() && stat.size > 0) return candidate;
    } catch {
      // Missing or unreadable: try the next candidate.
    }
  }
  return null;
}

async function main() {
  if (!MONGODB_URI) {
    console.error("MONGODB_URI is required");
    process.exit(1);
  }

  await mongoose.connect(MONGODB_URI);
  console.log(
    `Connected to MongoDB (${APPLY ? "APPLY" : "DRY-RUN"}, batch=${BATCH_SIZE}` +
      `${MAX_POSTS > 0 ? `, limit=${MAX_POSTS}` : ""}, public=${PUBLIC_DIR})`,
  );

  const tally: Tally = { hashed: 0, pending: 0, skipped: 0, failed: 0 };
  const missingSamples: string[] = [];
  let cursor = 0;
  let processed = 0;
  let batchNumber = 0;

  try {
    for (;;) {
      const batch = (await Post.find({
        id: { $gt: cursor },
        $or: [
          { "meta.imageHash": { $in: [null, ""] } },
          { "meta.imageHash": { $exists: false } },
        ],
      })
        .select("id imageUrl thumbnailUrl meta.isVideo meta.imageHash")
        .sort({ id: 1 })
        .limit(BATCH_SIZE)
        .lean()) as unknown as BackfillCandidate[];

      if (batch.length === 0) break;
      batchNumber += 1;

      for (const post of batch) {
        if (typeof post.id === "number") cursor = post.id;
        processed += 1;

        try {
          const candidates = resolveHashSourceFiles(PUBLIC_DIR, {
            imageUrl: post.imageUrl,
            thumbnailUrl: post.thumbnailUrl,
            isVideo: post.meta?.isVideo,
          });

          if (candidates.length === 0) {
            tally.skipped += 1;
            if (missingSamples.length < MAX_MISSING_SAMPLES) {
              missingSamples.push(`${post.id}: no local media path`);
            }
            continue;
          }

          const file = await findReadableFile(candidates);
          if (!file) {
            tally.skipped += 1;
            if (missingSamples.length < MAX_MISSING_SAMPLES) {
              missingSamples.push(
                `${post.id}: ${path.relative(PUBLIC_DIR, candidates[0])} missing`,
              );
            }
            continue;
          }

          const hash = await computeDHash(await fs.readFile(file));
          if (!hash) {
            tally.failed += 1;
            continue;
          }

          if (!APPLY) {
            tally.pending += 1;
            continue;
          }

          // Only the two hash fields — no rating, tags, stats or spam score.
          await Post.updateOne(
            { id: post.id },
            {
              $set: {
                "meta.imageHash": hash,
                "meta.imageHashBands": hashBands(hash),
              },
            },
          );
          tally.hashed += 1;
        } catch (error) {
          tally.failed += 1;
          console.warn(
            `Post ${post.id ?? "?"} failed:`,
            error instanceof Error ? error.message : "Unknown error",
          );
        }
      }

      console.log(
        `Batch ${batchNumber}: ${batch.length} posts (cursor=${cursor}) — ` +
          (APPLY
            ? `hashed=${tally.hashed} skipped=${tally.skipped} failed=${tally.failed}`
            : `would hash=${tally.pending} skipped=${tally.skipped} failed=${tally.failed}`),
      );

      if (MAX_POSTS > 0 && processed >= MAX_POSTS) {
        console.log(`Reached --limit=${MAX_POSTS}, stopping.`);
        break;
      }
    }

    if (missingSamples.length > 0) {
      console.log(
        `Skipped media samples (${tally.skipped} total):\n  ${missingSamples.join("\n  ")}`,
      );
    }

    console.log(
      APPLY
        ? `Done: ${processed} posts scanned, ${tally.hashed} hashed, ` +
            `${tally.skipped} skipped, ${tally.failed} failed.`
        : `Dry run finished: ${processed} posts scanned, ` +
            `${tally.pending} would be hashed, ${tally.skipped} skipped, ` +
            `${tally.failed} failed. Re-run with --apply to write.`,
    );
    if (tally.failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error("Backfill failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();
