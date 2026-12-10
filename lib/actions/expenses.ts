"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { formatRupiah } from "@/lib/format";
import { analyzeReceiptWithGemini } from "@/lib/gemini";
import {
  deleteReceiptFile,
  downloadReceiptFile,
  getSignedReceiptUrl,
  uploadReceiptFile,
} from "@/lib/storage";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult, ReceiptAiCheckPayload } from "@/lib/types";

const createExpenseSchema = z.object({
  txType: z.enum(["RAB_EXPENSE", "REIMBURSE_REQUEST", "INTERNAL_TRANSFER"]),
  divisionId: z.string().trim().optional(),
  sourceAccountId: z.string().trim().optional(),
  targetAccountId: z.string().trim().optional(),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal harus berupa bilangan bulat Rupiah (> 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal harus lebih dari Rp 0."),
  description: z
    .string()
    .trim()
    .min(3, "Deskripsi transaksi wajib diisi minimal 3 karakter.")
    .max(300, "Deskripsi maksimal 300 karakter."),
});

const approveExpenseSchema = z.object({
  txId: z.string().uuid("ID transaksi tidak valid."),
  sourceAccountId: z.string().trim().optional(),
});

const rejectExpenseSchema = z.object({
  txId: z.string().uuid("ID transaksi tidak valid."),
  voidReason: z
    .string()
    .trim()
    .min(3, "Alasan penolakan wajib diisi minimal 3 karakter.")
    .max(250, "Alasan penolakan maksimal 250 karakter."),
});

export async function createExpenseOrTransferAction(
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = createExpenseSchema.safeParse({
    txType: formData.get("txType"),
    divisionId: String(formData.get("divisionId") ?? "").trim() || undefined,
    sourceAccountId: String(formData.get("sourceAccountId") ?? "").trim() || undefined,
    targetAccountId: String(formData.get("targetAccountId") ?? "").trim() || undefined,
    amount: formData.get("amount"),
    description: formData.get("description"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data transaksi tidak valid.",
    };
  }

  const { txType, amount, description } = parsed.data;
  const effectiveDivisionId =
    txType === "INTERNAL_TRANSFER"
      ? null
      : auth.session.role === "DIVISI"
        ? auth.session.divisionId
        : parsed.data.divisionId || null;

  if (txType === "INTERNAL_TRANSFER" && auth.session.role !== "INTI") {
    return {
      success: false,
      error: "Hanya pengurus INTI yang dapat membuat pindah buku antar-akun.",
    };
  }

  if (txType !== "INTERNAL_TRANSFER" && !effectiveDivisionId) {
    return {
      success: false,
      error: "Divisi wajib dipilih untuk pengeluaran RAB / Reimburse.",
    };
  }

  const receiptEntry = formData.get("receiptFile");
  const receiptFile =
    receiptEntry instanceof File && receiptEntry.size > 0 ? receiptEntry : null;

  if (txType !== "INTERNAL_TRANSFER" && !receiptFile) {
    return {
      success: false,
      error: "Foto struk bukti terkompresi (< 200 KB) wajib diunggah untuk RAB/Reimburse.",
    };
  }

  let uploadedPath: string | null = null;
  if (receiptFile) {
    try {
      const uploaded = await uploadReceiptFile(receiptFile, "expenses");
      uploadedPath = uploaded.path;
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengunggah foto struk.",
      };
    }
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_create_expense_or_transfer", {
    p_tx_type: txType,
    p_division_id: effectiveDivisionId,
    p_source_account_id: parsed.data.sourceAccountId || null,
    p_target_account_id:
      txType === "INTERNAL_TRANSFER" ? parsed.data.targetAccountId || null : null,
    p_amount: amount,
    p_description: description,
    p_receipt_image_path: uploadedPath,
    p_actor_id: auth.session.id,
  });

  if (error) {
    if (uploadedPath) {
      await deleteReceiptFile(uploadedPath);
    }
    return { success: false, error: error.message || "Gagal mengajukan transaksi." };
  }

  revalidatePath("/expenses");
  revalidatePath("/divisions");

  return {
    success: true,
    message: `Pengajuan ${txType} sebesar ${formatRupiah(
      amount
    )} berhasil dikirim dengan status PENDING.`,
  };
}

export async function approveExpenseOrTransferAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = approveExpenseSchema.safeParse({
    txId: formData.get("txId"),
    sourceAccountId: String(formData.get("sourceAccountId") ?? "").trim() || undefined,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data persetujuan tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_approve_expense_or_transfer", {
    p_tx_id: parsed.data.txId,
    p_source_account_id: parsed.data.sourceAccountId || null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal menyetujui transaksi." };
  }

  const result = data as { tx_type?: string; amount?: number } | null;

  revalidatePath("/expenses");
  revalidatePath("/accounts");
  revalidatePath("/divisions");
  revalidatePath("/");

  return {
    success: true,
    message: `Transaksi ${result?.tx_type ?? ""} sebesar ${formatRupiah(
      result?.amount ?? 0
    )} disetujui dan saldo akun kas telah diperbarui.`,
  };
}

export async function rejectExpenseOrTransferAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = rejectExpenseSchema.safeParse({
    txId: formData.get("txId"),
    voidReason: formData.get("voidReason"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Alasan penolakan tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_reject_expense_or_transfer", {
    p_tx_id: parsed.data.txId,
    p_void_reason: parsed.data.voidReason,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal menolak pengajuan." };
  }

  const result = data as { receipt_image_path?: string | null } | null;
  if (result?.receipt_image_path) {
    await deleteReceiptFile(result.receipt_image_path);
  }

  revalidatePath("/expenses");
  revalidatePath("/divisions");

  return {
    success: true,
    message: "Pengajuan ditolak, pagu RAB dikembalikan, dan file struk dihapus dari Storage.",
  };
}

export async function getExpenseReceiptUrlAction(
  txId: string
): Promise<ActionResult<{ signedUrl: string }>> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { data: tx, error } = await supabase
    .from("expenses_and_transfers")
    .select("id, division_id, receipt_image_path")
    .eq("id", txId)
    .maybeSingle();

  if (error || !tx) {
    return { success: false, error: "Data transaksi tidak ditemukan." };
  }

  if (auth.session.role === "DIVISI" && tx.division_id !== auth.session.divisionId) {
    return { success: false, error: "Anda tidak memiliki izin melihat struk divisi lain." };
  }

  if (!tx.receipt_image_path) {
    return { success: false, error: "Transaksi ini tidak memiliki foto struk." };
  }

  try {
    const signedUrl = await getSignedReceiptUrl(tx.receipt_image_path, 600);
    return { success: true, data: { signedUrl } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal memuat Signed URL struk.",
    };
  }
}

export async function checkExpenseReceiptAiAction(
  txId: string
): Promise<ActionResult<ReceiptAiCheckPayload>> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const idCheck = z.string().uuid("ID transaksi tidak valid.").safeParse(txId);
  if (!idCheck.success) {
    return { success: false, error: "ID transaksi tidak valid." };
  }

  const supabase = getSupabaseAdmin();
  const { data: tx, error } = await supabase
    .from("expenses_and_transfers")
    .select("id, status, amount, receipt_image_path")
    .eq("id", txId)
    .maybeSingle();

  if (error || !tx) {
    return { success: false, error: "Data pengajuan transaksi tidak ditemukan." };
  }

  if (tx.status !== "PENDING") {
    return {
      success: false,
      error: "Pengecekan struk AI hanya tersedia untuk pengajuan berstatus PENDING.",
    };
  }

  if (!tx.receipt_image_path) {
    return {
      success: false,
      error: "Pengajuan ini tidak memiliki foto struk untuk dianalisis.",
    };
  }

  const expectedAmount = Number(tx.amount ?? 0);

  try {
    const { buffer, mimeType } = await downloadReceiptFile(tx.receipt_image_path);
    const aiRes = await analyzeReceiptWithGemini({
      imageBuffer: buffer,
      mimeType,
      expectedAmount,
      context: "EXPENSE_RECEIPT",
    });

    return {
      success: true,
      data: {
        status: aiRes.status,
        expectedAmount,
        analysis: aiRes.analysis,
        errorMessage: aiRes.error,
      },
    };
  } catch (err) {
    return {
      success: true,
      data: {
        status: "FAILED",
        expectedAmount,
        analysis: null,
        errorMessage:
          err instanceof Error
            ? err.message
            : "Gagal menganalisis struk dengan Gemini AI.",
      },
    };
  }
}
