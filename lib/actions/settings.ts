"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { CACHE_TAGS } from "@/lib/reference-cache";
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

  // Parse per-division Kas Divisi nominal (`div_kas_<uuid>`) & Plafon Pagu RAB (`div_rab_<uuid>`)
  const divRateUpdates: Array<{ id: string; nominal: number }> = [];
  const divRabUpdates: Array<{ id: string; rabBudget: number }> = [];
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("div_kas_")) {
      const divisionId = key.slice("div_kas_".length);
      if (!z.string().uuid().safeParse(divisionId).success) continue;
      const rawStr = String(value ?? "").trim();
      const check = nonNegativeIntString.safeParse(rawStr);
      if (!check.success) {
        return {
          success: false,
          error: "Tarif Kas Divisi per divisi harus berupa bilangan bulat Rupiah (>= 0).",
        };
      }
      divRateUpdates.push({ id: divisionId, nominal: Number(rawStr) });
    } else if (key.startsWith("div_rab_")) {
      const divisionId = key.slice("div_rab_".length);
      if (!z.string().uuid().safeParse(divisionId).success) continue;
      const rawStr = String(value ?? "").trim();
      const check = nonNegativeIntString.safeParse(rawStr);
      if (!check.success) {
        return {
          success: false,
          error: "Plafon Pagu RAB per divisi harus berupa bilangan bulat Rupiah (>= 0).",
        };
      }
      divRabUpdates.push({ id: divisionId, rabBudget: Number(rawStr) });
    }
  }

  const allDivIds = Array.from(
    new Set([...divRateUpdates.map((d) => d.id), ...divRabUpdates.map((d) => d.id)])
  );

  const supabase = getSupabaseAdmin();
  const [existingSettingsRes, existingDivisionsRes] = await Promise.all([
    supabase.from("app_settings").select("key, value"),
    allDivIds.length > 0
      ? supabase
          .from("divisions")
          .select("id, name, kas_divisi_nominal, rab_budget")
          .in("id", allDivIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (existingSettingsRes.error) {
    return {
      success: false,
      error: `Gagal membaca pengaturan saat ini: ${existingSettingsRes.error.message}`,
    };
  }

  if (existingDivisionsRes.error) {
    return {
      success: false,
      error: `Gagal membaca tarif divisi saat ini: ${existingDivisionsRes.error.message}`,
    };
  }

  const existingMap = new Map<string, string>(
    (existingSettingsRes.data ?? []).map((row) => [row.key, row.value])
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

  const existingDivMap = new Map(
    (existingDivisionsRes.data ?? []).map((d) => [
      d.id,
      {
        name: d.name,
        nominal: Number(d.kas_divisi_nominal ?? 0),
        rabBudget: Number(d.rab_budget ?? 0),
      },
    ])
  );

  const changedDivisions: Array<{
    id: string;
    name: string;
    oldNominal: number;
    newNominal: number;
  }> = [];

  for (const item of divRateUpdates) {
    const current = existingDivMap.get(item.id);
    if (!current) continue;
    if (current.nominal !== item.nominal) {
      changedDivisions.push({
        id: item.id,
        name: current.name,
        oldNominal: current.nominal,
        newNominal: item.nominal,
      });
    }
  }

  const changedRabDivisions: Array<{
    id: string;
    name: string;
    oldRabBudget: number;
    newRabBudget: number;
  }> = [];

  for (const item of divRabUpdates) {
    const current = existingDivMap.get(item.id);
    if (!current) continue;
    if (current.rabBudget !== item.rabBudget) {
      changedRabDivisions.push({
        id: item.id,
        name: current.name,
        oldRabBudget: current.rabBudget,
        newRabBudget: item.rabBudget,
      });
    }
  }

  if (
    Object.keys(newChanged).length === 0 &&
    changedDivisions.length === 0 &&
    changedRabDivisions.length === 0
  ) {
    return { success: true, message: "Tidak ada perubahan yang disimpan." };
  }

  if (Object.keys(newChanged).length > 0) {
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
  }

  if (changedDivisions.length > 0) {
    for (const div of changedDivisions) {
      const { error: divErr } = await supabase
        .from("divisions")
        .update({ kas_divisi_nominal: div.newNominal })
        .eq("id", div.id);

      if (divErr) {
        return {
          success: false,
          error: `Gagal menyimpan tarif Kas Divisi untuk ${div.name}: ${divErr.message}`,
        };
      }
    }

    await writeAuditLog({
      actorUserId: auth.session.id,
      action: "UPDATE_DIVISION_KAS_RATES",
      tableName: "divisions",
      recordId: null,
      oldData: Object.fromEntries(changedDivisions.map((d) => [d.name, d.oldNominal])),
      newData: Object.fromEntries(changedDivisions.map((d) => [d.name, d.newNominal])),
      reason: `Pembaruan tarif KAS_DIVISI pada ${changedDivisions.length} divisi`,
    });
  }

  if (changedRabDivisions.length > 0) {
    for (const div of changedRabDivisions) {
      const { error: rabErr } = await supabase
        .from("divisions")
        .update({ rab_budget: div.newRabBudget })
        .eq("id", div.id);

      if (rabErr) {
        return {
          success: false,
          error: `Gagal menyimpan Plafon Pagu RAB untuk ${div.name}: ${rabErr.message}`,
        };
      }
    }

    await writeAuditLog({
      actorUserId: auth.session.id,
      action: "UPDATE_DIVISION_RAB_BUDGETS",
      tableName: "divisions",
      recordId: null,
      oldData: Object.fromEntries(changedRabDivisions.map((d) => [d.name, d.oldRabBudget])),
      newData: Object.fromEntries(changedRabDivisions.map((d) => [d.name, d.newRabBudget])),
      reason: `Pembaruan Plafon Pagu RAB pada ${changedRabDivisions.length} divisi`,
    });
  }

  revalidateTag(CACHE_TAGS.SETTINGS, { expire: 0 });
  revalidateTag(CACHE_TAGS.DIVISIONS, { expire: 0 });
  revalidatePath("/settings");
  revalidatePath("/cash");
  revalidatePath("/expenses");
  revalidatePath("/divisions");
  revalidatePath("/fines");
  revalidatePath("/members");
  revalidatePath("/reports");
  revalidatePath("/");

  const totalUpdates =
    Object.keys(newChanged).length + changedDivisions.length + changedRabDivisions.length;
  return {
    success: true,
    message: `${totalUpdates} parameter pengaturan berhasil diperbarui.`,
  };
}
