"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { formatRupiah } from "@/lib/format";
import {
  deleteReceiptFile,
  getSignedReceiptUrl,
  uploadReceiptFile,
} from "@/lib/storage";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const MAX_CASH_PROOF_BYTES = 200 * 1024; // 200 KB hard limit

const recordMultiPeriodSchema = z.object({
  memberId: z.string().uuid("Anggota wajib dipilih."),
  feeType: z.enum(["KAS_PLENO", "KAS_DIVISI"]),
  periodMonths: z
    .array(
      z
        .string()
        .trim()
        .regex(/^\d+$/, "Bulan periode tidak valid.")
        .transform((v) => Number(v))
        .refine((n) => Number.isInteger(n) && n >= 1 && n <= 24, "Bulan periode di luar rentang.")
    )
    .min(1, "Pilih minimal 1 periode yang belum lunas (UNPAID)."),
  paymentMethod: z.enum(["CASH", "TRANSFER", "QRIS"]),
  cashAccountId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  isHistorical: z.boolean(),
  historicalStatus: z
    .enum(["VERIFIED_INTI", "COLLECTED_DIVISI"])
    .optional()
    .nullable(),
});

// Single-item payment on /cash is restricted strictly to SERAGAM (FINE & EXIT_SETTLEMENT moved to /fines)
const recordSeragamSchema = z.object({
  memberId: z.string().uuid("Anggota wajib dipilih."),
  feeType: z.literal("SERAGAM"),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal pembayaran harus berupa bilangan bulat Rupiah.")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal pembayaran harus lebih dari Rp 0."),
  paymentMethod: z.enum(["CASH", "TRANSFER", "QRIS"]),
  cashAccountId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  isHistorical: z.boolean(),
  historicalStatus: z
    .enum(["VERIFIED_INTI", "COLLECTED_DIVISI"])
    .optional()
    .nullable(),
});

const voidPaymentSchema = z.object({
  paymentId: z.string().uuid("ID pembayaran tidak valid."),
  voidReason: z
    .string()
    .trim()
    .min(3, "Alasan void wajib diisi minimal 3 karakter.")
    .max(250, "Alasan void maksimal 250 karakter."),
});

export async function recordMultiPeriodPaymentAction(
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const isHistorical =
    formData.get("isHistorical") === "on" || formData.get("isHistorical") === "true";
  const rawHistoricalStatus = String(formData.get("historicalStatus") ?? "").trim();
  const rawPeriods = formData
    .getAll("periodMonths")
    .map((v) => String(v).trim())
    .filter(Boolean);

  const parsed = recordMultiPeriodSchema.safeParse({
    memberId: formData.get("memberId"),
    feeType: formData.get("feeType"),
    periodMonths: rawPeriods,
    paymentMethod: formData.get("paymentMethod"),
    cashAccountId: formData.get("cashAccountId") ?? undefined,
    isHistorical,
    historicalStatus: isHistorical
      ? ((rawHistoricalStatus ||
          (auth.session.role === "INTI" ? "VERIFIED_INTI" : "COLLECTED_DIVISI")) as
          | "VERIFIED_INTI"
          | "COLLECTED_DIVISI")
      : null,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input pembayaran kas multi-periode tidak valid.",
    };
  }

  if (!parsed.data.isHistorical && !parsed.data.cashAccountId) {
    return {
      success: false,
      error: "Akun kas tujuan wajib dipilih untuk pembayaran non-historis.",
    };
  }

  const proofEntry = formData.get("proofFile");
  const proofFile =
    proofEntry instanceof File && proofEntry.size > 0 ? proofEntry : null;

  if (
    !parsed.data.isHistorical &&
    parsed.data.paymentMethod !== "CASH" &&
    !proofFile
  ) {
    return {
      success: false,
      error:
        "Unggah 1 foto bukti transfer/QRIS terkompresi (< 200 KB) untuk pembayaran non-tunai.",
    };
  }

  let uploadedPath: string | null = null;
  if (proofFile) {
    if (proofFile.size > MAX_CASH_PROOF_BYTES) {
      return {
        success: false,
        error: `Ukuran file bukti melebihi 200 KB (${Math.ceil(proofFile.size / 1024)} KB). Kompres gambar terlebih dahulu.`,
      };
    }
    try {
      const uploaded = await uploadReceiptFile(proofFile, "cash-payments");
      uploadedPath = uploaded.path;
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengunggah foto bukti transfer.",
      };
    }
  }

  const uniquePeriods = Array.from(new Set(parsed.data.periodMonths)).sort((a, b) => a - b);

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_multi_period_payment", {
    p_member_id: parsed.data.memberId,
    p_fee_type: parsed.data.feeType,
    p_period_months: uniquePeriods,
    p_payment_method: parsed.data.paymentMethod,
    p_cash_account_id: parsed.data.cashAccountId,
    p_proof_image_path: uploadedPath,
    p_is_historical: parsed.data.isHistorical,
    p_historical_status: parsed.data.historicalStatus ?? null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    if (uploadedPath) {
      await deleteReceiptFile(uploadedPath);
    }
    return {
      success: false,
      error: error.message || "Gagal mencatat pembayaran kas multi-periode.",
    };
  }

  const result = data as {
    period_count?: number;
    total_amount?: number;
    status?: string;
    new_account_balance?: number | null;
  } | null;

  revalidatePath("/cash");
  revalidatePath("/settlements");
  revalidatePath("/members");
  revalidatePath("/reports");
  revalidatePath("/");

  const balanceNote =
    result?.new_account_balance !== null && result?.new_account_balance !== undefined
      ? ` (saldo akun kini: ${formatRupiah(result.new_account_balance)})`
      : " (data historis, saldo kas tidak diubah)";

  return {
    success: true,
    message: `Pembayaran ${parsed.data.feeType} untuk ${
      result?.period_count ?? uniquePeriods.length
    } periode (Bln ${uniquePeriods.join(", ")}) sebesar ${formatRupiah(
      result?.total_amount ?? 0
    )} berhasil dicatat sebagai ${uniquePeriods.length} baris (${result?.status ?? "-"})${balanceNote}.`,
  };
}

export async function recordMemberPaymentAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const rawFeeType = String(formData.get("feeType") ?? "").trim();
  if (rawFeeType === "FINE" || rawFeeType === "EXIT_SETTLEMENT") {
    return {
      success: false,
      error:
        "Pelunasan denda & Exit Settlement dipusatkan di halaman /fines dan tidak diizinkan melalui /cash.",
    };
  }
  if (rawFeeType === "KAS_PLENO" || rawFeeType === "KAS_DIVISI") {
    return {
      success: false,
      error:
        "Pembayaran Kas Pleno & Kas Divisi wajib menggunakan pelunasan multi-periode penuh tanpa cicilan parsial.",
    };
  }

  const isHistorical =
    formData.get("isHistorical") === "on" || formData.get("isHistorical") === "true";
  const rawHistoricalStatus = String(formData.get("historicalStatus") ?? "").trim();

  const parsed = recordSeragamSchema.safeParse({
    memberId: formData.get("memberId"),
    feeType: rawFeeType,
    amount: formData.get("amount"),
    paymentMethod: formData.get("paymentMethod"),
    cashAccountId: formData.get("cashAccountId") ?? undefined,
    isHistorical,
    historicalStatus: isHistorical
      ? ((rawHistoricalStatus ||
          (auth.session.role === "INTI" ? "VERIFIED_INTI" : "COLLECTED_DIVISI")) as
          | "VERIFIED_INTI"
          | "COLLECTED_DIVISI")
      : null,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input pembayaran tidak valid.",
    };
  }

  if (!parsed.data.isHistorical && !parsed.data.cashAccountId) {
    return {
      success: false,
      error: "Akun kas tujuan wajib dipilih untuk pembayaran non-historis.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_member_payment", {
    p_member_id: parsed.data.memberId,
    p_fee_type: "SERAGAM",
    p_period_month: null,
    p_amount: parsed.data.amount,
    p_payment_method: parsed.data.paymentMethod,
    p_cash_account_id: parsed.data.cashAccountId,
    p_is_historical: parsed.data.isHistorical,
    p_historical_status: parsed.data.historicalStatus ?? null,
    p_fine_id: null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal mencatat pembayaran seragam." };
  }

  const result = data as { status?: string; new_account_balance?: number | null } | null;

  revalidatePath("/cash");
  revalidatePath("/settlements");
  revalidatePath("/members");
  revalidatePath("/reports");
  revalidatePath("/");

  const balanceNote =
    result?.new_account_balance !== null && result?.new_account_balance !== undefined
      ? ` (saldo akun kini: ${formatRupiah(result.new_account_balance)})`
      : " (data historis, saldo kas tidak diubah)";

  return {
    success: true,
    message: `Pembayaran SERAGAM sebesar ${formatRupiah(
      parsed.data.amount
    )} berhasil dicatat dengan status ${result?.status ?? "-"}${balanceNote}.`,
  };
}

export async function voidMemberPaymentAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = voidPaymentSchema.safeParse({
    paymentId: formData.get("paymentId"),
    voidReason: formData.get("voidReason"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input void pembayaran tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_void_member_payment", {
    p_payment_id: parsed.data.paymentId,
    p_void_reason: parsed.data.voidReason,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal melakukan void pembayaran." };
  }

  revalidatePath("/cash");
  revalidatePath("/settlements");
  revalidatePath("/members");
  revalidatePath("/reports");
  revalidatePath("/");

  return {
    success: true,
    message: "Pembayaran berhasil di-VOID dan saldo kas/tagihan telah dikoreksi secara atomik.",
  };
}

export async function getMemberPaymentReceiptUrlAction(
  paymentId: string
): Promise<ActionResult<{ signedUrl: string }>> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { data: payment, error } = await supabase
    .from("member_payments")
    .select("id, proof_image_path, member:members(division_id)")
    .eq("id", paymentId)
    .maybeSingle();

  if (error || !payment) {
    return { success: false, error: "Data pembayaran tidak ditemukan." };
  }

  const memberObj = Array.isArray(payment.member)
    ? payment.member[0] ?? null
    : payment.member ?? null;

  if (auth.session.role === "DIVISI" && memberObj?.division_id !== auth.session.divisionId) {
    return { success: false, error: "Anda tidak memiliki izin melihat bukti divisi lain." };
  }

  if (!payment.proof_image_path) {
    return { success: false, error: "Pembayaran ini tidak memiliki foto bukti transfer." };
  }

  try {
    const signedUrl = await getSignedReceiptUrl(payment.proof_image_path, 600);
    return { success: true, data: { signedUrl } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal membuat Signed URL bukti transfer.",
    };
  }
}
