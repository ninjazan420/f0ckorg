import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";

/**
 * One-time repair for legacy premium rows.
 *
 * The premium perks use opt-out semantics (`flag !== false`): premium users
 * get the perk unless they explicitly turned it off. But the schema default
 * was `false`, so every premium account created before the fix carries an
 * explicit-looking `false` — treated as "user wants ads / wants downscale".
 *
 * This endpoint unsets those schema-default `false` values (leaving real
 * `true` values untouched), restoring default-ON behavior. Users who truly
 * opted out can re-disable the toggle afterwards. Idempotent: a second run
 * repairs 0 documents.
 */
export async function POST() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.role || session.user.role !== "admin") {
      return NextResponse.json({ error: "Admin only" }, { status: 403 });
    }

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

    return NextResponse.json({
      success: true,
      hideAdsRepaired: hideAds.modifiedCount ?? 0,
      videoQualityRepaired: videoQuality.modifiedCount ?? 0,
    });
  } catch (error) {
    console.error("Premium flags migration failed:", error);
    return NextResponse.json(
      { error: "Migration failed" },
      { status: 500 },
    );
  }
}
