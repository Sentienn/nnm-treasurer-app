import { NextResponse } from "next/server";
import { clearSessionCookie, getSession } from "@/lib/auth";

export async function GET(request: Request) {
  // Only clear the cookie if the session is actually invalid/revoked
  // (prevents CSRF forced-logout of an active valid session).
  const session = await getSession();
  if (!session) {
    await clearSessionCookie();
  }

  const loginUrl = new URL("/login", request.url);
  return NextResponse.redirect(loginUrl);
}
