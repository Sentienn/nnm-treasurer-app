"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { formatRupiah } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const createManualFineSchema = z.object({
  memberId: z.string().uuid("Anggota wajib dipilih."),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal denda harus bilangan bulat Rupiah (> 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal denda harus lebih dari Rp 0."),
  notes: z
    .string()
    .trim()
    .min(3, "Keterangan denda wajib diisi minimal 3 karakter.")
    .max(250, "Keterangan denda maksimal 250 karakter."),
});

const adjustOrWriteoffSchema = z.object({
  fineId: z.string().uuid("ID tagihan denda tidak valid."),
  action: z.enum(["ADJUST", "WRITTEN_OFF"]),
  adjustedAmount: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? Number(v) : null)),
  notes: z
    .string()
    .trim()
    .min(3, "Alasan penyesuaian/penghapusan wajib diisi minimal 3 karakter.")
    .max(250, "Alasan maksimal 250 karakter."),
});

const payFineSchema = z.object({
  fineId: z.string().uuid("ID tagihan denda tidak valid."),
  memberId: z.string().uuid("ID anggota tidak valid."),
  fineType: z.enum(["DANUS_LATE", "DANUS_DEBT", "MANUAL_FINE", "EXIT_SETTLEMENT"]),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal pelunasan harus bilangan bulat Rupiah (> 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal pelunasan harus lebih dari Rp 0."),
  paymentMethod: z.enum(["CASH", "QRIS"]),
  cashAccountId: z.string().uuid("Akun dompet tujuan wajib dipilih."),
});

export async function createManualFineAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  // Strictly INTI only per AGENTS.md
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = createManualFineSchema.safeParse({
    memberId: formData.get("memberId"),
    amount: formData.get("amount"),
    notes: formData.get("notes"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data denda manual tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_create_manual_fine", {
    p_member_id: parsed.data.memberId,
    p_amount: parsed.data.amount,
    p_notes: parsed.data.notes,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal membuat denda manual." };
  }

  revalidatePath("/fines");
  return {
    success: true,
    message: `Denda manual sebesar ${formatRupiah(parsed.data.amount)} berhasil dibuat.`,
  };
}

export async function adjustOrWriteoffFineAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = adjustOrWriteoffSchema.safeParse({
    fineId: formData.get("fineId"),
    action: formData.get("action"),
    adjustedAmount: String(formData.get("adjustedAmount") ?? ""),
    notes: formData.get("notes"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data penyesuaian denda tidak valid.",
    };
  }

  if (
    parsed.data.action === "ADJUST" &&
    (parsed.data.adjustedAmount === null ||
      !Number.isSafeInteger(parsed.data.adjustedAmount) ||
      parsed.data.adjustedAmount < 0)
  ) {
    return {
      success: false,
      error: "Nominal penyesuaian harus berupa bilangan bulat Rupiah (>= 0).",
    };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_adjust_or_writeoff_fine", {
    p_fine_id: parsed.data.fineId,
    p_action: parsed.data.action,
    p_adjusted_amount:
      parsed.data.action === "ADJUST" ? parsed.data.adjustedAmount : null,
    p_notes: parsed.data.notes,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal memperbarui denda/piutang." };
  }

  revalidatePath("/fines");
  revalidatePath("/members");
  return {
    success: true,
    message:
      parsed.data.action === "WRITTEN_OFF"
        ? "Tagihan denda/piutang berhasil dihapus buku (WRITTEN_OFF)."
        : `Nominal tagihan disesuaikan menjadi ${formatRupiah(parsed.data.adjustedAmount ?? 0)}.`,
  };
}

export async function payFineAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  // Reuse rpc_record_member_payment (INTI & DIVISI active only)
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = payFineSchema.safeParse({
    fineId: formData.get("fineId"),
    memberId: formData.get("memberId"),
    fineType: formData.get("fineType"),
    amount: formData.get("amount"),
    paymentMethod: formData.get("paymentMethod"),
    cashAccountId: formData.get("cashAccountId"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data pelunasan denda tidak valid.",
    };
  }

  const feeType = parsed.data.fineType === "EXIT_SETTLEMENT" ? "EXIT_SETTLEMENT" : "FINE";

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_member_payment", {
    p_member_id: parsed.data.memberId,
    p_fee_type: feeType,
    p_period_month: null,
    p_amount: parsed.data.amount,
    p_payment_method: parsed.data.paymentMethod,
    p_cash_account_id: parsed.data.cashAccountId,
    p_is_historical: false,
    p_historical_status: null,
    p_fine_id: parsed.data.fineId,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal mencatat pelunasan denda." };
  }

  const result = data as { status?: string } | null;

  revalidatePath("/fines");
  revalidatePath("/cash");
  revalidatePath("/settlements");
  revalidatePath("/accounts");
  revalidatePath("/reports");
  revalidatePath("/");

  return {
    success: true,
    message: `Pelunasan sebesar ${formatRupiah(parsed.data.amount)} berhasil dicatat (${
      result?.status ?? "TERCATAT"
    }).`,
  };
}
