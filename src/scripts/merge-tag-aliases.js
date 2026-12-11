#!/usr/bin/env node
/**
 * merge-tag-aliases.js - merge duplicate tag spellings into one canonical tag.
 *
 * Dry run (default, writes nothing):
 *   node src/scripts/merge-tag-aliases.js bat_man=batman hero=batman
 *
 * Apply:
 *   node src/scripts/merge-tag-aliases.js bat_man=batman --apply
 *
 * Keep the old tag document instead of merging it away:
 *   node src/scripts/merge-tag-aliases.js bat_man=batman --apply --keep-alias-tags
 *
 * What --apply does per pair:
 *   1. adds `alias` to `canonical.aliases` (so /tag/<alias> redirects)
 *   2. re-tags every post: add canonical, remove alias
 *   3. merges followers / inherited relations of the alias tag document
 *   4. deletes the alias tag document (unless --keep-alias-tags)
 *   5. recomputes postsCount / newPostsToday / newPostsThisWeek / followersCount
 *
 * MONGODB_URI comes from the environment or .env.local (see
 * migration/loadMongoUri.js) - credentials are never hardcoded or printed.
 */
const mongoose = require('mongoose');
const { getMongoUri } = require('./migration/loadMongoUri');

function normalizeTagName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const keepAliasTags = argv.includes('--keep-alias-tags');
  const pairs = [];

  for (const arg of argv) {
    if (arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq <= 0) {
      console.error(`Invalid pair "${arg}" - expected alias=canonical`);
      process.exitCode = 1;
      continue;
    }
    const alias = normalizeTagName(arg.slice(0, eq));
    const canonical = normalizeTagName(arg.slice(eq + 1));
    if (!alias || !canonical) {
      console.error(`Invalid pair "${arg}" - both sides must be non-empty`);
      process.exitCode = 1;
      continue;
    }
    if (alias === canonical) {
      console.warn(`Skipping "${arg}": alias and canonical are identical`);
      continue;
    }
    pairs.push({ alias, canonical });
  }

  return { apply, keepAliasTags, pairs };
}

function dayStarts() {
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfWeek = new Date(now);
  startOfWeek.setDate(startOfWeek.getDate() - 7);
  startOfWeek.setHours(0, 0, 0, 0);
  return { startOfToday, startOfWeek };
}

async function recomputeTagCounts({ posts, users, tag }) {
  const { startOfToday, startOfWeek } = dayStarts();
  const [postsCount, newPostsToday, newPostsThisWeek, followersCount] =
    await Promise.all([
      posts.countDocuments({ tags: tag.name }),
      posts.countDocuments({ tags: tag.name, createdAt: { $gte: startOfToday } }),
      posts.countDocuments({ tags: tag.name, createdAt: { $gte: startOfWeek } }),
      users.countDocuments({ tags: tag._id }),
    ]);
  return { postsCount, newPostsToday, newPostsThisWeek, followersCount };
}

async function mergePair({ tags, posts, users, alias, canonical, apply, keepAliasTags }) {
  console.log(`\n${alias} -> ${canonical}`);

  const canonicalTag = await tags.findOne({ name: canonical });
  if (!canonicalTag) {
    console.error(`  SKIP: canonical tag "${canonical}" does not exist`);
    process.exitCode = 1;
    return { retagged: 0, removedTag: false };
  }

  const aliasTag = await tags.findOne({ name: alias });
  const [aliasPosts, alreadyBoth] = await Promise.all([
    posts.countDocuments({ tags: alias }),
    posts.countDocuments({ $and: [{ tags: alias }, { tags: canonical }] }),
  ]);

  console.log(
    `  tag document: ${aliasTag
      ? `"${alias}" (${aliasTag.postsCount || 0} posts, ${aliasTag.followersCount || 0} followers)`
      : 'none'}`,
  );
  console.log(
    `  posts tagged "${alias}": ${aliasPosts} (${alreadyBoth} already carry "${canonical}")`,
  );
  console.log(
    `  ${apply ? 'Retagging' : 'Would retag'} ${aliasPosts} posts -> "${canonical}"`,
  );
  if (aliasTag && !keepAliasTags) {
    console.log(
      `  ${apply ? 'Merging' : 'Would merge'} the "${alias}" tag document into "${canonical}" and delete it`,
    );
  } else if (aliasTag) {
    console.log(
      `  Keeping the "${alias}" tag document (--keep-alias-tags) - it still shadows /tag/${alias}`,
    );
  }

  if (!apply) {
    return { retagged: aliasPosts, removedTag: false };
  }

  // 1. Re-tag posts: add canonical first, then remove the alias, so a post is
  //    never temporarily untagged.
  if (aliasPosts > 0) {
    await posts.updateMany({ tags: alias }, { $addToSet: { tags: canonical } });
    await posts.updateMany({ tags: alias }, { $pull: { tags: alias } });
  }

  // 2. Register the alias on the canonical tag.
  await tags.updateOne(
    { _id: canonicalTag._id },
    { $addToSet: { aliases: alias }, $set: { updatedAt: new Date() } },
  );

  // 3. Merge the alias tag document (followers, inherited relations) and drop it.
  let removedTag = false;
  if (aliasTag && String(aliasTag._id) !== String(canonicalTag._id) && !keepAliasTags) {
    const followerIds = await users.distinct('_id', { tags: aliasTag._id });
    if (followerIds.length > 0) {
      await users.updateMany(
        { _id: { $in: followerIds } },
        { $pull: { tags: aliasTag._id } },
      );
      await users.updateMany(
        { _id: { $in: followerIds } },
        { $addToSet: { tags: canonicalTag._id } },
      );
    }

    const inheritedAliases = (aliasTag.aliases || []).filter(
      (value) => value && value !== alias && value !== canonical,
    );
    const inheritedRelated = (aliasTag.relatedTags || []).filter(
      (value) => value && value !== alias && value !== canonical,
    );
    if (inheritedAliases.length > 0) {
      await tags.updateOne(
        { _id: canonicalTag._id },
        { $addToSet: { aliases: { $each: inheritedAliases } } },
      );
    }
    if (inheritedRelated.length > 0) {
      await tags.updateOne(
        { _id: canonicalTag._id },
        { $addToSet: { relatedTags: { $each: inheritedRelated } } },
      );
    }

    await tags.deleteOne({ _id: aliasTag._id });
    removedTag = true;
    console.log(`  deleted tag document "${alias}" (${followerIds.length} followers moved)`);
  }

  // 4. Recompute the canonical counters from the real collections.
  const counts = await recomputeTagCounts({ posts, users, tag: canonicalTag });
  await tags.updateOne(
    { _id: canonicalTag._id },
    { $set: { ...counts, updatedAt: new Date() } },
  );
  console.log(
    `  counts: ${counts.postsCount} posts, ${counts.newPostsToday} today, ${counts.newPostsThisWeek} this week, ${counts.followersCount} followers`,
  );

  // 5. If the alias document was kept, refresh its counters too.
  if (aliasTag && !removedTag) {
    const aliasCounts = await recomputeTagCounts({ posts, users, tag: aliasTag });
    await tags.updateOne(
      { _id: aliasTag._id },
      { $set: { ...aliasCounts, updatedAt: new Date() } },
    );
    console.log(
      `  kept "${alias}": ${aliasCounts.postsCount} posts still carry it`,
    );
  }

  return { retagged: aliasPosts, removedTag };
}

async function main() {
  const { apply, keepAliasTags, pairs } = parseArgs(process.argv.slice(2));
  if (pairs.length === 0) {
    console.error(
      'Usage: node src/scripts/merge-tag-aliases.js alias=canonical [more pairs] [--apply] [--keep-alias-tags]',
    );
    process.exit(1);
  }

  await mongoose.connect(getMongoUri());
  console.log(`Connected to MongoDB (${apply ? 'APPLY' : 'DRY-RUN'})`);

  const tags = mongoose.connection.collection('tags');
  const posts = mongoose.connection.collection('posts');
  const users = mongoose.connection.collection('users');

  let totalRetagged = 0;
  let totalRemovedTags = 0;

  try {
    for (const pair of pairs) {
      const result = await mergePair({
        tags,
        posts,
        users,
        alias: pair.alias,
        canonical: pair.canonical,
        apply,
        keepAliasTags,
      });
      totalRetagged += result.retagged;
      if (result.removedTag) totalRemovedTags += 1;
    }
  } finally {
    await mongoose.disconnect();
  }

  console.log('\n=== SUMMARY ===');
  console.log(
    `${apply ? 'Retagged' : 'Would retag'} ${totalRetagged} post-tag assignments across ${pairs.length} pair(s)`,
  );
  if (apply) {
    console.log(`Merged ${totalRemovedTags} alias tag document(s)`);
  } else {
    console.log('Dry run only - re-run with --apply to write changes.');
  }
}

main().catch((error) => {
  console.error('Merge failed:', error && error.message ? error.message : error);
  process.exit(1);
});
