"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { CACHE_TAGS } from "@/lib/reference-cache";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { DANUS_DAY_LABELS } from "@/lib/danus-constants";
import type { ActionResult, DanusDay } from "@/lib/types";

const publicSelectSchema = z.object({
  memberId: z.string().uuid("Pilih nama anggota terlebih dahulu."),
  nim: z
    .string()
    .trim()
    .min(3, "Masukkan NIM Anda dengan benar untuk verifikasi.")
    .max(40, "Format NIM terlalu panjang."),
  dayOfWeek: z.enum(["SENIN", "SELASA", "RABU", "KAMIS", "JUMAT"], {
    message: "Pilih hari Danus yang valid (Senin–Jumat).",
  }),
});

export async function publicSelectDanusDayAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const parsed = publicSelectSchema.safeParse({
    memberId: formData.get("memberId"),
    nim: formData.get("nim"),
    dayOfWeek: formData.get("dayOfWeek"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input pemilihan jadwal tidak valid.",
    };
  }

  const { memberId, nim, dayOfWeek } = parsed.data;
  const dayLabel = DANUS_DAY_LABELS[dayOfWeek];
  const supabase = getSupabaseAdmin();

  // 1) Parallel check: plotting switch, member identity, daily total quota, and live count on that day
  const [plottingOpenRes, dailyQuotaSettingRes, legacyQuotaRes, memberRes, assignedCountRes] =
    await Promise.all([
      supabase
        .from("app_settings")
        .select("value")
        .eq("key", "danus_plotting_open")
        .maybeSingle(),
      supabase
        .from("app_settings")
        .select("value")
        .eq("key", `danus_daily_quota_${dayOfWeek}`)
        .maybeSingle(),
      supabase
        .from("danus_day_quotas")
        .select("quota")
        .eq("day_of_week", dayOfWeek),
      supabase
        .from("members")
        .select("id, full_name, nim, status, danus_day")
        .eq("id", memberId)
        .maybeSingle(),
      supabase
        .from("members")
        .select("id", { count: "exact", head: true })
        .eq("status", "ACTIVE")
        .eq("danus_day", dayOfWeek),
    ]);

  const isPlottingOpen =
    (plottingOpenRes.data?.value ?? "false").trim().toLowerCase() === "true";
  if (!isPlottingOpen) {
    return {
      success: false,
      error: "Pemilihan jadwal Danus saat ini sedang ditutup oleh pengurus.",
    };
  }

  const member = memberRes.data;
  if (!member || member.status !== "ACTIVE") {
    return {
      success: false,
      error: "Data anggota aktif tidak ditemukan.",
    };
  }

  if (member.nim.trim().toLowerCase() !== nim.trim().toLowerCase()) {
    return {
      success: false,
      error: "Verifikasi NIM tidak cocok dengan nama anggota yang dipilih.",
    };
  }

  if (member.danus_day) {
    return {
      success: false,
      error: `Jadwal atas nama ${member.full_name} sudah terkunci pada hari ${
        DANUS_DAY_LABELS[member.danus_day as DanusDay] ?? member.danus_day
      }.`,
    };
  }

  // 2) Pure daily total quota validation (no per-division / per-shift limit)
  const rawSettingQuota = dailyQuotaSettingRes.data?.value;
  let dailyQuota = 0;
  if (rawSettingQuota !== undefined && rawSettingQuota !== null) {
    const parsedNum = Number(rawSettingQuota);
    dailyQuota = Number.isFinite(parsedNum) && parsedNum >= 0 ? Math.trunc(parsedNum) : 0;
  } else {
    dailyQuota = (legacyQuotaRes.data ?? []).reduce(
      (sum, row) => sum + Math.max(0, Number(row.quota ?? 0)),
      0
    );
  }

  const currentAssigned = assignedCountRes.count ?? 0;

  if (dailyQuota <= 0) {
    return {
      success: false,
      error: `Kuota hari ${dayLabel} belum dibuka (kuota = 0).`,
    };
  }

  if (currentAssigned >= dailyQuota) {
    return {
      success: false,
      error: `Slot hari ${dayLabel} sudah penuh (${currentAssigned} / ${dailyQuota}). Silakan pilih hari lain.`,
    };
  }

  // 3) Lock member's chosen day with optimistic `danus_day IS NULL` guard
  const { data: updated, error: updateErr } = await supabase
    .from("members")
    .update({ danus_day: dayOfWeek })
    .eq("id", member.id)
    .is("danus_day", null)
    .select("id, full_name, danus_day")
    .maybeSingle();

  if (updateErr || !updated) {
    return {
      success: false,
      error: updateErr?.message || "Jadwal sudah terkunci sebelumnya atau gagal menyimpan.",
    };
  }

  await supabase.from("audit_logs").insert({
    actor_id: null,
    action: "PUBLIC_SELECT_DANUS_DAY",
    table_name: "members",
    record_id: member.id,
    old_data: { danus_day: null },
    new_data: { danus_day: dayOfWeek, daily_quota: dailyQuota },
    reason: `Pemilihan jadwal publik Danus oleh ${member.full_name} (hari ${dayLabel})`,
  });

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/danus/plotting");
  revalidatePath("/danus");

  return {
    success: true,
    message: `Jadwal Danus untuk ${updated.full_name} berhasil dikunci pada hari ${dayLabel}.`,
  };
}
