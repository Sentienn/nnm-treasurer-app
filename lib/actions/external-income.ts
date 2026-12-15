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

const MAX_EXTERNAL_RECEIPT_BYTES = 200 * 1024; // 200 KB hard limit per Fase 5A

const recordExternalIncomeSchema = z.object({
  sourceName: z
    .string()
    .trim()
    .min(2, "Sumber dana wajib diisi minimal 2 karakter.")
    .max(150, "Sumber dana maksimal 150 karakter."),
  category: z.enum(["CAMPUS_FUND", "SPONSOR", "DONATION", "OTHER"]),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal harus berupa bilangan bulat Rupiah (> 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal harus lebih dari Rp 0."),
  incomeDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal tidak valid (YYYY-MM-DD)."),
  notes: z
    .string()
    .trim()
    .min(3, "Catatan pemasukan wajib diisi minimal 3 karakter.")
    .max(500, "Catatan maksimal 500 karakter."),
  targetAccountId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

const approveExternalIncomeSchema = z.object({
  incomeId: z.string().uuid("ID pemasukan eksternal tidak valid."),
  targetAccountId: z.string().uuid("Akun dompet tujuan INTI wajib dipilih."),
});

const rejectExternalIncomeSchema = z.object({
  incomeId: z.string().uuid("ID pemasukan eksternal tidak valid."),
  rejectionReason: z
    .string()
    .trim()
    .min(3, "Alasan penolakan wajib diisi minimal 3 karakter.")
    .max(250, "Alasan penolakan maksimal 250 karakter."),
});

export async function recordExternalIncomeAction(
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = recordExternalIncomeSchema.safeParse({
    sourceName: formData.get("sourceName"),
    category: formData.get("category") ?? "OTHER",
    amount: formData.get("amount"),
    incomeDate: formData.get("incomeDate"),
    notes: formData.get("notes"),
    targetAccountId: formData.get("targetAccountId") ?? undefined,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data pemasukan eksternal tidak valid.",
    };
  }

  if (auth.session.role === "INTI" && !parsed.data.targetAccountId) {
    return {
      success: false,
      error: "Akun dompet tujuan wajib dipilih untuk pencatatan pemasukan eksternal INTI.",
    };
  }

  const receiptEntry = formData.get("receiptFile");
  const receiptFile =
    receiptEntry instanceof File && receiptEntry.size > 0 ? receiptEntry : null;

  if (!receiptFile) {
    return {
      success: false,
      error: "Bukti transaksi / nota (< 200 KB) wajib diunggah.",
    };
  }

  if (receiptFile.size > MAX_EXTERNAL_RECEIPT_BYTES) {
    return {
      success: false,
      error: `Ukuran file bukti melebihi 200 KB (${Math.ceil(receiptFile.size / 1024)} KB). Kompres gambar terlebih dahulu.`,
    };
  }

  let uploadedPath: string;
  try {
    const uploaded = await uploadReceiptFile(receiptFile, "external-incomes");
    uploadedPath = uploaded.path;
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal mengunggah bukti transaksi.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_external_income", {
    p_source_name: parsed.data.sourceName,
    p_category: parsed.data.category,
    p_amount: parsed.data.amount,
    p_income_date: parsed.data.incomeDate,
    p_notes: parsed.data.notes,
    p_receipt_image_path: uploadedPath,
    p_target_account_id: parsed.data.targetAccountId,
    p_actor_id: auth.session.id,
  });

  if (error) {
    await deleteReceiptFile(uploadedPath);
    return {
      success: false,
      error: error.message || "Gagal mencatat pemasukan eksternal.",
    };
  }

  const result = data as { status?: string; new_balance?: number | null } | null;

  revalidatePath("/external-income");
  revalidatePath("/settlements");
  revalidatePath("/accounts");
  revalidatePath("/reports");
  revalidatePath("/");

  if (result?.status === "APPROVED") {
    return {
      success: true,
      message: `Pemasukan eksternal "${parsed.data.sourceName}" sebesar ${formatRupiah(
        parsed.data.amount
      )} berhasil dicatat dan langsung menambah saldo dompet${
        result.new_balance !== null && result.new_balance !== undefined
          ? ` (saldo kini: ${formatRupiah(result.new_balance)})`
          : ""
      }.`,
    };
  }

  return {
    success: true,
    message: `Pemasukan eksternal divisi "${parsed.data.sourceName}" sebesar ${formatRupiah(
      parsed.data.amount
    )} berhasil dikirim ke antrean verifikasi /settlements (PENDING).`,
  };
}

export async function approveExternalIncomeAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = approveExternalIncomeSchema.safeParse({
    incomeId: formData.get("incomeId"),
    targetAccountId: formData.get("targetAccountId"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input persetujuan pemasukan eksternal tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_approve_external_income", {
    p_income_id: parsed.data.incomeId,
    p_target_account_id: parsed.data.targetAccountId,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return {
      success: false,
      error: error.message || "Gagal menyetujui pemasukan eksternal.",
    };
  }

  const result = data as { amount?: number; target_new_balance?: number } | null;

  revalidatePath("/settlements");
  revalidatePath("/external-income");
  revalidatePath("/accounts");
  revalidatePath("/reports");
  revalidatePath("/");

  return {
    success: true,
    message: `Pemasukan eksternal sebesar ${formatRupiah(
      result?.amount ?? 0
    )} disetujui! Saldo dompet tujuan kini ${formatRupiah(result?.target_new_balance ?? 0)}.`,
  };
}

export async function rejectExternalIncomeAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = rejectExternalIncomeSchema.safeParse({
    incomeId: formData.get("incomeId"),
    rejectionReason: formData.get("rejectionReason"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Alasan penolakan tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_reject_external_income", {
    p_income_id: parsed.data.incomeId,
    p_rejection_reason: parsed.data.rejectionReason,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return {
      success: false,
      error: error.message || "Gagal menolak pemasukan eksternal.",
    };
  }

  const result = data as { receipt_image_path?: string | null } | null;
  if (result?.receipt_image_path) {
    await deleteReceiptFile(result.receipt_image_path);
  }

  revalidatePath("/settlements");
  revalidatePath("/external-income");
  revalidatePath("/");

  return {
    success: true,
    message:
      "Pengajuan pemasukan eksternal ditolak dan foto bukti telah dihapus otomatis dari Storage.",
  };
}

export async function getExternalIncomeReceiptUrlAction(
  incomeId: string
): Promise<ActionResult<{ signedUrl: string }>> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { data: income, error } = await supabase
    .from("external_incomes")
    .select("id, division_id, receipt_image_path")
    .eq("id", incomeId)
    .maybeSingle();

  if (error || !income) {
    return { success: false, error: "Data pemasukan eksternal tidak ditemukan." };
  }

  if (auth.session.role === "DIVISI" && income.division_id !== auth.session.divisionId) {
    return { success: false, error: "Anda tidak memiliki izin melihat bukti divisi lain." };
  }

  if (!income.receipt_image_path) {
    return { success: false, error: "Data ini tidak memiliki file bukti transaksi." };
  }

  try {
    const signedUrl = await getSignedReceiptUrl(income.receipt_image_path, 600);
    return { success: true, data: { signedUrl } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal membuat Signed URL bukti.",
    };
  }
}
