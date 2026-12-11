import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "./auth";
import dbConnect from "./db/mongodb";
import { cookies } from "next/headers";
import { validateApiKey } from "./api-key-auth";

export type ApiResponse<T = unknown> = {
  data?: T;
  error?: string;
};

/**
 * Identity handed to route handlers. `authSource` tells you whether the caller
 * proved identity with a session cookie or a premium API key. `role` comes
 * from the DB (api-key auth looks it up, session auth takes it from the JWT).
 */
export interface AuthIdentity {
  id: string;
  role?: string;
  authSource: "session" | "api-key";
}

export function withAuth<T>(
  handler: (session: { user: AuthIdentity }) => Promise<T>,
) {
  return async (req: Request): Promise<Response> => {
    try {
      // Session authentication …
      const session = await getServerSession(authOptions);

      let identity: AuthIdentity | null = null;
      if (session?.user?.id) {
        identity = {
          id: session.user.id,
          role: (session.user as { role?: string }).role,
          authSource: "session",
        };
      } else {
        // … or a valid API key (X-API-Key). Write endpoints only accept
        // "full"-scope keys, so read-only keys can never mutate state.
        const keyResult = await validateApiKey(req as never);
        if (
          keyResult.authenticated &&
          keyResult.userId &&
          keyResult.scope !== "read"
        ) {
          identity = {
            id: keyResult.userId,
            role: keyResult.role,
            authSource: "api-key",
          };
        }
      }

      if (!identity) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }

      // Call the handler with the identity
      const result = await handler({ user: identity });

      // If handler returned a Response/NextResponse, return it as-is
      if (result instanceof Response) {
        return result;
      }

      // Otherwise wrap in JSON response
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      console.error("Auth error:", error);
      return new Response(JSON.stringify({ error: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  };
}

export async function withModeratorAuth<T>(
  handler: (
    session: Awaited<ReturnType<typeof getServerSession>>,
  ) => Promise<T>,
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    // Check if user is admin or moderator
    if (!["admin", "moderator"].includes(session.user.role)) {
      return NextResponse.json(
        { error: "Insufficient permissions" },
        { status: 403 },
      );
    }

    await dbConnect();
    const result = await handler(session);
    return NextResponse.json(result);
  } catch (error) {
    console.error("API error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "An error occurred" },
      { status: 500 },
    );
  }
}

// For admin-specific endpoints
export async function withAdminAuth<T>(
  handler: (
    session: Awaited<ReturnType<typeof getServerSession>>,
  ) => Promise<T>,
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    // Check if user is admin
    if (session.user.role !== "admin") {
      return NextResponse.json(
        { error: "Insufficient permissions" },
        { status: 403 },
      );
    }

    await dbConnect();
    const result = await handler(session);
    return NextResponse.json(result);
  } catch (error) {
    console.error("API error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "An error occurred" },
      { status: 500 },
    );
  }
}

export function createApiResponse<T>(data: T): ApiResponse<T> {
  return { data };
}

export function createErrorResponse(
  message: string,
  status = 400,
): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

// Helper function for CSRF validation
export async function validateCsrfToken(req: Request): Promise<boolean> {
  try {
    const csrfToken = req.headers.get("x-csrf-token");
    if (!csrfToken) return false;

    const cookieStore = await cookies();
    const csrfCookie = cookieStore.get("next-auth.csrf-token");
    if (!csrfCookie?.value) return false;

    return csrfCookie.value.includes(csrfToken);
  } catch (error) {
    console.error("Error validating CSRF token:", error);
    return false;
  }
}
