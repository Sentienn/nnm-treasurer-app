import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { SessionUser, UserRole } from "@/lib/types";

export const SESSION_COOKIE_NAME = "nnm_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface SessionJwtPayload {
  userId: string;
  role: UserRole;
  divisionId: string | null;
  pinVersion: number;
}

function getJwtSecretBytes(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("JWT_SECRET environment variable must be configured (min 16 characters).");
  }
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(payload: SessionJwtPayload): Promise<string> {
  return new SignJWT({
    userId: payload.userId,
    role: payload.role,
    divisionId: payload.divisionId,
    pinVersion: payload.pinVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getJwtSecretBytes());
}

export async function verifySessionToken(token: string): Promise<SessionJwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes(), {
      algorithms: ["HS256"],
    });

    if (
      typeof payload.userId !== "string" ||
      typeof payload.role !== "string" ||
      !["INTI", "DIVISI", "DANUS"].includes(payload.role) ||
      typeof payload.pinVersion !== "number"
    ) {
      return null;
    }

    return {
      userId: payload.userId,
      role: payload.role as UserRole,
      divisionId: typeof payload.divisionId === "string" ? payload.divisionId : null,
      pinVersion: payload.pinVersion,
    };
  } catch {
    return null;
  }
}

export async function setSessionCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

/**
 * Verifies the JWT cookie AND checks live DB state (is_active = true & pin_version match)
 * so revoked sessions / reset PINs die immediately.
 * Memoized per server request with React.cache() to avoid duplicate DB lookups between layout and page.
 */
export const getSession = cache(async (): Promise<SessionUser | null> => {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  const payload = await verifySessionToken(token);
  if (!payload) {
    return null;
  }

  const supabase = getSupabaseAdmin();
  const { data: user, error } = await supabase
    .from("users")
    .select("id, username, full_name, role, division_id, pin_version, is_active, division:divisions(id, name)")
    .eq("id", payload.userId)
    .maybeSingle();

  if (error || !user) {
    return null;
  }

  if (!user.is_active || user.pin_version !== payload.pinVersion) {
    return null;
  }

  const divisionObj = Array.isArray(user.division) ? user.division[0] : user.division;

  return {
    id: user.id,
    username: user.username,
    fullName: user.full_name,
    role: user.role as UserRole,
    divisionId: user.division_id ?? null,
    divisionName: divisionObj?.name ?? null,
    pinVersion: user.pin_version,
  };
});

/**
 * Guard for Server Components.
 * If cookie exists but is invalid/revoked, redirects to /api/auth/clear-session to delete cookie safely.
 */
export async function requireAuth(allowedRoles?: UserRole[]): Promise<SessionUser> {
  const cookieStore = await cookies();
  const hasRawCookie = Boolean(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  const session = await getSession();

  if (!session) {
    if (hasRawCookie) {
      redirect("/api/auth/clear-session");
    }
    redirect("/login");
  }

  if (allowedRoles && !allowedRoles.includes(session.role)) {
    redirect("/");
  }

  return session;
}

/**
 * Guard for Server Actions. Clears stale cookie directly if invalid and returns null/error without redirect.
 */
export async function requireActionAuth(
  allowedRoles?: UserRole[]
): Promise<{ session: SessionUser; error?: never } | { session?: never; error: string }> {
  const session = await getSession();
  if (!session) {
    await clearSessionCookie();
    return { error: "Sesi Anda telah berakhir atau tidak valid. Silakan login kembali." };
  }

  if (allowedRoles && !allowedRoles.includes(session.role)) {
    return { error: "Anda tidak memiliki izin untuk melakukan tindakan ini." };
  }

  return { session };
}

export async function hasAnyUser(): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { count, error } = await supabase
    .from("users")
    .select("id", { count: "exact", head: true });

  if (error) {
    throw new Error(`Gagal memeriksa status inisialisasi pengguna: ${error.message}`);
  }

  return (count ?? 0) > 0;
}
