"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const createUserSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .min(3, "Username minimal 3 karakter.")
      .max(32, "Username maksimal 32 karakter.")
      .regex(/^[a-z0-9._-]+$/, "Username hanya boleh huruf kecil, angka, titik, garis bawah, atau strip (tanpa spasi)."),
    fullName: z
      .string()
      .trim()
      .min(2, "Nama lengkap minimal 2 karakter.")
      .max(100, "Nama lengkap maksimal 100 karakter."),
    role: z.enum(["INTI", "DIVISI", "DANUS"]),
    divisionId: z.string().trim().optional(),
    pin: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "PIN harus berupa tepat 6 digit angka."),
  })
  .superRefine((val, ctx) => {
    if (val.role === "DIVISI" && !val.divisionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Divisi wajib dipilih untuk pengurus dengan role DIVISI.",
        path: ["divisionId"],
      });
    }
    if (val.role !== "DIVISI" && val.divisionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Divisi tidak boleh diisi untuk role INTI atau DANUS.",
        path: ["divisionId"],
      });
    }
  });

const resetPinSchema = z.object({
  userId: z.string().uuid("ID pengurus tidak valid."),
  newPin: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "PIN baru harus berupa tepat 6 digit angka."),
  reason: z
    .string()
    .trim()
    .min(3, "Alasan reset PIN minimal 3 karakter.")
    .max(200, "Alasan maksimal 200 karakter."),
});

export async function createUserAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const role = String(formData.get("role") ?? "");
  const rawDivisionId = String(formData.get("divisionId") ?? "").trim();

  const parsed = createUserSchema.safeParse({
    username: formData.get("username"),
    fullName: formData.get("fullName"),
    role,
    divisionId: role === "DIVISI" ? rawDivisionId || undefined : undefined,
    pin: formData.get("pin"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data pengurus tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();

  if (parsed.data.role === "DIVISI" && parsed.data.divisionId) {
    const { data: division } = await supabase
      .from("divisions")
      .select("id, is_active")
      .eq("id", parsed.data.divisionId)
      .maybeSingle();

    if (!division || !division.is_active) {
      return { success: false, error: "Divisi tidak ditemukan atau sudah nonaktif." };
    }
  }

  const pinHash = await bcrypt.hash(parsed.data.pin, 10);

  const { data, error } = await supabase
    .from("users")
    .insert({
      username: parsed.data.username,
      full_name: parsed.data.fullName,
      role: parsed.data.role,
      division_id: parsed.data.role === "DIVISI" ? parsed.data.divisionId : null,
      pin_hash: pinHash,
      pin_version: 1,
      failed_attempts: 0,
      locked_until: null,
      is_active: true,
    })
    .select("id, username, full_name, role, division_id, pin_version, is_active")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      return { success: false, error: `Username "@${parsed.data.username}" sudah digunakan.` };
    }
    return { success: false, error: error?.message ?? "Gagal membuat akun pengurus." };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "CREATE_USER",
    tableName: "users",
    recordId: data.id,
    oldData: null,
    newData: {
      username: data.username,
      full_name: data.full_name,
      role: data.role,
      division_id: data.division_id,
      pin_version: data.pin_version,
      is_active: data.is_active,
    },
    reason: "Pembuatan akun pengurus baru",
  });

  revalidatePath("/users");
  return {
    success: true,
    message: `Akun pengurus "${data.full_name}" (@${data.username}) berhasil dibuat.`,
  };
}

export async function resetUserPinAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = resetPinSchema.safeParse({
    userId: formData.get("userId"),
    newPin: formData.get("newPin"),
    reason: formData.get("reason"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data reset PIN tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data: targetUser, error: fetchError } = await supabase
    .from("users")
    .select("id, username, full_name, pin_version, is_active")
    .eq("id", parsed.data.userId)
    .maybeSingle();

  if (fetchError || !targetUser) {
    return { success: false, error: "Akun pengurus tidak ditemukan." };
  }

  if (!targetUser.is_active) {
    return { success: false, error: "Tidak dapat mereset PIN akun yang sudah nonaktif." };
  }

  const nextPinVersion = targetUser.pin_version + 1;
  const newPinHash = await bcrypt.hash(parsed.data.newPin, 10);

  const { error: updateError } = await supabase
    .from("users")
    .update({
      pin_hash: newPinHash,
      pin_version: nextPinVersion,
      failed_attempts: 0,
      locked_until: null,
    })
    .eq("id", targetUser.id);

  if (updateError) {
    return { success: false, error: `Gagal mereset PIN: ${updateError.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "RESET_USER_PIN",
    tableName: "users",
    recordId: targetUser.id,
    oldData: { pin_version: targetUser.pin_version, username: targetUser.username },
    newData: { pin_version: nextPinVersion, username: targetUser.username },
    reason: parsed.data.reason,
  });

  revalidatePath("/users");
  return {
    success: true,
    message: `PIN untuk "${targetUser.full_name}" berhasil di-reset (versi v${nextPinVersion}). Semua sesi perangkat lama otomatis berakhir.`,
  };
}

export async function deactivateUserAction(userId: string): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (userId === auth.session.id) {
    return {
      success: false,
      error: "Anda tidak dapat menonaktifkan akun Anda sendiri saat sedang login.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data: targetUser, error: fetchError } = await supabase
    .from("users")
    .select("id, username, full_name, role, is_active")
    .eq("id", userId)
    .maybeSingle();

  if (fetchError || !targetUser) {
    return { success: false, error: "Akun pengurus tidak ditemukan." };
  }

  if (!targetUser.is_active) {
    return { success: true, message: "Akun pengurus ini sudah nonaktif." };
  }

  const { error: updateError } = await supabase
    .from("users")
    .update({ is_active: false })
    .eq("id", userId);

  if (updateError) {
    return { success: false, error: `Gagal menonaktifkan pengurus: ${updateError.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "DEACTIVATE_USER",
    tableName: "users",
    recordId: targetUser.id,
    oldData: { is_active: true, username: targetUser.username, full_name: targetUser.full_name },
    newData: { is_active: false, username: targetUser.username, full_name: targetUser.full_name },
    reason: "Penonaktifan akun pengurus (sesi langsung diputus, jejak audit dipertahankan)",
  });

  revalidatePath("/users");
  return {
    success: true,
    message: `Pengurus "${targetUser.full_name}" (@${targetUser.username}) dinonaktifkan dan sesinya langsung dicabut.`,
  };
}
