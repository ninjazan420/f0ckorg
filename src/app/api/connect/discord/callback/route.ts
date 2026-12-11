import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { DISCORD_CALLBACK_URL } from "@/lib/config";

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const code = searchParams.get("code");
    const state = searchParams.get("state");

    // Verify session
    const session = await getServerSession(authOptions);
    if (!session || !session.user) {
      return NextResponse.redirect(
        new URL("/login?error=unauthorized", request.url),
      );
    }

    // Verify state
    const savedState = request.cookies.get("discord_oauth_state")?.value;
    if (!state || !savedState || state !== savedState) {
      return NextResponse.redirect(
        new URL("/account?error=invalid_state", request.url),
      );
    }

    const discordClientId = process.env.AUTH_DISCORD_ID;
    const discordClientSecret = process.env.AUTH_DISCORD_SECRET;

    if (!discordClientId || !discordClientSecret) {
      console.error("Discord credentials missing");
      return NextResponse.redirect(
        new URL("/account?error=server_configuration_error", request.url),
      );
    }

    // Exchange code for token
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: discordClientId,
        client_secret: discordClientSecret,
        grant_type: "authorization_code",
        code: code!,
        redirect_uri: DISCORD_CALLBACK_URL,
      }),
    });

    if (!tokenResponse.ok) {
      console.error(
        "Discord token exchange failed:",
        await tokenResponse.text(),
      );
      return NextResponse.redirect(
        new URL("/account?error=token_exchange_failed", request.url),
      );
    }

    const tokenData = await tokenResponse.json();
    const accessToken = tokenData.access_token;

    // Get User Info
    const userResponse = await fetch("https://discord.com/api/users/@me", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!userResponse.ok) {
      return NextResponse.redirect(
        new URL("/account?error=user_info_failed", request.url),
      );
    }

    const discordUser = await userResponse.json();

    // Update Database
    await dbConnect();

    // Prüfe ob Discord ID bereits von einem anderen User verwendet wird
    const existingUser = await User.findOne({ discordId: discordUser.id });
    if (existingUser && existingUser._id.toString() !== session.user.id) {
      return NextResponse.redirect(
        new URL("/account?error=discord_already_linked", request.url),
      );
    }

    // Aktualisiere den aktuellen User mit Discord-Daten
    // Felder direkt auf Schema-Ebene (ohne 'auth.' Prefix) für Konsistenz mit User-Model
    await User.findByIdAndUpdate(session.user.id, {
      $set: {
        discordId: discordUser.id,
        discordUsername: discordUser.username,
      },
    });

    // Success redirect
    const response = NextResponse.redirect(
      new URL("/account?discord-linked=true", request.url),
    );

    // Clear state cookie
    response.cookies.delete("discord_oauth_state");

    return response;
  } catch (error) {
    console.error("Discord linking error:", error);
    return NextResponse.redirect(
      new URL("/account?error=server_error", request.url),
    );
  }
}
