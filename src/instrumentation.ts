/**
 * Runs once when the Next.js server starts (not during builds).
 *
 * One-time repairs that must not require manual steps:
 * - Legacy premium flags: accounts created while the schema default was
 *   `false` carry an explicit-looking opt-out (`hideAds: false`,
 *   `keepOriginalVideoQuality: false`), which the opt-out perk logic reads
 *   as "user wants ads / wants downscale". Unset those schema-default
 *   values so default-ON applies again. Genuine `true` values are untouched.
 *   Idempotent: after the first successful run there is nothing left to
 *   match, so later starts are a single cheap no-op query each.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const [{ default: dbConnect }, { default: User }] = await Promise.all([
        import("@/lib/db/mongodb"),
        import("@/models/User"),
      ]);
      await dbConnect();
      const [hideAds, videoQuality] = await Promise.all([
        User.updateMany(
          { "premium.hideAds": false },
          { $unset: { "premium.hideAds": "" } },
        ),
        User.updateMany(
          { "premium.keepOriginalVideoQuality": false },
          { $unset: { "premium.keepOriginalVideoQuality": "" } },
        ),
      ]);
      const repaired =
        (hideAds.modifiedCount ?? 0) + (videoQuality.modifiedCount ?? 0);
      if (repaired > 0) {
        console.log(
          `Premium flags auto-repair: ${hideAds.modifiedCount ?? 0} hideAds, ${videoQuality.modifiedCount ?? 0} video-quality rows fixed.`,
        );
      }
    } catch (error) {
      // Never crash server startup over a best-effort repair.
      console.warn(
        "Premium flags auto-repair skipped:",
        error instanceof Error ? error.message : error,
      );
    }
  }
}
