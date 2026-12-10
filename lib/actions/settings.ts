"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const nonNegativeIntString = z
  .string()
  .trim()
  .regex(/^\d+$/, "Harus berupa bilangan bulat positif (Rupiah tanpa desimal).")
  .refine((v) => Number.isSafeInteger(Number(v)) && Number(v) >= 0, "Nominal di luar batas valid.");

const settingsSchema = z.object({
  kas_pleno_nominal: nonNegativeIntString,
  kas_divisi_nominal: nonNegativeIntString,
  seragam_nominal: nonNegativeIntString,
  danus_unit_price: nonNegativeIntString,
  danus_late_fine: nonNegativeIntString,
  danus_cutoff_time: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format jam cutoff harus HH:MM (WIB, 24 jam)."),
  period_months: z
    .string()
    .trim()
    .regex(/^\d+$/, "Durasi periode harus berupa angka bulan.")
    .refine((v) => {
      const n = Number(v);
      return Number.isInteger(n) && n >= 1 && n <= 24;
    }, "Durasi periode harus antara 1 sampai 24 bulan."),
  jago_account_info: z
    .string()
    .trim()
    .min(3, "Informasi rekening Bank Jago minimal 3 karakter.")
    .max(250, "Informasi rekening Bank Jago maksimal 250 karakter."),
});

const SETTING_KEYS = [
  "kas_pleno_nominal",
  "kas_divisi_nominal",
  "seragam_nominal",
  "danus_unit_price",
  "danus_late_fine",
  "danus_cutoff_time",
  "period_months",
  "jago_account_info",
] as const;

export async function updateSettingsAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const rawValues: Record<string, string> = {};
  for (const key of SETTING_KEYS) {
    rawValues[key] = String(formData.get(key) ?? "");
  }

  const parsed = settingsSchema.safeParse(rawValues);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input pengaturan tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data: existingRows, error: fetchError } = await supabase
    .from("app_settings")
    .select("key, value");

  if (fetchError) {
    return { success: false, error: `Gagal membaca pengaturan saat ini: ${fetchError.message}` };
  }

  const existingMap = new Map<string, string>(
    (existingRows ?? []).map((row) => [row.key, row.value])
  );

  const oldChanged: Record<string, string | null> = {};
  const newChanged: Record<string, string> = {};
  const nowIso = new Date().toISOString();

  for (const key of SETTING_KEYS) {
    const nextVal = parsed.data[key];
    const prevVal = existingMap.get(key) ?? null;
    if (prevVal !== nextVal) {
      oldChanged[key] = prevVal;
      newChanged[key] = nextVal;
    }
  }

  if (Object.keys(newChanged).length === 0) {
    return { success: true, message: "Tidak ada perubahan yang disimpan." };
  }

  const upsertRows = Object.entries(newChanged).map(([key, value]) => ({
    key,
    value,
    updated_at: nowIso,
    updated_by: auth.session.id,
  }));

  const { error: upsertError } = await supabase
    .from("app_settings")
    .upsert(upsertRows, { onConflict: "key" });

  if (upsertError) {
    return { success: false, error: `Gagal menyimpan pengaturan: ${upsertError.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "UPDATE_APP_SETTINGS",
    tableName: "app_settings",
    recordId: null,
    oldData: oldChanged,
    newData: newChanged,
    reason: `Pembaruan ${Object.keys(newChanged).length} parameter pengaturan sistem`,
  });

  revalidatePath("/settings");
  return {
    success: true,
    message: `${Object.keys(newChanged).length} parameter pengaturan berhasil diperbarui.`,
  };
}
