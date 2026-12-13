import mongoose from "mongoose";

/**
 * One recorded profile visit (7.1 visitor system).
 *
 * Product rules baked into this schema:
 *  - Visits are stored **permanently** ("internally for us, forever"): there
 *    is intentionally NO TTL / `expireAfterSeconds` index. Internal history
 *    keeps every retained hour-window row; the public surface only ever
 *    shows the newest 8 distinct public visitors (see
 *    `src/lib/profile-visits.ts`).
 *  - No IP address and no user-agent are stored. Anonymous visits therefore
 *    cannot be aggregated into a meaningful row (see
 *    `recordProfileVisit` in `src/lib/profile-visits-server.ts`): they are
 *    skipped instead of written. `anonymous` exists so such rows could be
 *    represented later, and so the field is explicit instead of implied.
 *  - No `visitorUsername` snapshot. Only the `visitorId` ref is stored and
 *    the display data (username, avatar, nicknameStyle, premium) is joined
 *    from the `User` collection at read time. A snapshot would freeze a
 *    stale (and possibly renamed-away) identity onto every row, duplicate
 *    mutable profile data, and keep advertising a deleted account's name.
 *    With the join, a deleted visitor simply yields no user document and
 *    the visit drops out of the public list, while the internal row remains
 *    as an anonymous-by-now aggregate trace.
 *  - `hiddenFromPublic` freezes the visitor's invisible-browsing choice at
 *    the time of the visit (premium setting), so toggling the setting later
 *    does not rewrite history. The hourly upsert in the server helper
 *    refreshes it only when the same pair revisits within the window.
 */

export interface IProfileVisit extends mongoose.Document {
  /** The visiting user. `null` only for (currently never written) anonymous rows. */
  visitorId: mongoose.Types.ObjectId | null;
  /** The profile that was visited. */
  profileId: mongoose.Types.ObjectId;
  anonymous: boolean;
  /** True when the visitor used premium invisible browsing for this visit. */
  hiddenFromPublic: boolean;
  visitedAt: Date;
}

const profileVisitSchema = new mongoose.Schema<IProfileVisit>(
  {
    visitorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
      default: null,
    },
    profileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    anonymous: {
      type: Boolean,
      required: true,
      default: false,
    },
    hiddenFromPublic: {
      type: Boolean,
      required: true,
      default: false,
    },
    visitedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    // `visitedAt` is the only timestamp this collection needs; the hourly
    // upsert refreshes it in place.
    timestamps: false,
    versionKey: false,
  },
);

// Public list + dedupe: newest visits of one profile first.
profileVisitSchema.index(
  { profileId: 1, visitedAt: -1 },
  { name: "profile_visit_profile_recent" },
);

// "Profiles I visited": newest visits of one visitor first (hourly-window
// upsert lookup in `recordProfileVisit`).
profileVisitSchema.index(
  { visitorId: 1, visitedAt: -1 },
  { name: "profile_visit_visitor_recent" },
);

const ProfileVisit =
  mongoose.models.ProfileVisit ||
  mongoose.model<IProfileVisit>("ProfileVisit", profileVisitSchema);

export default ProfileVisit;
