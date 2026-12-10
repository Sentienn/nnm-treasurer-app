"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  clearSessionCookie,
  hasAnyUser,
  setSessionCookie,
  signSessionToken,
} from "@/lib/auth";
import { formatRemainingDuration } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult, UserRole } from "@/lib/types";

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Username minimal 3 karakter.")
  .max(32, "Username maksimal 32 karakter.")
  .regex(/^[a-z0-9._-]+$/, "Username hanya boleh huruf kecil, angka, titik, garis bawah, atau strip (tanpa spasi).");

const pinSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "PIN harus berupa tepat 6 digit angka.");

const bootstrapSchema = z
  .object({
    username: usernameSchema,
    fullName: z.string().trim().min(2, "Nama lengkap minimal 2 karakter.").max(100, "Nama terlalu panjang."),
    pin: pinSchema,
    confirmPin: z.string().trim(),
  })
  .refine((data) => data.pin === data.confirmPin, {
    message: "Konfirmasi PIN tidak cocok.",
    path: ["confirmPin"],
  });

const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Username wajib diisi.")
    .refine((v) => !/\s/.test(v), "Username tidak boleh mengandung spasi."),
  pin: pinSchema,
});

export async function bootstrapSetupAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const parsed = bootstrapSchema.safeParse({
    username: formData.get("username"),
    fullName: formData.get("fullName"),
    pin: formData.get("pin"),
    confirmPin: formData.get("confirmPin"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data tidak valid.",
    };
  }

  let createdUser: {
    id: string;
    role: UserRole;
    division_id: string | null;
    pin_version: number;
  };

  try {
    const exists = await hasAnyUser();
    if (exists) {
      return {
        success: false,
        error: "Sistem sudah diinisialisasi. Silakan masuk melalui halaman login.",
      };
    }

    const pinHash = await bcrypt.hash(parsed.data.pin, 10);
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("rpc_bootstrap_first_inti_user", {
      p_username: parsed.data.username,
      p_full_name: parsed.data.fullName,
      p_pin_hash: pinHash,
    });

    if (error || !data) {
      const msg = error?.message ?? "Gagal membuat akun INTI pertama.";
      if (msg.includes("BOOTSTRAP_ALREADY_COMPLETED")) {
        return {
          success: false,
          error: "Sistem sudah diinisialisasi oleh pengurus lain. Silakan login.",
        };
      }
      return { success: false, error: msg };
    }

    createdUser = data as {
      id: string;
      role: UserRole;
      division_id: string | null;
      pin_version: number;
    };

    const token = await signSessionToken({
      userId: createdUser.id,
      role: createdUser.role,
      divisionId: createdUser.division_id,
      pinVersion: createdUser.pin_version,
    });

    await setSessionCookie(token);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Terjadi kesalahan saat inisialisasi akun.",
    };
  }

  redirect("/");
}

export async function loginAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const parsed = loginSchema.safeParse({
    username: formData.get("username"),
    pin: formData.get("pin"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Username atau PIN tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data: user, error } = await supabase
    .from("users")
    .select("id, username, full_name, role, division_id, pin_hash, pin_version, failed_attempts, locked_until, is_active")
    .eq("username", parsed.data.username)
    .maybeSingle();

  if (error) {
    return {
      success: false,
      error: "Gagal menghubungi server autentikasi. Coba beberapa saat lagi.",
    };
  }

  if (!user) {
    return {
      success: false,
      error: "Username atau PIN salah.",
    };
  }

  if (!user.is_active) {
    return {
      success: false,
      error: "Akun pengurus ini sudah dinonaktifkan. Hubungi Bendahara Inti.",
    };
  }

  const nowMs = Date.now();
  const lockedUntilMs = user.locked_until ? new Date(user.locked_until).getTime() : 0;

  if (lockedUntilMs > nowMs) {
    return {
      success: false,
      error: `Akun terkunci sementara karena 5x salah PIN. Coba lagi dalam ${formatRemainingDuration(user.locked_until!)}.`,
    };
  }

  const isPinValid = await bcrypt.compare(parsed.data.pin, user.pin_hash);

  if (!isPinValid) {
    // Reset attempt counter if a previous lock window has expired
    const baseAttempts = lockedUntilMs > 0 && lockedUntilMs <= nowMs ? 0 : user.failed_attempts;
    const nextAttempts = baseAttempts + 1;
    const shouldLock = nextAttempts >= 5;
    const nextLockedUntil = shouldLock ? new Date(nowMs + 15 * 60 * 1000).toISOString() : null;

    await supabase
      .from("users")
      .update({
        failed_attempts: nextAttempts,
        locked_until: nextLockedUntil,
      })
      .eq("id", user.id);

    if (shouldLock) {
      return {
        success: false,
        error: "PIN salah 5 kali berturut-turut. Akun dikunci selama 15 menit.",
      };
    }

    return {
      success: false,
      error: `Username atau PIN salah. Sisa percobaan: ${5 - nextAttempts} kali.`,
    };
  }

  // Login succeeded: reset lockout counters & issue JWT
  await supabase
    .from("users")
    .update({
      failed_attempts: 0,
      locked_until: null,
    })
    .eq("id", user.id);

  const token = await signSessionToken({
    userId: user.id,
    role: user.role as UserRole,
    divisionId: user.division_id ?? null,
    pinVersion: user.pin_version,
  });

  await setSessionCookie(token);
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}
