"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const divisionInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nama divisi minimal 2 karakter.")
    .max(80, "Nama divisi maksimal 80 karakter."),
  rabBudget: z
    .string()
    .trim()
    .regex(/^\d+$/, "Pagu RAB harus berupa bilangan bulat Rupiah (>= 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 0, "Pagu RAB tidak valid."),
});

export async function createDivisionAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = divisionInputSchema.safeParse({
    name: formData.get("name"),
    rabBudget: formData.get("rabBudget") || "0",
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data divisi tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("divisions")
    .insert({
      name: parsed.data.name,
      rab_budget: parsed.data.rabBudget,
      is_active: true,
    })
    .select("id, name, rab_budget, is_active")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      return { success: false, error: "Nama divisi sudah terdaftar." };
    }
    return { success: false, error: error?.message ?? "Gagal menambahkan divisi." };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "CREATE_DIVISION",
    tableName: "divisions",
    recordId: data.id,
    oldData: null,
    newData: {
      name: data.name,
      rab_budget: Number(data.rab_budget),
      is_active: data.is_active,
    },
    reason: "Penambahan master divisi baru",
  });

  revalidatePath("/divisions");
  return { success: true, message: `Divisi "${data.name}" berhasil ditambahkan.` };
}

export async function updateDivisionAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const id = String(formData.get("id") ?? "").trim();
  if (!id) {
    return { success: false, error: "ID divisi tidak valid." };
  }

  const parsed = divisionInputSchema.safeParse({
    name: formData.get("name"),
    rabBudget: formData.get("rabBudget") || "0",
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data divisi tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data: existing, error: fetchError } = await supabase
    .from("divisions")
    .select("id, name, rab_budget, is_active")
    .eq("id", id)
    .maybeSingle();

  if (fetchError || !existing) {
    return { success: false, error: "Divisi tidak ditemukan." };
  }

  const { data: updated, error: updateError } = await supabase
    .from("divisions")
    .update({
      name: parsed.data.name,
      rab_budget: parsed.data.rabBudget,
    })
    .eq("id", id)
    .select("id, name, rab_budget, is_active")
    .single();

  if (updateError || !updated) {
    if (updateError?.code === "23505") {
      return { success: false, error: "Nama divisi tersebut sudah digunakan." };
    }
    return { success: false, error: updateError?.message ?? "Gagal memperbarui divisi." };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "UPDATE_DIVISION",
    tableName: "divisions",
    recordId: id,
    oldData: {
      name: existing.name,
      rab_budget: Number(existing.rab_budget),
    },
    newData: {
      name: updated.name,
      rab_budget: Number(updated.rab_budget),
    },
    reason: "Perubahan nama / pagu RAB divisi",
  });

  revalidatePath("/divisions");
  return { success: true, message: `Divisi "${updated.name}" berhasil diperbarui.` };
}

export async function toggleDivisionStatusAction(
  id: string,
  nextActive: boolean,
  reason?: string
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { data: existing, error: fetchError } = await supabase
    .from("divisions")
    .select("id, name, is_active")
    .eq("id", id)
    .maybeSingle();

  if (fetchError || !existing) {
    return { success: false, error: "Divisi tidak ditemukan." };
  }

  if (existing.is_active === nextActive) {
    return { success: true, message: "Status divisi tidak berubah." };
  }

  const { error: updateError } = await supabase
    .from("divisions")
    .update({ is_active: nextActive })
    .eq("id", id);

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: nextActive ? "REACTIVATE_DIVISION" : "DEACTIVATE_DIVISION",
    tableName: "divisions",
    recordId: id,
    oldData: { is_active: existing.is_active, name: existing.name },
    newData: { is_active: nextActive, name: existing.name },
    reason:
      reason?.trim() ||
      (nextActive ? "Aktivasi kembali divisi" : "Penonaktifan divisi (soft-disable)"),
  });

  revalidatePath("/divisions");
  return {
    success: true,
    message: nextActive
      ? `Divisi "${existing.name}" diaktifkan kembali.`
      : `Divisi "${existing.name}" berhasil dinonaktifkan.`,
  };
}
