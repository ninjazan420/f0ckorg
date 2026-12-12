/**
 * Backfill CLIP embeddings + Qdrant vectors for existing posts.
 *
 * Usage:
 *   Dry run (default, writes nothing — just reports what would happen):
 *     MONGODB_URI=... npx tsx src/scripts/backfill-embeddings.ts
 *   Index:
 *     MONGODB_URI=... npx tsx src/scripts/backfill-embeddings.ts --apply
 *
 * Options:
 *   --apply          actually embed + upsert (without it nothing is written)
 *   --batch=<n>      docs per batch (default 50, max 500)
 *   --concurrency=<n> parallel embeddings (default 4, max 8)
 *   --limit=<n>      stop after n posts (0 = all, default 0)
 *   --force          re-embed posts that already have a vector
 *
 * Idempotent: a post that already has a point is skipped unless `--force`, and
 * an upsert overwrites by point id, so re-running the script never duplicates
 * data. Batches are read with a `id > cursor` cursor (never `skip`), so a large
 * archive is walked in bounded memory.
 *
 * The script is a no-op that exits 0 when semantic search is not configured —
 * safe to wire into a cron job.
 */
import mongoose from "mongoose";
import Post from "../models/Post";
import {
  backfillPost,
  isSemanticSearchEnabled,
  postEmbeddingMediaUrl,
  postVectorId,
  semanticSearchStatus,
} from "../lib/embeddings";

const MONGODB_URI = process.env.MONGODB_URI || "";
const APPLY = process.argv.includes("--apply");
const FORCE = process.argv.includes("--force");

const DEFAULT_BATCH_SIZE = 50;
const MAX_BATCH_SIZE = 500;

function readNumberArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const raw = process.argv.find((arg) => arg.startsWith(prefix));
  if (!raw) return fallback;
  const parsed = parseInt(raw.slice(prefix.length), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

const BATCH_SIZE = Math.min(
  MAX_BATCH_SIZE,
  Math.max(1, readNumberArg("batch", DEFAULT_BATCH_SIZE)),
);
const CONCURRENCY = Math.min(8, Math.max(1, readNumberArg("concurrency", 4)));
const MAX_POSTS = readNumberArg("limit", 0);

interface Tally {
  indexed: number;
  pending: number;
  skipped: number;
  failed: number;
}

async function main() {
  const status = semanticSearchStatus();

  if (!isSemanticSearchEnabled()) {
    console.log(
      "Semantic search is not enabled (QDRANT_URL + SEARCH_EMBEDDINGS_URL, " +
        "SEARCH_SEMANTIC_DISABLED must be unset/false). Nothing to backfill.",
    );
    console.log(
      `Configuration: embeddings=${status.embeddingsConfigured ? "set" : "missing"} ` +
        `qdrant=${status.qdrantConfigured ? "set" : "missing"} ` +
        `collection=${status.collection}`,
    );
    return;
  }

  if (!MONGODB_URI) {
    console.error("MONGODB_URI is required");
    process.exit(1);
  }

  if (!publicBaseConfigured()) {
    console.error(
      "PUBLIC_URL (or NEXT_PUBLIC_SITE_URL) must point at the public site, " +
        "otherwise relative /uploads/... paths cannot be embedded.",
    );
    process.exit(1);
  }

  await mongoose.connect(MONGODB_URI);
  console.log(
    `Connected to MongoDB (${APPLY ? "APPLY" : "DRY-RUN"}, batch=${BATCH_SIZE}` +
      `${MAX_POSTS > 0 ? `, limit=${MAX_POSTS}` : ""}${FORCE ? ", force" : ""})`,
  );

  const tally: Tally = { indexed: 0, pending: 0, skipped: 0, failed: 0 };
  let processed = 0;
  let cursor = 0;
  let batchNumber = 0;

  try {
    for (;;) {
      const batch = await Post.find({
        id: { $gt: cursor },
        imageUrl: { $nin: ["", null] },
      })
        .select("id imageUrl thumbnailUrl contentRating meta createdAt")
        .sort({ id: 1 })
        .limit(BATCH_SIZE)
        .lean();

      if (batch.length === 0) break;
      batchNumber += 1;

      await runPool(batch, CONCURRENCY, async (raw) => {
        const post = raw as unknown as Parameters<typeof backfillPost>[0];
        const postId = postVectorId(post);
        if (postId !== null) cursor = Math.max(cursor, postId);
        processed += 1;

        if (!postEmbeddingMediaUrl(post)) {
          tally.skipped += 1;
          return;
        }

        if (!APPLY) {
          tally.pending += 1;
          return;
        }

        const outcome = await backfillPost(post, { force: FORCE });
        tally[outcome] += 1;
      });

      console.log(
        `Batch ${batchNumber}: ${batch.length} posts (cursor=${cursor}) — ` +
          `${APPLY ? `indexed=${tally.indexed} skipped=${tally.skipped} failed=${tally.failed}` : `would index=${tally.pending} not resolvable=${tally.skipped}`}`,
      );

      if (MAX_POSTS > 0 && processed >= MAX_POSTS) {
        console.log(`Reached --limit=${MAX_POSTS}, stopping.`);
        break;
      }
    }

    console.log(
      APPLY
        ? `Done: ${processed} posts scanned, ${tally.indexed} indexed, ` +
            `${tally.skipped} skipped, ${tally.failed} failed.`
        : `Dry run finished: ${processed} posts scanned, ` +
            `${tally.pending} would be indexed, ${tally.skipped} not resolvable. ` +
            `Re-run with --apply to write.`,
    );
    if (tally.failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error("Backfill failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

async function runPool<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        await task(items[index]);
      }
    },
  );
  await Promise.all(workers);
}

function publicBaseConfigured(): boolean {
  const raw = (
    process.env.PUBLIC_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    ""
  ).trim();
  return /^https?:\/\//i.test(raw);
}

main();
