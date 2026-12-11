import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { GITHUB_CALLBACK_URL } from "@/lib/config";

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

    // Verify state (CSRF protection, same contract as the Discord flow)
    const savedState = request.cookies.get("github_oauth_state")?.value;
    if (!state || !savedState || state !== savedState) {
      return NextResponse.redirect(
        new URL("/account?error=invalid_state", request.url),
      );
    }

    const githubClientId = process.env.AUTH_GITHUB_ID || process.env.AUTH_GITHUB_CLIENT_ID;
    const githubClientSecret = process.env.AUTH_GITHUB_SECRET || process.env.AUTH_GITHUB_CLIENT_SECRET;

    if (!githubClientId || !githubClientSecret) {
      console.error("GitHub credentials missing");
      return NextResponse.redirect(
        new URL("/account?error=server_configuration_error", request.url),
      );
    }

    // Exchange code for token
    const tokenResponse = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: githubClientId,
          client_secret: githubClientSecret,
          grant_type: "authorization_code",
          code: code!,
          redirect_uri: GITHUB_CALLBACK_URL,
        }),
      },
    );

    if (!tokenResponse.ok) {
      console.error("GitHub token exchange failed:", await tokenResponse.text());
      return NextResponse.redirect(
        new URL("/account?error=token_exchange_failed", request.url),
      );
    }

    const tokenData = await tokenResponse.json();
    const accessToken = tokenData.access_token;

    if (!accessToken) {
      return NextResponse.redirect(
        new URL("/account?error=token_exchange_failed", request.url),
      );
    }

    // Get user info
    const userResponse = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
      },
    });

    if (!userResponse.ok) {
      return NextResponse.redirect(
        new URL("/account?error=user_info_failed", request.url),
      );
    }

    const githubUser = await userResponse.json();

    await dbConnect();

    // Reject if this GitHub account is already linked to a different user
    const existingUser = await User.findOne({ githubId: String(githubUser.id) });
    if (existingUser && existingUser._id.toString() !== session.user.id) {
      return NextResponse.redirect(
        new URL("/account?error=github_already_linked", request.url),
      );
    }

    await User.findByIdAndUpdate(session.user.id, {
      $set: {
        githubId: String(githubUser.id),
        githubUsername: githubUser.login,
      },
    });

    const response = NextResponse.redirect(
      new URL("/account?github-linked=true", request.url),
    );

    response.cookies.delete("github_oauth_state");

    return response;
  } catch (error) {
    console.error("GitHub linking error:", error);
    return NextResponse.redirect(
      new URL("/account?error=server_error", request.url),
    );
  }
}
