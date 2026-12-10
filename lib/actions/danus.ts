"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { formatRupiah } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult, DanusPickupStatus } from "@/lib/types";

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
  unitPrice: z
    .string()
    .trim()
    .regex(/^\d+$/, "Harga paket harus bilangan bulat Rupiah (>= 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 0, "Harga paket tidak valid."),
  lateFineAmount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal denda telat harus bilangan bulat Rupiah (>= 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 0, "Nominal denda telat tidak valid."),
  capitalSource: z.enum(["INTI_CASH", "PERSONAL_ADVANCE"]),
  capitalAccountId: z.string().trim().optional(),
  capitalAmount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal modal harus bilangan bulat Rupiah (>= 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 0, "Nominal modal tidak valid."),
  capitalOwnerName: z.string().trim().max(100, "Nama pemilik modal maksimal 100 karakter.").optional(),
  memberIds: z
    .array(z.string().uuid("ID anggota tidak valid."))
    .min(1, "Pilih minimal 1 anggota aktif sebagai peserta sesi Danus."),
});

const closeDanusSessionSchema = z.object({
  sessionId: z.string().uuid("ID sesi Danus tidak valid."),
  danusAccountId: z.string().trim().optional(),
});

export async function createDanusSessionAction(
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const rawMemberIds = formData
    .getAll("memberIds")
    .map((v) => String(v).trim())
    .filter(Boolean);

  const parsed = createDanusSessionSchema.safeParse({
    title: formData.get("title"),
    sessionDate: formData.get("sessionDate"),
    unitPrice: String(formData.get("unitPrice") ?? "0").trim() || "0",
    lateFineAmount: String(formData.get("lateFineAmount") ?? "0").trim() || "0",
    capitalSource: formData.get("capitalSource"),
    capitalAccountId: String(formData.get("capitalAccountId") ?? "").trim() || undefined,
    capitalAmount: String(formData.get("capitalAmount") ?? "0").trim() || "0",
    capitalOwnerName: String(formData.get("capitalOwnerName") ?? "").trim() || undefined,
    memberIds: rawMemberIds,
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

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_create_danus_session", {
    p_title: parsed.data.title,
    p_session_date: parsed.data.sessionDate,
    p_unit_price: parsed.data.unitPrice,
    p_late_fine_amount: parsed.data.lateFineAmount,
    p_capital_source: parsed.data.capitalSource,
    p_capital_account_id:
      parsed.data.capitalSource === "INTI_CASH" ? parsed.data.capitalAccountId : null,
    p_capital_amount: parsed.data.capitalAmount,
    p_capital_owner_name:
      parsed.data.capitalSource === "PERSONAL_ADVANCE" ? parsed.data.capitalOwnerName : null,
    p_member_ids: parsed.data.memberIds,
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
    message: `Sesi Danus "${parsed.data.title}" dibuka dengan ${
      result?.participant_count ?? parsed.data.memberIds.length
    } peserta aktif.`,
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
  danusAccountId: string
): Promise<ActionResult> {
  const auth = await requireActionAuth(["DANUS", "INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!danusAccountId) {
    return { success: false, error: "Pilih akun tujuan DANUS_WALLET terlebih dahulu." };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_danus_participant", {
    p_participant_id: participantId,
    p_pickup_status: null,
    p_record_payment: true,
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

  const lateInfo =
    result?.payment_status === "PAID_LATE" && result?.generated_fine_id
      ? " (Lewat cutoff WIB — denda telat otomatis dibuat)."
      : " (Tepat waktu).";

  return {
    success: true,
    message: `Pembayaran Danus ${formatRupiah(result?.amount_paid ?? 0)} tercatat${lateInfo}`,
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
