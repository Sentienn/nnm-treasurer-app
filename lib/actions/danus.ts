"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { CACHE_TAGS } from "@/lib/reference-cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { formatRupiah } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import { DANUS_DAYS, DANUS_DAY_LABELS } from "@/lib/danus-constants";
import type {
  ActionResult,
  DanusDay,
  DanusPaymentMethod,
  DanusPickupStatus,
} from "@/lib/types";

const nonNegIntField = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${label} harus bilangan bulat Rupiah (>= 0).`)
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 0, `${label} tidak valid.`);

const createDanusSessionSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, "Judul sesi Danus minimal 2 karakter.")
    .max(120, "Judul sesi Danus maksimal 120 karakter."),
  sessionDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal sesi harus YYYY-MM-DD."),
  sessionDay: z.enum(["SENIN", "SELASA", "RABU", "KAMIS", "JUMAT"], {
    message: "Hari sesi Danus wajib dipilih (Senin–Jumat).",
  }),
  cutoffTime: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format jam cutoff harus HH:MM (WIB, 24 jam)."),
  unitPrice: nonNegIntField("Harga paket"),
  lateFineAmount: nonNegIntField("Nominal denda telat"),
  capitalSource: z.enum(["INTI_CASH", "PERSONAL_ADVANCE"]),
  capitalAccountId: z.string().trim().optional(),
  capitalAmount: nonNegIntField("Nominal modal"),
  productCapitalAmount: nonNegIntField("Modal produk"),
  packagingCapitalAmount: nonNegIntField("Modal packaging/box"),
  capitalOwnerName: z
    .string()
    .trim()
    .max(100, "Nama pemilik modal maksimal 100 karakter.")
    .optional(),
});

const closeDanusSessionSchema = z.object({
  sessionId: z.string().uuid("ID sesi Danus tidak valid."),
  danusAccountId: z.string().trim().optional(),
});

const cancelDanusSessionSchema = z.object({
  sessionId: z.string().uuid("ID sesi Danus tidak valid."),
  reason: z
    .string()
    .trim()
    .min(3, "Alasan pembatalan sesi wajib diisi minimal 3 karakter.")
    .max(250, "Alasan maksimal 250 karakter."),
});

const emergencyCutoffSchema = z.object({
  sessionId: z.string().uuid("ID sesi Danus tidak valid."),
  cutoffTime: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format jam cutoff harus HH:MM (WIB, 24 jam)."),
  reason: z
    .string()
    .trim()
    .min(3, "Alasan koreksi darurat cutoff wajib diisi minimal 3 karakter.")
    .max(250, "Alasan maksimal 250 karakter."),
});

export async function createDanusSessionAction(
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const rawProd = String(formData.get("productCapitalAmount") ?? "0").trim() || "0";
  const rawPack = String(formData.get("packagingCapitalAmount") ?? "0").trim() || "0";
  const rawCap = String(formData.get("capitalAmount") ?? "0").trim() || "0";

  const parsed = createDanusSessionSchema.safeParse({
    title: formData.get("title"),
    sessionDate: formData.get("sessionDate"),
    sessionDay: formData.get("sessionDay"),
    cutoffTime: String(formData.get("cutoffTime") ?? "10:00").trim() || "10:00",
    unitPrice: String(formData.get("unitPrice") ?? "30000").trim() || "30000",
    lateFineAmount: String(formData.get("lateFineAmount") ?? "30000").trim() || "30000",
    capitalSource: formData.get("capitalSource"),
    capitalAccountId: String(formData.get("capitalAccountId") ?? "").trim() || undefined,
    capitalAmount: rawCap,
    productCapitalAmount: rawProd,
    packagingCapitalAmount: rawPack,
    capitalOwnerName: String(formData.get("capitalOwnerName") ?? "").trim() || undefined,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input sesi Danus tidak valid.",
    };
  }

  if (parsed.data.capitalSource === "INTI_CASH" && !parsed.data.capitalAccountId) {
    return {
      success: false,
      error: "Pilih akun kas INTI_WALLET untuk sumber modal Kas Inti.",
    };
  }

  if (
    parsed.data.capitalSource === "PERSONAL_ADVANCE" &&
    (!parsed.data.capitalOwnerName || parsed.data.capitalOwnerName.length < 2)
  ) {
    return {
      success: false,
      error: "Nama pemilik modal talangan pribadi wajib diisi minimal 2 karakter.",
    };
  }

  const breakdownTotal = parsed.data.productCapitalAmount + parsed.data.packagingCapitalAmount;
  const effectiveCapital = breakdownTotal > 0 ? breakdownTotal : parsed.data.capitalAmount;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_create_danus_session", {
    p_title: parsed.data.title,
    p_session_date: parsed.data.sessionDate,
    p_session_day: parsed.data.sessionDay,
    p_cutoff_time: parsed.data.cutoffTime,
    p_unit_price: parsed.data.unitPrice,
    p_late_fine_amount: parsed.data.lateFineAmount,
    p_capital_source: parsed.data.capitalSource,
    p_capital_account_id:
      parsed.data.capitalSource === "INTI_CASH" ? parsed.data.capitalAccountId : null,
    p_capital_amount: effectiveCapital,
    p_product_capital_amount: parsed.data.productCapitalAmount,
    p_packaging_capital_amount: parsed.data.packagingCapitalAmount,
    p_capital_owner_name:
      parsed.data.capitalSource === "PERSONAL_ADVANCE" ? parsed.data.capitalOwnerName : null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal membuka sesi Danus baru." };
  }

  const result = data as { participant_count?: number } | null;

  revalidatePath("/danus");
  revalidatePath("/accounts");
  revalidatePath("/");

  return {
    success: true,
    message: `Sesi Danus "${parsed.data.title}" (${DANUS_DAY_LABELS[parsed.data.sessionDay]}) dibuka dengan ${
      result?.participant_count ?? 0
    } peserta jadwal aktif.`,
  };
}

export async function updateDanusPickupAction(
  participantId: string,
  pickupStatus: DanusPickupStatus
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!["PENDING", "TAKEN", "FORFEITED"].includes(pickupStatus)) {
    return { success: false, error: "Status pengambilan tidak valid." };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_record_danus_participant", {
    p_participant_id: participantId,
    p_pickup_status: pickupStatus,
    p_record_payment: false,
    p_payment_method: null,
    p_payment_action: null,
    p_danus_account_id: null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal mengubah status pengambilan." };
  }

  revalidatePath("/danus");
  return {
    success: true,
    message: `Status pengambilan diperbarui ke ${pickupStatus}.`,
  };
}

export async function recordDanusPaymentAction(
  participantId: string,
  danusAccountId: string,
  paymentMethod: DanusPaymentMethod
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!danusAccountId) {
    return { success: false, error: "Pilih akun tujuan DANUS_WALLET terlebih dahulu." };
  }

  if (paymentMethod !== "CASH" && paymentMethod !== "QRIS") {
    return { success: false, error: "Metode pembayaran harus CASH (Tunai) atau QRIS." };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_danus_participant", {
    p_participant_id: participantId,
    p_pickup_status: null,
    p_record_payment: true,
    p_payment_method: paymentMethod,
    p_payment_action: "PAY",
    p_danus_account_id: danusAccountId,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal mencatat pembayaran Danus." };
  }

  const result = data as {
    payment_status?: string;
    amount_paid?: number;
    generated_fine_id?: string | null;
  } | null;

  revalidatePath("/danus");
  revalidatePath("/fines");
  revalidatePath("/accounts");
  revalidatePath("/");

  const methodLabel = paymentMethod === "CASH" ? "Tunai" : "QRIS";
  const lateInfo =
    result?.payment_status === "PAID_LATE" && result?.generated_fine_id
      ? " (Lewat cutoff WIB — denda telat otomatis dibuat)."
      : " (Tepat waktu).";

  return {
    success: true,
    message: `Pembayaran Danus ${formatRupiah(result?.amount_paid ?? 0)} via ${methodLabel} tercatat${lateInfo}`,
  };
}

export async function switchDanusPaymentMethodAction(
  participantId: string,
  nextMethod: DanusPaymentMethod
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (nextMethod !== "CASH" && nextMethod !== "QRIS") {
    return { success: false, error: "Metode pembayaran tujuan tidak valid." };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_record_danus_participant", {
    p_participant_id: participantId,
    p_pickup_status: null,
    p_record_payment: false,
    p_payment_method: nextMethod,
    p_payment_action: "SWITCH_METHOD",
    p_danus_account_id: null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal mengubah metode pembayaran." };
  }

  revalidatePath("/danus");
  return {
    success: true,
    message: `Metode pembayaran diubah ke ${nextMethod === "CASH" ? "Tunai" : "QRIS"}.`,
  };
}

export async function cancelDanusPaymentAction(
  participantId: string,
  fallbackDanusAccountId: string
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_record_danus_participant", {
    p_participant_id: participantId,
    p_pickup_status: null,
    p_record_payment: false,
    p_payment_method: null,
    p_payment_action: "CANCEL_PAYMENT",
    p_danus_account_id: fallbackDanusAccountId || null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal membatalkan pembayaran peserta." };
  }

  revalidatePath("/danus");
  revalidatePath("/fines");
  revalidatePath("/accounts");
  revalidatePath("/");

  return {
    success: true,
    message: "Pembayaran peserta berhasil dibatalkan dan saldo DANUS_WALLET disesuaikan.",
  };
}

export async function closeDanusSessionAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = closeDanusSessionSchema.safeParse({
    sessionId: formData.get("sessionId"),
    danusAccountId: String(formData.get("danusAccountId") ?? "").trim() || undefined,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data penutupan sesi tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_close_danus_session", {
    p_session_id: parsed.data.sessionId,
    p_danus_account_id: parsed.data.danusAccountId || null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal menutup sesi Danus." };
  }

  const result = data as {
    total_gross_revenue?: number;
    capital_reimbursed?: number;
    capital_shortfall?: number;
    debt_participants_count?: number;
  } | null;

  revalidatePath("/danus");
  revalidatePath("/fines");
  revalidatePath("/expenses");
  revalidatePath("/accounts");
  revalidatePath("/");

  const shortfallNote =
    (result?.capital_shortfall ?? 0) > 0
      ? ` Selisih kurang modal ${formatRupiah(result?.capital_shortfall)} dicatat sebagai DANUS_CAPITAL_SHORTFALL.`
      : "";

  return {
    success: true,
    message: `Sesi ditutup! Omzet kotor ${formatRupiah(
      result?.total_gross_revenue ?? 0
    )}, modal dikembalikan ${formatRupiah(result?.capital_reimbursed ?? 0)}, piutang baru ${
      result?.debt_participants_count ?? 0
    } anggota.${shortfallNote}`,
  };
}

export async function cancelDanusSessionAction(
  sessionId: string,
  reason: string
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = cancelDanusSessionSchema.safeParse({ sessionId, reason });
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data pembatalan sesi tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_cancel_danus_session", {
    p_session_id: parsed.data.sessionId,
    p_reason: parsed.data.reason,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal membatalkan sesi Danus." };
  }

  revalidatePath("/danus");
  revalidatePath("/accounts");
  revalidatePath("/");

  return {
    success: true,
    message: "Sesi Danus (0 transaksi) berhasil dibatalkan (soft-cancel).",
  };
}

export async function emergencyUpdateDanusCutoffAction(
  sessionId: string,
  cutoffTime: string,
  reason: string
): Promise<ActionResult> {
  // Strictly INTI only
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = emergencyCutoffSchema.safeParse({ sessionId, cutoffTime, reason });
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data koreksi cutoff tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_update_danus_session_cutoff", {
    p_session_id: parsed.data.sessionId,
    p_new_cutoff_time: parsed.data.cutoffTime,
    p_reason: parsed.data.reason,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal memperbarui jam cutoff sesi." };
  }

  revalidatePath("/danus");
  return {
    success: true,
    message: `Koreksi darurat cutoff berhasil diubah ke ${parsed.data.cutoffTime} WIB (tercatat di audit log).`,
  };
}

// ============================================================================
// FASE 5B: PENGELOLAAN JADWAL, MENU, KUOTA & CLEAR PLOTTING SEMESTER
// ============================================================================

export async function toggleDanusPlottingOpenAction(isOpen: boolean): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DANUS"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "danus_plotting_open")
    .maybeSingle();

  const nextValue = isOpen ? "true" : "false";
  const { error } = await supabase.from("app_settings").upsert(
    {
      key: "danus_plotting_open",
      value: nextValue,
      description: "Status buka/tutup halaman publik plotting jadwal Danus (/danus/plotting)",
      updated_at: new Date().toISOString(),
      updated_by: auth.session.id,
    },
    { onConflict: "key" }
  );

  if (error) {
    return { success: false, error: `Gagal mengubah status plotting: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "TOGGLE_DANUS_PLOTTING_OPEN",
    tableName: "app_settings",
    recordId: null,
    oldData: { danus_plotting_open: existing?.value ?? null },
    newData: { danus_plotting_open: nextValue },
    reason: isOpen
      ? "Membuka halaman publik plotting jadwal Danus (/danus/plotting)"
      : "Menutup / mengunci halaman publik plotting jadwal Danus (/danus/plotting)",
  });

  revalidateTag(CACHE_TAGS.SETTINGS, { expire: 0 });
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");

  return {
    success: true,
    message: isOpen
      ? "Halaman publik /danus/plotting kini DIBUKA untuk pemilihan jadwal."
      : "Halaman publik /danus/plotting kini DITUTUP / TERKUNCI.",
  };
}

export async function saveDanusMenusAction(formData: FormData): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DANUS"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const nowIso = new Date().toISOString();
  const rows: Array<{
    day_of_week: DanusDay;
    menu_name: string;
    notes: string | null;
    updated_at: string;
  }> = [];

  for (const day of DANUS_DAYS) {
    const menuName = String(formData.get(`menu_name_${day}`) ?? "").trim();
    const notes = String(formData.get(`menu_notes_${day}`) ?? "").trim() || null;
    if (menuName.length < 2) {
      return {
        success: false,
        error: `Nama menu hari ${DANUS_DAY_LABELS[day]} wajib diisi minimal 2 karakter.`,
      };
    }
    rows.push({
      day_of_week: day,
      menu_name: menuName,
      notes,
      updated_at: nowIso,
    });
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("danus_day_menus")
    .upsert(rows, { onConflict: "day_of_week" });

  if (error) {
    return { success: false, error: `Gagal menyimpan menu harian: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "UPDATE_DANUS_DAY_MENUS",
    tableName: "danus_day_menus",
    recordId: null,
    oldData: null,
    newData: Object.fromEntries(rows.map((r) => [r.day_of_week, r.menu_name])),
    reason: "Pembaruan menu makanan rencana harian Danus (Senin–Jumat)",
  });

  revalidateTag(CACHE_TAGS.DANUS_MENUS, { expire: 0 });
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");

  return {
    success: true,
    message: "Menu makanan harian (Senin–Jumat) berhasil diperbarui.",
  };
}

export async function saveDanusQuotasAction(formData: FormData): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DANUS"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const rows: Array<{ division_id: string; day_of_week: DanusDay; quota: number }> = [];
  const uuidCheck = z.string().uuid();

  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("quota_")) continue;
    const rest = key.slice("quota_".length);
    const lastUnderscore = rest.lastIndexOf("_");
    if (lastUnderscore === -1) continue;

    const divisionId = rest.slice(0, lastUnderscore);
    const day = rest.slice(lastUnderscore + 1) as DanusDay;

    if (!uuidCheck.safeParse(divisionId).success) continue;
    if (!DANUS_DAYS.includes(day)) continue;

    const rawNum = String(value ?? "").trim();
    if (!/^\d+$/.test(rawNum)) {
      return { success: false, error: "Angka kuota harus berupa bilangan bulat >= 0." };
    }
    const quota = Number(rawNum);
    if (!Number.isSafeInteger(quota) || quota < 0 || quota > 500) {
      return { success: false, error: "Angka kuota di luar rentang valid (0–500)." };
    }

    rows.push({ division_id: divisionId, day_of_week: day, quota });
  }

  if (rows.length === 0) {
    return { success: false, error: "Tidak ada data kuota yang dikirim." };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("danus_day_quotas")
    .upsert(rows, { onConflict: "division_id,day_of_week" });

  if (error) {
    return { success: false, error: `Gagal menyimpan kuota divisi: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "UPDATE_DANUS_DAY_QUOTAS",
    tableName: "danus_day_quotas",
    recordId: null,
    oldData: null,
    newData: { updated_cells: rows.length },
    reason: `Pembaruan matriks kuota jadwal Danus (${rows.length} sel divisi × hari)`,
  });

  revalidateTag(CACHE_TAGS.DANUS_QUOTAS, { expire: 0 });
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");

  return {
    success: true,
    message: "Matriks kuota per divisi berhasil diperbarui.",
  };
}

export async function updateMemberDanusDayAction(
  memberId: string,
  danusDay: DanusDay | null
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DANUS"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!z.string().uuid().safeParse(memberId).success) {
    return { success: false, error: "ID anggota tidak valid." };
  }

  if (danusDay !== null && !DANUS_DAYS.includes(danusDay)) {
    return { success: false, error: "Hari Danus tidak valid." };
  }

  const supabase = getSupabaseAdmin();
  const { data: existing, error: fetchErr } = await supabase
    .from("members")
    .select("id, full_name, status, danus_day")
    .eq("id", memberId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { success: false, error: "Anggota tidak ditemukan." };
  }

  if (existing.status !== "ACTIVE") {
    return { success: false, error: "Anggota berstatus EXITED tidak dapat dijadwalkan Danus." };
  }

  const { error: updateErr } = await supabase
    .from("members")
    .update({ danus_day: danusDay })
    .eq("id", memberId);

  if (updateErr) {
    return { success: false, error: `Gagal memperbarui jadwal anggota: ${updateErr.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "MANUAL_UPDATE_MEMBER_DANUS_DAY",
    tableName: "members",
    recordId: memberId,
    oldData: { full_name: existing.full_name, danus_day: existing.danus_day },
    newData: { full_name: existing.full_name, danus_day: danusDay },
    reason: danusDay
      ? `Edit manual jadwal Danus ${existing.full_name} ke hari ${DANUS_DAY_LABELS[danusDay]}`
      : `Pengosongan jadwal Danus ${existing.full_name}`,
  });

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");

  return {
    success: true,
    message: danusDay
      ? `Jadwal ${existing.full_name} diperbarui ke hari ${DANUS_DAY_LABELS[danusDay]}.`
      : `Jadwal ${existing.full_name} dikosongkan (Belum Pilih).`,
  };
}

export async function clearDanusPlottingAction(
  confirmationPhrase: string
): Promise<ActionResult> {
  // Strictly INTI & DANUS only
  const auth = await requireActionAuth(["INTI", "DANUS"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const trimmedPhrase = confirmationPhrase.trim();
  if (trimmedPhrase !== "HAPUS" && trimmedPhrase !== "CLEAR JADWAL") {
    return {
      success: false,
      error: 'Ketik kata konfirmasi "HAPUS" secara persis untuk melanjutkan.',
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_clear_danus_plotting", {
    p_confirmation_phrase: "CLEAR JADWAL",
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal mereset plottingan jadwal Danus." };
  }

  const result = data as { affected_members_count?: number } | null;

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");

  return {
    success: true,
    message: `Reset plottingan semester selesai. ${
      result?.affected_members_count ?? 0
    } anggota kini berstatus Belum Pilih (tercatat di audit log).`,
  };
}
