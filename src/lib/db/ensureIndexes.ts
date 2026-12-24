import User from "../../models/User";
import Post from "../../models/Post";
import Tag from "../../models/Tag";
import Pool from "../../models/Pool";
import Comment from "../../models/Comment";
import MoneroPayment from "../../models/MoneroPayment";
import ProfileVisit from "../../models/ProfileVisit";
import PremiumPointTransaction from "../../models/PremiumPointTransaction";
import PremiumGift from "../../models/PremiumGift";
import { CreateIndexesOptions } from "mongodb";
interface IndexInfo {
  name: string;
  fields: { [key: string]: 1 | -1 };
  options: CreateIndexesOptions;
}

const USER_INDEXES: IndexInfo[] = [
  {
    name: "email_1",
    fields: { email: 1 },
    options: { unique: true, sparse: true }, // sparse erlaubt null/undefined Werte
  },
  {
    name: "username_1",
    fields: { username: 1 },
    options: { unique: true },
  },
  {
    name: "bio_1",
    fields: { bio: 1 },
    options: { sparse: true },
  },
  {
    name: "favorites_1",
    fields: { favorites: 1 },
    options: { sparse: true },
  },
  {
    name: "likes_1",
    fields: { likes: 1 },
    options: { sparse: true },
  },
  {
    name: "role_1",
    fields: { role: 1 },
    options: {},
  },
  {
    name: "comments_1",
    fields: { comments: 1 },
    options: { sparse: true },
  },
  {
    name: "tags_1",
    fields: { tags: 1 },
    options: { sparse: true },
  },
  {
    name: "discordId_1",
    fields: { discordId: 1 },
    options: { unique: true, sparse: true },
  },
  {
    name: "discordUsername_1",
    fields: { discordUsername: 1 },
    options: { sparse: true },
  },
  {
    name: "followers_1",
    fields: { followers: 1 },
    options: { sparse: true },
  },
  {
    name: "following_1",
    fields: { following: 1 },
    options: { sparse: true },
  },
  {
    name: "lastSeen_1",
    fields: { lastSeen: 1 },
    options: {},
  },
];

const POST_INDEXES: IndexInfo[] = [
  {
    name: "id_1",
    fields: { id: 1 },
    options: { unique: true },
  },
  {
    name: "post_author_1",
    fields: { author: 1 },
    options: { sparse: true },
  },
  {
    name: "post_contentRating_1",
    fields: { contentRating: 1 },
    options: {},
  },
  {
    name: "post_tags_1",
    fields: { tags: 1 },
    options: {},
  },
  {
    name: "post_createdAt_-1",
    fields: { createdAt: -1 },
    options: {},
  },
  {
    name: "post_tags_createdAt_-1",
    fields: { tags: 1, createdAt: -1 },
    options: {},
  },
  {
    name: "post_isPinned_-1_createdAt_-1",
    fields: { isPinned: -1, createdAt: -1 },
    options: {},
  },
  {
    name: "post_isAd_1",
    fields: { isAd: 1 },
    options: {},
  },
  {
    // 7.0.0 (WS-G): duplicate detection looks up band candidates with
    // `meta.imageHashBands: { $in: [...] }` (see src/lib/upload-duplicates.ts).
    // Same name mongoose would derive from the schema field, so a database
    // that already has it is only re-verified, never re-created.
    name: "meta.imageHashBands_1",
    fields: { "meta.imageHashBands": 1 },
    options: {},
  },
];

const TAG_INDEXES: IndexInfo[] = [
  {
    name: "tag_id_1",
    fields: { id: 1 },
    options: { unique: true },
  },
  {
    name: "tag_name_1",
    fields: { name: 1 },
    options: { unique: true },
  },
  {
    name: "tag_type_1",
    fields: { type: 1 },
    options: {},
  },
  {
    name: "tag_postsCount_-1",
    fields: { postsCount: -1 },
    options: {},
  },
  {
    name: "tag_newPostsToday_-1",
    fields: { newPostsToday: -1 },
    options: {},
  },
  {
    name: "tag_createdAt_-1",
    fields: { createdAt: -1 },
    options: {},
  },
];

const COMMENT_INDEXES: IndexInfo[] = [
  {
    name: "post_1",
    fields: { post: 1 },
    options: {},
  },
  {
    name: "post_1_createdAt_-1",
    fields: { post: 1, createdAt: -1 },
    options: {},
  },
  {
    name: "author_1",
    fields: { author: 1 },
    options: { sparse: true },
  },
  {
    name: "author_1_createdAt_-1",
    fields: { author: 1, createdAt: -1 },
    options: {},
  },
  {
    name: "status_1",
    fields: { status: 1 },
    options: {},
  },
  {
    name: "createdAt_-1",
    fields: { createdAt: -1 },
    options: {},
  },
];

const POOL_INDEXES: IndexInfo[] = [
  {
    name: "pool_name_1",
    fields: { name: 1 },
    options: {},
  },
  {
    name: "pool_creator_1",
    fields: { creator: 1 },
    options: { sparse: true },
  },
  {
    name: "pool_contentRating_1",
    fields: { contentRating: 1 },
    options: {},
  },
  {
    name: "pool_isPublic_1",
    fields: { isPublic: 1 },
    options: {},
  },
  {
    name: "pool_createdAt_-1",
    fields: { createdAt: -1 },
    options: {},
  },
  {
    name: "pool_updatedAt_-1",
    fields: { updatedAt: -1 },
    options: {},
  },
];

const MONERO_PAYMENT_INDEXES: IndexInfo[] = [
  {
    // One open (pending) ticket per user - the DB-level half of the
    // "no pending-ticket spam" rule enforced in the API routes.
    name: "monero_payment_user_pending_unique",
    fields: { userId: 1 },
    options: {
      unique: true,
      partialFilterExpression: { status: "pending" },
    },
  },
  {
    name: "monero_payment_status_createdAt_-1",
    fields: { status: 1, createdAt: -1 },
    options: {},
  },
  {
    name: "monero_payment_userId_1_status_1",
    fields: { userId: 1, status: 1 },
    options: {},
  },
];


const PROFILE_VISIT_INDEXES: IndexInfo[] = [
  {
    name: "profile_visit_profile_recent",
    fields: { profileId: 1, visitedAt: -1 },
    options: {},
  },
  {
    name: "profile_visit_visitor_recent",
    fields: { visitorId: 1, visitedAt: -1 },
    options: { sparse: true },
  },
];

const PREMIUM_POINT_INDEXES: IndexInfo[] = [
  {
    name: "premium_points_user_recent",
    fields: { userId: 1, createdAt: -1 },
    options: {},
  },
  {
    name: "premium_points_user_action_recent",
    fields: { userId: 1, action: 1, createdAt: -1 },
    options: {},
  },
  {
    name: "premium_points_idempotency",
    fields: { idempotencyKey: 1 },
    options: { unique: true, sparse: true },
  },
];

const PREMIUM_GIFT_INDEXES: IndexInfo[] = [
  {
    name: "premium_gift_token_unique",
    fields: { tokenHash: 1 },
    options: {
      unique: true,
      partialFilterExpression: { tokenHash: { $type: "string" } },
    },
  },
  {
    name: "premium_gift_payment_ref_unique",
    fields: { paymentRef: 1 },
    options: {
      unique: true,
      partialFilterExpression: { paymentRef: { $type: "string" } },
    },
  },
  {
    name: "premium_gift_idempotency_unique",
    fields: { idempotencyKey: 1 },
    options: {
      unique: true,
      partialFilterExpression: { idempotencyKey: { $type: "string" } },
    },
  },
  {
    name: "premium_gift_creator_recent",
    fields: { createdBy: 1, createdAt: -1 },
    options: {},
  },
  {
    name: "premium_gift_status_recent",
    fields: { status: 1, createdAt: -1 },
    options: {},
  },
];

export async function ensureIndexes() {
  try {
    console.log("Checking database indexes...");

    // Ensure User indexes
    await ensureCollectionIndexes(User, USER_INDEXES);

    // Ensure Post indexes
    await ensureCollectionIndexes(Post, POST_INDEXES);

    // Ensure Tag indexes
    await ensureCollectionIndexes(Tag, TAG_INDEXES);

    // Ensure Comment indexes
    await ensureCollectionIndexes(Comment, COMMENT_INDEXES);

    // Ensure Pool indexes
    await ensureCollectionIndexes(Pool, POOL_INDEXES);

    // Ensure MoneroPayment indexes
    await ensureCollectionIndexes(MoneroPayment, MONERO_PAYMENT_INDEXES);

    // Ensure ProfileVisit indexes (public visitor list + history queries)
    await ensureCollectionIndexes(ProfileVisit, PROFILE_VISIT_INDEXES);

    // Ensure PremiumPointTransaction indexes (balance + caps + idempotency)
    await ensureCollectionIndexes(PremiumPointTransaction, PREMIUM_POINT_INDEXES);

    // Ensure PremiumGift indexes (token lookup, payment refs, idempotency)
    await ensureCollectionIndexes(PremiumGift, PREMIUM_GIFT_INDEXES);

    console.log("Database indexes verified successfully");
  } catch (error) {
    console.error("Error ensuring indexes:", error);
    throw error;
  }
}

async function ensureCollectionIndexes(
  model: any,
  requiredIndexes: IndexInfo[],
) {
  const collection = model.collection;
  const collectionName = collection.collectionName;

  console.log(`Checking indexes for ${collectionName}...`);

  // Get existing indexes
  const existingIndexes = await collection.listIndexes().toArray();
  const existingIndexNames = existingIndexes.map(
    (index: { name: string; key: Record<string, unknown> }) => index.name,
  );

  // Create a map of field keys to existing indexes
  const existingFieldsMap = new Map();
  existingIndexes.forEach(
    (index: { name: string; key: Record<string, unknown> }) => {
      const fieldKey = JSON.stringify(Object.keys(index.key).sort());
      existingFieldsMap.set(fieldKey, index.name);
    },
  );

  // Check and create missing indexes
  for (const index of requiredIndexes) {
    // Get a normalized representation of the fields in this index
    const fieldKey = JSON.stringify(Object.keys(index.fields).sort());

    // Check if an index on the same fields already exists, regardless of name
    const existingIndexName = existingFieldsMap.get(fieldKey);

    if (!existingIndexName) {
      // No index exists for these fields, create it
      console.log(
        `Creating missing index: ${index.name} for ${collectionName}`,
      );
      try {
        await collection.createIndex(index.fields, {
          name: index.name,
          ...index.options,
        } as CreateIndexesOptions);
      } catch (err) {
        console.warn(
          `Warning: Failed to create index ${index.name} for ${collectionName}:`,
          err,
        );
        // Continue with other indexes rather than failing completely
      }
    } else if (existingIndexName !== index.name) {
      // Index exists but with a different name - log but don't try to change it
      console.log(
        `Index for fields ${fieldKey} already exists with name ${existingIndexName} (wanted ${index.name})`,
      );
    }
  }

  console.log(`Indexes for ${collectionName} verified`);
}
