import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getPublicUrl } from "@/lib/public-url";
import { shouldUseSecureCookies } from "@/lib/auth-cookie-policy";
import { authOptions } from "@/lib/auth";
import { GITHUB_CALLBACK_URL } from "@/lib/config";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session || !session.user) {
    return NextResponse.redirect(getPublicUrl("/login"));
  }

  const githubClientId = process.env.AUTH_GITHUB_ID || process.env.AUTH_GITHUB_CLIENT_ID;
  if (!githubClientId) {
    return NextResponse.json(
      { error: "GitHub Client ID not configured" },
      { status: 500 },
    );
  }

  // State carries the linking intent so the jwt callback can attach the
  // GitHub identity to the signed-in account instead of a new session.
  const state = `link-account-${session.user.id}-${Date.now()}`;

  const githubAuthUrl = new URL("https://github.com/login/oauth/authorize");
  githubAuthUrl.searchParams.set("client_id", githubClientId);
  githubAuthUrl.searchParams.set("redirect_uri", GITHUB_CALLBACK_URL);
  githubAuthUrl.searchParams.set("response_type", "code");
  githubAuthUrl.searchParams.set("scope", "read:user user:email");
  githubAuthUrl.searchParams.set("state", state);

  const response = NextResponse.redirect(githubAuthUrl.toString());

  response.cookies.set("github_oauth_state", state, {
    httpOnly: true,
    secure: shouldUseSecureCookies(),
    sameSite: "lax",
    maxAge: 60 * 10, // 10 minutes
  });

  return response;
}
