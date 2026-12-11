import { NextResponse } from "next/server";
import { resolveMoneroPricing } from "@/lib/monero";
import { renderMoneroQrDataUri } from "@/lib/moneroQr";
import { rateLimitLegacy } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

function clientKey(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "anon";
  return `monero_quote_${ip}`;
}

/**
 * Public Monero price quote.
 *
 * Delivers the receive address, the USD *and* XMR amount for all four plans and
 * a ready-to-render QR data URI per plan, so the Premium page can show prices
 * to signed-out visitors too. Rate-limited per IP because it fans out to an
 * external price API.
 */
export async function GET(req: Request) {
  const limited = rateLimitLegacy(clientKey(req), 60, 60);
  if (limited) return limited;

  try {
    const pricing = await resolveMoneroPricing();

    const plans = await Promise.all(
      pricing.plans.map(async (plan) => ({
        id: plan.id,
        label: plan.label,
        usd: plan.usd,
        months: plan.months,
        per: plan.per,
        save: plan.save,
        xmr: plan.xmr,
        uri: plan.uri,
        qrDataUri: await renderMoneroQrDataUri(plan.uri),
      })),
    );

    return NextResponse.json(
      {
        walletAddress: pricing.walletAddress,
        rateUsdPerXmr: pricing.rateUsdPerXmr,
        rateSource: pricing.rateSource,
        hasFixedPlanRates: pricing.hasFixedPlanRates,
        plans,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    // Missing / malformed MONERO_WALLET_ADDRESS is an operator problem, not a
    // user error - report it as "not available" without leaking the cause.
    console.error("Monero quote failed:", error);
    return NextResponse.json(
      { error: "Monero payments are currently unavailable" },
      { status: 503 },
    );
  }
}
