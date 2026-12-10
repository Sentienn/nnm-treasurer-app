"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { formatRupiah } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const recordPaymentSchema = z.object({
  memberId: z.string().uuid("Anggota wajib dipilih."),
  feeType: z.enum(["KAS_PLENO", "KAS_DIVISI", "SERAGAM", "FINE", "EXIT_SETTLEMENT"]),
  periodMonth: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? Number(v) : null)),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal pembayaran harus berupa bilangan bulat Rupiah.")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal pembayaran harus lebih dari Rp 0."),
  paymentMethod: z.enum(["CASH", "TRANSFER"]),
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
  fineId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

const voidPaymentSchema = z.object({
  paymentId: z.string().uuid("ID pembayaran tidak valid."),
  voidReason: z
    .string()
    .trim()
    .min(3, "Alasan void wajib diisi minimal 3 karakter.")
    .max(250, "Alasan void maksimal 250 karakter."),
});

export async function recordMemberPaymentAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const isHistorical = formData.get("isHistorical") === "on" || formData.get("isHistorical") === "true";
  const rawHistoricalStatus = String(formData.get("historicalStatus") ?? "").trim();

  const parsed = recordPaymentSchema.safeParse({
    memberId: formData.get("memberId"),
    feeType: formData.get("feeType"),
    periodMonth: formData.get("periodMonth") ?? undefined,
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
    fineId: formData.get("fineId") ?? undefined,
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

  if (
    (parsed.data.feeType === "KAS_PLENO" || parsed.data.feeType === "KAS_DIVISI") &&
    (!parsed.data.periodMonth || !Number.isSafeInteger(parsed.data.periodMonth))
  ) {
    return {
      success: false,
      error: "Bulan periode wajib dipilih untuk Kas Pleno dan Kas Divisi.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_member_payment", {
    p_member_id: parsed.data.memberId,
    p_fee_type: parsed.data.feeType,
    p_period_month:
      parsed.data.feeType === "KAS_PLENO" || parsed.data.feeType === "KAS_DIVISI"
        ? parsed.data.periodMonth
        : null,
    p_amount: parsed.data.amount,
    p_payment_method: parsed.data.paymentMethod,
    p_cash_account_id: parsed.data.cashAccountId,
    p_is_historical: parsed.data.isHistorical,
    p_historical_status: parsed.data.historicalStatus ?? null,
    p_fine_id: parsed.data.fineId,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal mencatat pembayaran anggota." };
  }

  const result = data as { status?: string; new_account_balance?: number | null } | null;

  revalidatePath("/cash");
  revalidatePath("/settlements");
  revalidatePath("/members");
  revalidatePath("/");

  const balanceNote =
    result?.new_account_balance !== null && result?.new_account_balance !== undefined
      ? ` (saldo akun kini: ${formatRupiah(result.new_account_balance)})`
      : " (data historis, saldo kas tidak diubah)";

  return {
    success: true,
    message: `Pembayaran ${parsed.data.feeType} sebesar ${formatRupiah(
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
  revalidatePath("/");

  return {
    success: true,
    message: "Pembayaran berhasil di-VOID dan saldo kas/tagihan telah dikoreksi secara atomik.",
  };
}
