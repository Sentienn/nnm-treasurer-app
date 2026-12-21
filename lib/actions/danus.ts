"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { CACHE_TAGS } from "@/lib/reference-cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { formatRupiah } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  DANUS_DAYS,
  DANUS_DAY_LABELS,
  normalizeDanusMenuNote,
} from "@/lib/danus-constants";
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
  productName: z.string().trim().max(120).optional(),
  productQty: nonNegIntField("Jumlah produk"),
  productUnitCost: nonNegIntField("Harga satuan produk"),
  packagingName: z.string().trim().max(80).optional(),
  packagingQty: nonNegIntField("Jumlah packaging"),
  packagingUnitCost: nonNegIntField("Harga satuan packaging"),
  capitalPaymentScheme: z.enum(["BAYAR_LANGSUNG", "TALANGAN_AKHIR"]).default("TALANGAN_AKHIR"),
  receiptUrl: z.string().trim().max(500).optional(),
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

  const rawProdQty = String(formData.get("productQty") ?? "0").trim() || "0";
  const rawProdUnitCost = String(formData.get("productUnitCost") ?? "0").trim() || "0";
  const rawPackQty = String(formData.get("packagingQty") ?? "0").trim() || "0";
  const rawPackUnitCost = String(formData.get("packagingUnitCost") ?? "0").trim() || "0";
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
    productName: String(formData.get("productName") ?? "").trim() || undefined,
    productQty: rawProdQty,
    productUnitCost: rawProdUnitCost,
    packagingName: String(formData.get("packagingName") ?? "Box").trim() || "Box",
    packagingQty: rawPackQty,
    packagingUnitCost: rawPackUnitCost,
    capitalPaymentScheme:
      formData.get("capitalPaymentScheme") === "BAYAR_LANGSUNG"
        ? "BAYAR_LANGSUNG"
        : "TALANGAN_AKHIR",
    receiptUrl: String(formData.get("receiptUrl") ?? "").trim() || undefined,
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

  const effectiveOwnerName =
    parsed.data.capitalSource === "PERSONAL_ADVANCE"
      ? parsed.data.capitalOwnerName && parsed.data.capitalOwnerName.length >= 2
        ? parsed.data.capitalOwnerName
        : "Tim Danus"
      : null;

  const computedProdSubtotal = parsed.data.productQty * parsed.data.productUnitCost;
  const computedPackSubtotal = parsed.data.packagingQty * parsed.data.packagingUnitCost;
  const finalProductCapital =
    computedProdSubtotal > 0 ? computedProdSubtotal : parsed.data.productCapitalAmount;
  const finalPackagingCapital =
    computedPackSubtotal > 0 ? computedPackSubtotal : parsed.data.packagingCapitalAmount;
  const breakdownTotal = finalProductCapital + finalPackagingCapital;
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
    p_product_capital_amount: finalProductCapital,
    p_packaging_capital_amount: finalPackagingCapital,
    p_capital_owner_name: effectiveOwnerName,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal membuka sesi Danus baru." };
  }

  const result = data as { session_id?: string; participant_count?: number } | null;

  // Simpan snapshot rincian produk/packaging, skema pembayaran modal & link nota ke record sesi
  if (result?.session_id) {
    await supabase
      .from("danus_sessions")
      .update({
        product_name: parsed.data.productName ?? null,
        product_qty: parsed.data.productQty,
        product_unit_cost: parsed.data.productUnitCost,
        packaging_name: parsed.data.packagingName ?? "Box",
        packaging_qty: parsed.data.packagingQty,
        packaging_unit_cost: parsed.data.packagingUnitCost,
        capital_payment_scheme: parsed.data.capitalPaymentScheme,
        capital_settled_at:
          parsed.data.capitalPaymentScheme === "BAYAR_LANGSUNG"
            ? new Date().toISOString()
            : null,
        receipt_url: parsed.data.receiptUrl ?? null,
      })
      .eq("id", result.session_id);
  }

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
    product_default_qty: number;
    product_unit_cost: number;
    packaging_name: string;
    packaging_default_qty: number;
    packaging_unit_cost: number;
    updated_at: string;
  }> = [];

  const parseNonNeg = (raw: FormDataEntryValue | null, fallback = 0): number => {
    const n = Number(String(raw ?? "").trim());
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
  };

  const supabase = getSupabaseAdmin();
  const { data: existingMenus } = await supabase
    .from("danus_day_menus")
    .select(
      "day_of_week, product_default_qty, product_unit_cost, packaging_name, packaging_default_qty, packaging_unit_cost"
    );

  const existingByDay = new Map(
    (existingMenus ?? []).map((row) => [row.day_of_week as DanusDay, row])
  );

  for (const day of DANUS_DAYS) {
    const menuName = String(formData.get(`menu_name_${day}`) ?? "").trim();
    const notes = normalizeDanusMenuNote(String(formData.get(`menu_notes_${day}`) ?? "")) || null;
    if (menuName.length < 2) {
      return {
        success: false,
        error: `Nama menu hari ${DANUS_DAY_LABELS[day]} wajib diisi minimal 2 karakter.`,
      };
    }

    const existing = existingByDay.get(day);
    const hasModalFields =
      formData.has(`product_qty_${day}`) ||
      formData.has(`product_cost_${day}`) ||
      formData.has(`packaging_qty_${day}`) ||
      formData.has(`packaging_cost_${day}`);

    const productDefaultQty = hasModalFields
      ? parseNonNeg(formData.get(`product_qty_${day}`), 0)
      : Number(existing?.product_default_qty ?? 0);
    const productUnitCost = hasModalFields
      ? parseNonNeg(formData.get(`product_cost_${day}`), 0)
      : Number(existing?.product_unit_cost ?? 0);
    const packagingName = hasModalFields
      ? String(formData.get(`packaging_name_${day}`) ?? "Box").trim() || "Box"
      : (existing?.packaging_name ?? "").trim() || "Box";
    const packagingDefaultQty = hasModalFields
      ? parseNonNeg(formData.get(`packaging_qty_${day}`), 0)
      : Number(existing?.packaging_default_qty ?? 0);
    const packagingUnitCost = hasModalFields
      ? parseNonNeg(formData.get(`packaging_cost_${day}`), 0)
      : Number(existing?.packaging_unit_cost ?? 0);

    rows.push({
      day_of_week: day,
      menu_name: menuName,
      notes,
      product_default_qty: productDefaultQty,
      product_unit_cost: productUnitCost,
      packaging_name: packagingName,
      packaging_default_qty: packagingDefaultQty,
      packaging_unit_cost: packagingUnitCost,
      updated_at: nowIso,
    });
  }

  const { error } = await supabase
    .from("danus_day_menus")
    .upsert(rows, { onConflict: "day_of_week" });

  if (error) {
    return { success: false, error: `Gagal menyimpan modal & menu harian: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "UPDATE_DANUS_DAY_MENUS",
    tableName: "danus_day_menus",
    recordId: null,
    oldData: null,
    newData: Object.fromEntries(
      rows.map((r) => [
        r.day_of_week,
        {
          menu_name: r.menu_name,
          product: `${r.product_default_qty} x ${r.product_unit_cost}`,
          packaging: `${r.packaging_name} ${r.packaging_default_qty} x ${r.packaging_unit_cost}`,
        },
      ])
    ),
    reason: "Pembaruan master modal & menu harian Danus (Senin–Jumat)",
  });

  revalidateTag(CACHE_TAGS.DANUS_MENUS, { expire: 0 });
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");

  return {
    success: true,
    message: "Master Modal & Menu Harian (Senin–Jumat) berhasil diperbarui.",
  };
}

export async function settleDanusCapitalAction(
  sessionId: string,
  receiptUrl?: string
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!z.string().uuid().safeParse(sessionId).success) {
    return { success: false, error: "ID sesi Danus tidak valid." };
  }

  const supabase = getSupabaseAdmin();
  const { data: existing, error: fetchErr } = await supabase
    .from("danus_sessions")
    .select("id, title, capital_amount, capital_settled_at, receipt_url")
    .eq("id", sessionId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { success: false, error: "Sesi Danus tidak ditemukan." };
  }

  const nowIso = new Date().toISOString();
  const cleanUrl = receiptUrl?.trim() ? receiptUrl.trim() : existing.receipt_url ?? null;

  const { error } = await supabase
    .from("danus_sessions")
    .update({
      capital_settled_at: nowIso,
      receipt_url: cleanUrl,
    })
    .eq("id", sessionId);

  if (error) {
    return { success: false, error: `Gagal melunasi status modal: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "SETTLE_DANUS_CAPITAL",
    tableName: "danus_sessions",
    recordId: sessionId,
    oldData: { capital_settled_at: existing.capital_settled_at },
    newData: { capital_settled_at: nowIso, receipt_url: cleanUrl },
    reason: `Pelunasan modal talangan sesi "${existing.title}"`,
  });

  revalidatePath("/danus");
  return {
    success: true,
    message: `Modal sesi "${existing.title}" (${formatRupiah(Number(existing.capital_amount ?? 0))}) ditandai LUNAS.`,
  };
}

export async function updateDanusSessionReceiptAction(
  sessionId: string,
  receiptUrl: string
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!z.string().uuid().safeParse(sessionId).success) {
    return { success: false, error: "ID sesi Danus tidak valid." };
  }

  const cleanUrl = receiptUrl.trim() || null;
  if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
    return {
      success: false,
      error: "Link nota/bukti harus diawali dengan http:// atau https://.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("danus_sessions")
    .update({ receipt_url: cleanUrl })
    .eq("id", sessionId);

  if (error) {
    return { success: false, error: `Gagal menyimpan link nota/bukti: ${error.message}` };
  }

  revalidatePath("/danus");
  return {
    success: true,
    message: cleanUrl
      ? "Link nota/bukti sesi Danus berhasil disimpan."
      : "Link nota/bukti sesi Danus dikosongkan.",
  };
}

export async function saveDanusQuotasAction(formData: FormData): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DANUS"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const upsertRows: Array<{ key: string; value: string; description: string }> = [];
  const auditSummary: Record<string, number> = {};

  for (const day of DANUS_DAYS) {
    const rawNum = String(formData.get(`daily_quota_${day}`) ?? "").trim();
    if (!/^\d+$/.test(rawNum)) {
      return {
        success: false,
        error: `Kuota hari ${DANUS_DAY_LABELS[day]} harus berupa bilangan bulat >= 0.`,
      };
    }
    const quota = Number(rawNum);
    if (!Number.isSafeInteger(quota) || quota < 0 || quota > 5000) {
      return {
        success: false,
        error: `Kuota hari ${DANUS_DAY_LABELS[day]} di luar rentang valid (0–5000).`,
      };
    }

    upsertRows.push({
      key: `danus_daily_quota_${day}`,
      value: String(quota),
      description: `Kuota total harian Danus hari ${DANUS_DAY_LABELS[day]} (lintas divisi)`,
    });
    auditSummary[day] = quota;
  }

  const supabase = getSupabaseAdmin();
  const { data: assignedMembers, error: assignedErr } = await supabase
    .from("members")
    .select("danus_day")
    .eq("status", "ACTIVE")
    .not("danus_day", "is", null);

  if (assignedErr) {
    return {
      success: false,
      error: `Gagal memvalidasi jumlah anggota terdaftar: ${assignedErr.message}`,
    };
  }

  const assignedCountByDay = new Map<DanusDay, number>();
  for (const row of assignedMembers ?? []) {
    const d = row.danus_day as DanusDay | null;
    if (d && DANUS_DAYS.includes(d)) {
      assignedCountByDay.set(d, (assignedCountByDay.get(d) ?? 0) + 1);
    }
  }

  for (const day of DANUS_DAYS) {
    const quota = auditSummary[day] ?? 0;
    const assignedCount = assignedCountByDay.get(day) ?? 0;
    if (quota < assignedCount) {
      return {
        success: false,
        error: `Kuota hari ${DANUS_DAY_LABELS[day]} (${quota}) tidak boleh lebih kecil dari jumlah anggota yang sudah terdaftar (${assignedCount} orang).`,
      };
    }
  }

  const { error } = await supabase
    .from("app_settings")
    .upsert(upsertRows, { onConflict: "key" });

  if (error) {
    return { success: false, error: `Gagal menyimpan kuota harian: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "UPDATE_DANUS_DAILY_QUOTAS",
    tableName: "app_settings",
    recordId: null,
    oldData: null,
    newData: auditSummary,
    reason: "Pembaruan kuota total harian Danus (Senin–Jumat)",
  });

  revalidateTag(CACHE_TAGS.DANUS_QUOTAS, { expire: 0 });
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");

  return {
    success: true,
    message: "Kuota total harian Danus (Senin–Jumat) berhasil diperbarui.",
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
