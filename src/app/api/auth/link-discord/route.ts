import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getPublicUrl } from "@/lib/public-url";
import { shouldUseSecureCookies } from "@/lib/auth-cookie-policy";
import { authOptions } from "@/lib/auth";
import { DISCORD_CALLBACK_URL } from "@/lib/config";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session || !session.user) {
    return NextResponse.redirect(getPublicUrl("/login"));
  }

  // Erstelle Discord OAuth URL mit spezieller State für Account-Verknüpfung
  const discordClientId = process.env.AUTH_DISCORD_ID;
  if (!discordClientId) {
    return NextResponse.json(
      { error: "Discord Client ID not configured" },
      { status: 500 },
    );
  }

  // Use a custom callback route to avoid conflict with NextAuth's main callback
  const redirectUri = DISCORD_CALLBACK_URL;

  // Create state to prevent CSRF
  const state = `link-account-${session.user.id}-${Date.now()}`;

  const discordAuthUrl = new URL("https://discord.com/oauth2/authorize");
  discordAuthUrl.searchParams.set("client_id", discordClientId);
  discordAuthUrl.searchParams.set("redirect_uri", redirectUri);
  discordAuthUrl.searchParams.set("response_type", "code");
  discordAuthUrl.searchParams.set("scope", "identify email");
  discordAuthUrl.searchParams.set("state", state);

  const response = NextResponse.redirect(discordAuthUrl.toString());

  // Set state cookie for verification
  response.cookies.set("discord_oauth_state", state, {
    httpOnly: true,
    secure: shouldUseSecureCookies(),
    sameSite: "lax",
    maxAge: 60 * 10, // 10 minutes
  });

  return response;
}
