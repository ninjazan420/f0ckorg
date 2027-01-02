import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import {
  MAX_PUSH_ENDPOINT_LENGTH,
  MAX_PUSH_USER_AGENT_LENGTH,
} from "@/lib/pushSubscription";

interface IPremiumInfo {
  isActive: boolean;
  hideAds: boolean;
  maxGifSize: boolean;
  keepOriginalVideoQuality: boolean;
  subscriptionId?: string;
  customerId?: string;
  plan?: 'monthly' | 'quarterly' | 'halfyearly' | 'yearly';
  tier?: 'basic' | 'pro' | 'enterprise';
  startDate?: Date;
  endDate?: Date;
  /** Extra gift/points duration stacked after endDate (milliseconds). */
  bonusMs?: number;
  cancelAtPeriodEnd?: boolean;
  /**
   * Stripe webhook bookkeeping. Historically written through the raw
   * collection (see `src/app/api/stripe/webhook/route.ts`), so these keys
   * existed in documents without being declared here. Declaring them makes
   * reads, `lean()` results and `save()` writes agree. All optional with no
   * defaults - existing stored values are left untouched.
   */
  stripeStatus?: string;
  lastEventId?: string;
  lastEventType?: string;
  lastEventAt?: Date;
  pendingPlan?: string;
  pendingSubscriptionId?: string;
  pendingSessionId?: string;
  pendingReason?: string;
  pendingSince?: Date;
  /** Set by `revokePremium` when the webhook pulled access. */
  revocationReason?: string;
  lastInvoiceEventId?: string;
  lastInvoiceEventAt?: Date;
  nicknameStyle?: {
    type: "solid" | "gradient" | "animated";
    value: string | string[];
  };
  avatarFrame?: "glow" | "fire" | "ice" | "emerald" | "neon" | "gold" | "rainbow" | null;
  font?: string;
  invoices?: Array<{
    id: string;
    amount: number;
    currency: string;
    status: string;
    created: Date;
    invoiceUrl?: string;
    receiptUrl?: string;
  }>;
}

/**
 * One Web Push subscription (one browser/device). Stored per user so a user
 * can receive push on several devices; `endpoint` is the stable key.
 * Endpoints are capability URLs, so the field is `select: false` and never
 * exposed through the API.
 */
export interface IPushSubscription {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent: string;
  createdAt: Date;
}

/**
 * Moderation state of an account.
 *
 * `role === "banned"` is the coarse account lock. The three blocks below make
 * moderation expiring, explainable and revocable:
 *   - `banned*` → full account ban (`bannedUntil` null = permanent)
 *   - `uploadBan*` and `commentBan*` → independent, time-boxed pipelines
 *   - `*ByStaffAt` → audit stamps only
 *
 * Every field is optional: documents written before a field existed simply
 * read as "not restricted", so no migration is required.
 */
export interface IUserModeration {
  bannedUntil?: Date | null;
  banReason?: string | null;
  bannedAt?: Date | null;
  bannedBy?: mongoose.Types.ObjectId | null;
  banNoticePending?: boolean;
  sessionVersion?: number;
  /** Uploads: future date = suspended, `uploadBanPermanent` = no expiry. */
  uploadBanUntil?: Date | null;
  uploadBanPermanent?: boolean;
  uploadBanReason?: string | null;
  uploadBanBy?: mongoose.Types.ObjectId | null;
  uploadBanSetAt?: Date | null;
  /** Comments: same rules as uploads. */
  commentBanUntil?: Date | null;
  commentBanPermanent?: boolean;
  commentBanReason?: string | null;
  commentBanBy?: mongoose.Types.ObjectId | null;
  commentBanSetAt?: Date | null;
  /** Audit: staff renamed this account (the name itself lives in `username`). */
  nicknameChangedByStaffAt?: Date | null;
  nicknameChangedByStaffBy?: mongoose.Types.ObjectId | null;
  /** Audit: staff removed the profile banner. */
  bannerRemovedByStaffAt?: Date | null;
  /** Audit: staff removed the avatar. */
  avatarRemovedByStaffAt?: Date | null;
}

interface IUser extends mongoose.Document {
  email: string;
  name?: string;
  username: string;
  password: string;
  bio?: string;
  avatar?: string;
  createdAt: Date;
  lastSeen: Date;
  updatedAt: Date;
  role: "user" | "premium" | "moderator" | "admin" | "banned";
  storageQuota: number;
  usedStorage: number;
  resetPasswordToken?: string;
  resetPasswordExpires?: Date;
  pools: mongoose.Types.ObjectId[];
  followers: mongoose.Types.ObjectId[];
  following: mongoose.Types.ObjectId[];
  /**
   * Per-type notification opt-outs. Canonical keys live in
   * `@/lib/notificationSettings` (comments, replies, likes, favorites,
   * mentions, system, newFollowers, dms, tagUpdates). Missing subdocument
   * = all enabled (backwards compatible with legacy user docs).
   */
  notificationSettings?: {
    comments: boolean;
    replies: boolean;
    likes: boolean;
    favorites: boolean;
    mentions: boolean;
    system: boolean;
    newFollowers: boolean;
    dms: boolean;
    tagUpdates: boolean;
  };
  /**
   * Web Push subscriptions for browser notifications. Optional (legacy
   * users have none), capped per user by MAX_PUSH_SUBSCRIPTIONS_PER_USER,
   * and excluded from API responses.
   */
  pushSubscriptions?: IPushSubscription[];
  premium?: IPremiumInfo;
  /** Ban state plus the time-boxed upload/comment pipelines (see schema). */
  moderation?: IUserModeration;
  privacySettings?: {
    isProfilePrivate: boolean;
    showBio: boolean;
    showComments: boolean;
    showLikes: boolean;
    showDislikes: boolean;
    showFavorites: boolean;
    showUploads: boolean;
    showPools: boolean;
    allowSearchIndexing: boolean;
    /** Banner visibility on /users cards and the /post uploader box. */
    showProfileHeader: boolean;
    /**
     * Show the recent-visitors strip on the public profile. Default true
     * (legacy documents without the field are shown by the reader logic in
     * `src/lib/profile-visits.ts`); the profile owner always sees their own
     * list regardless of this flag.
     */
    showVisitors: boolean;
    /**
     * Premium "invisible browsing": visits made by this user are stored
     * internally but never shown publicly with their identity. Only takes
     * effect while the user effectively has premium (enforced in
     * `src/lib/profile-visits.ts`, not by the schema).
     */
    invisibleBrowsing: boolean;
  };
  /**
   * Verhaltens-Settings (Wiedergabe/Darstellung). EINE klare Quelle:
   * Backend ist kanonisch für eingeloggte User (cross-device),
   * localStorage ist Fallback + Cache (siehe useSettings).
   */
  displaySettings?: {
    blurNsfw: boolean;
    autoplayGifs: boolean;
    autoplayVideos: boolean;
    muteAutoplay: boolean;
  };
  /**
   * Personal content filters ("mute list"). Hidden tags are matched
   * case-insensitively by exact name and only affect rendering - never
   * pagination or API results. Normalization/caps live in
   * `@/lib/tag-blacklist`; anonymous visitors keep the same list in
   * localStorage (`f0ck_hidden_tags`).
   */
  contentFilters?: {
    hiddenTags: string[];
  };
}

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: false,
      unique: true,
      sparse: true,
    },
    name: {
      type: String,
      required: false,
    },
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 3,
      maxlength: 20,
    },
    password: {
      type: String,
      required: false, // Not required for Discord users
      minlength: 6,
    },
    discordId: {
      type: String,
      required: false,
      unique: true,
      sparse: true,
    },
    discordUsername: {
      type: String,
      required: false,
    },
    githubId: {
      type: String,
      required: false,
      unique: true,
      sparse: true,
    },
    githubUsername: {
      type: String,
      required: false,
    },
    bio: {
      type: String,
      required: false,
      maxLength: 140,
      default: "",
      index: true, // Expliziter Index
    },
    avatar: {
      type: String,
      required: false,
      default: null,
    },
    favorites: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Post",
        index: true, // Expliziter Index
      },
    ],
    likes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Post",
        index: true, // Expliziter Index
      },
    ],
    dislikes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Post",
        index: true, // Expliziter Index
      },
    ],
    comments: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Comment",
        index: true,
      },
    ],
    tags: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Tag",
        index: true,
      },
    ],
    pools: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Pool",
        index: true,
      },
    ],
    followers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
    following: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
    notificationSettings: {
      comments: { type: Boolean, default: true },
      replies: { type: Boolean, default: true },
      likes: { type: Boolean, default: true },
      favorites: { type: Boolean, default: true },
      mentions: { type: Boolean, default: true },
      system: { type: Boolean, default: true },
      newFollowers: { type: Boolean, default: true },
      dms: { type: Boolean, default: true },
      tagUpdates: { type: Boolean, default: true },
      premiumGifts: { type: Boolean, default: true },
    },
    // Web Push subscriptions for browser notifications. `select: false`
    // keeps them out of every normal query - only the push routes and the
    // push service ask for this field explicitly. The API never returns it.
    pushSubscriptions: {
      type: [
        {
          _id: false,
          endpoint: {
            type: String,
            required: true,
            maxlength: MAX_PUSH_ENDPOINT_LENGTH,
          },
          expirationTime: { type: Number, default: null },
          keys: {
            p256dh: { type: String, required: true },
            auth: { type: String, required: true },
          },
          userAgent: { type: String, default: "", maxlength: MAX_PUSH_USER_AGENT_LENGTH },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      select: false,
    },
    lastSeen: {
      type: Date,
      default: Date.now,
    },
    role: {
      type: String,
      enum: ["user", "premium", "moderator", "admin", "banned"],
      default: "user",
      index: true, // Für schnellere Abfragen
    },
    uploads: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Upload",
        index: true,
      },
    ],
    storageQuota: {
      type: Number,
      default: 500 * 1024 * 1024, // 500MB Standardkontingent
      required: true,
    },
    usedStorage: {
      type: Number,
      default: 0,
      required: true,
    },
    resetPasswordToken: {
      type: String,
      required: false,
    },
    resetPasswordExpires: {
      type: Date,
      required: false,
    },
    privacySettings: {
      isProfilePrivate: { type: Boolean, default: false },
      showBio: { type: Boolean, default: true },
      showComments: { type: Boolean, default: true },
      showLikes: { type: Boolean, default: true },
      showDislikes: { type: Boolean, default: true },
      showFavorites: { type: Boolean, default: true },
      showUploads: { type: Boolean, default: true },
      showPools: { type: Boolean, default: true },
      allowSearchIndexing: { type: Boolean, default: true },
      /**
       * Profile header (banner) visibility on the compact public surfaces:
       * /users cards and the uploader box on /post/<id>. Banners are free for
       * every account. The full profile page keeps rendering it - that page IS
       * the profile.
       */
      showProfileHeader: { type: Boolean, default: true },
      /**
       * Recent-visitors strip on the public profile (7.1). Default true so
       * legacy documents behave as "shown" without any migration; readers
       * treat a missing field as true as well.
       */
      showVisitors: { type: Boolean, default: true },
      /**
       * Premium invisible browsing (7.1). Default false; only effective
       * together with effective premium (see `isInvisibleBrowsingEffective`
       * in `src/lib/profile-visits.ts`).
       */
      invisibleBrowsing: { type: Boolean, default: false },
    },
    displaySettings: {
      blurNsfw: { type: Boolean, default: true },
      autoplayGifs: { type: Boolean, default: true },
      autoplayVideos: { type: Boolean, default: true },
      muteAutoplay: { type: Boolean, default: true },
    },
    // Personal tag blacklist. Length/count caps are enforced by the
    // /api/user/content-filters route via `normalizeBlacklist`.
    contentFilters: {
      hiddenTags: {
        type: [String],
        default: [],
      },
    },
    premium: {
      isActive: {
        type: Boolean,
        default: false,
      },
      hideAds: {
        type: Boolean,
        default: false,
      },
      maxGifSize: {
        type: Boolean,
        default: false,
      },
      keepOriginalVideoQuality: {
        type: Boolean,
        default: false,
      },
      subscriptionId: String,
      customerId: String,
      plan: {
        type: String,
        enum: ["monthly", "quarterly", "halfyearly", "yearly"],
      },
      tier: {
        type: String,
        enum: ["basic", "pro", "enterprise"],
        default: "basic",
      },
      startDate: Date,
      endDate: Date,
      bonusMs: {
        type: Number,
        default: 0,
        min: 0,
      },
      cancelAtPeriodEnd: {
        type: Boolean,
        default: false,
      },
      /**
       * Stripe webhook bookkeeping (see `docs` on IPremiumInfo). Optional and
       * default-free so adding the schema keys cannot rewrite stored values.
       */
      stripeStatus: { type: String },
      lastEventId: { type: String },
      lastEventType: { type: String },
      lastEventAt: { type: Date },
      pendingPlan: { type: String },
      pendingSubscriptionId: { type: String },
      pendingSessionId: { type: String },
      pendingReason: { type: String },
      pendingSince: { type: Date },
      revocationReason: { type: String },
      lastInvoiceEventId: { type: String },
      lastInvoiceEventAt: { type: Date },
      nicknameStyle: {
        type: {
          type: String,
          enum: ["solid", "gradient", "animated"],
        },
        value: mongoose.Schema.Types.Mixed,
      },
      avatarFrame: {
        type: String,
        enum: [
          "glow",
          "fire",
          "ice",
          "emerald",
          "neon",
          "gold",
          "rainbow",
          "aurora",
          "toxic",
          "ember",
          "frost",
          "plasma",
          null,
        ],
        default: null,
      },
      font: {
        type: String,
        default: null,
      },
      invoices: [
        {
          id: String,
          amount: Number,
          currency: String,
          status: String,
          created: Date,
          invoiceUrl: String,
          receiptUrl: String,
        },
      ],
    },
    /**
     * Moderation state. `role === "banned"` is the coarse flag; the fields
     * below make bans temporary, explainable and revocable, and let a staff
     * action invalidate every existing session (`sessionVersion`).
     */
    moderation: {
      bannedUntil: { type: Date, default: null },
      banReason: { type: String, default: null, maxlength: 500 },
      bannedAt: { type: Date, default: null },
      bannedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      /** Shown once on the next successful sign-in after a ban ended. */
      banNoticePending: { type: Boolean, default: false },
      /** Incremented on force-logout; tokens carry the value they were issued with. */
      sessionVersion: { type: Number, default: 0 },
      /**
       * Time-boxed pipelines driven by
       * `/api/moderation/users/<name>/restrictions`.
       *
       * `…Until` in the future = restricted, `…Permanent: true` = no expiry
       * (the stored date is then the year-9999 sentinel). `null` / `false`
       * means "not restricted", so legacy documents need no migration. The
       * `*SetAt` / `*By` pairs are audit columns for the profile page.
       */
      uploadBanUntil: { type: Date, default: null },
      uploadBanPermanent: { type: Boolean, default: false },
      uploadBanReason: { type: String, default: null, maxlength: 500 },
      uploadBanBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      uploadBanSetAt: { type: Date, default: null },
      commentBanUntil: { type: Date, default: null },
      commentBanPermanent: { type: Boolean, default: false },
      commentBanReason: { type: String, default: null, maxlength: 500 },
      commentBanBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      commentBanSetAt: { type: Date, default: null },
      /** Audit only — a staff member renamed the account. */
      nicknameChangedByStaffAt: { type: Date, default: null },
      nicknameChangedByStaffBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      /** Audit only - staff removed the profile banner. */
      bannerRemovedByStaffAt: { type: Date, default: null },
      /** Audit only - staff removed the avatar. */
      avatarRemovedByStaffAt: { type: Date, default: null },
    },
    /**
     * Profile decoration (free for every account). Only rendered inside the
     * profile header box, never site-wide, so the rest of the UI stays untouched.
     */
    profileTheme: {
      headerUrl: { type: String, default: null },
      headerOverlay: {
        type: String,
        enum: ["none", "dark", "gradient", "vignette"],
        default: "gradient",
      },
      /** 0-100: how strongly the overlay covers the image. */
      headerOpacity: { type: Number, default: 55, min: 0, max: 100 },
      /** CSS object-position, e.g. "center", "50% 20%". */
      headerPosition: { type: String, default: "center" },
      /** 0-20px background blur so text stays readable. */
      headerBlur: { type: Number, default: 0, min: 0, max: 20 },
    },
  },
  {
    timestamps: true, // Dies erstellt automatisch createdAt und updatedAt
  },
);

// Pre-save hook to hash password
userSchema.pre("save", async function () {
  // Skip password hashing if password is not provided (Discord users)
  if (!this.password || !this.isModified("password")) return;

  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Virtuals für die Statistiken
userSchema.virtual("stats").get(function () {
  return {
    uploads: this.uploads?.length || 0,
    comments: this.comments?.length || 0,
    favorites: this.favorites?.length || 0,
    likes: this.likes?.length || 0,
    dislikes: this.dislikes?.length || 0,
    tags: this.tags?.length || 0,
    pools: this.pools?.length || 0,
  };
});

// Stellen Sie sicher, dass virtuals in JSON enthalten sind
userSchema.set("toJSON", {
  virtuals: true,
  transform: function (doc, ret: any) {
    ret.id = ret._id?.toString();
    ret._id = undefined;
    ret.__v = undefined;
    ret.password = undefined;
    return ret;
  },
});
userSchema.set("toObject", { virtuals: true });

// Prüfen ob das Model bereits existiert um Fehler zu vermeiden
const User = mongoose.models.User || mongoose.model<IUser>("User", userSchema);

export default User; // Make sure this line exists and is correct
