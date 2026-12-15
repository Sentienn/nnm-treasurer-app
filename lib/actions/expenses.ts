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

// ============================================================================
// FASE 6: PAKET PENGELUARAN RAB / REIMBURSE MULTI-ITEM & AUDIT PARSIAL INTI
// ============================================================================

const batchHeaderSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Nama paket/kegiatan belanja wajib diisi minimal 3 karakter.")
    .max(200, "Nama paket maksimal 200 karakter."),
  expenseType: z.enum(["RAB_EXPENSE", "REIMBURSE_REQUEST"]),
  divisionId: z.string().trim().optional(),
  payeeName: z.string().trim().max(120, "Nama penerima maksimal 120 karakter.").optional(),
  overrideBudgetNote: z
    .string()
    .trim()
    .max(300, "Catatan otorisasi khusus maksimal 300 karakter.")
    .optional(),
});

const batchItemMetaSchema = z.object({
  item_name: z
    .string()
    .trim()
    .min(2, "Nama item belanja wajib diisi minimal 2 karakter.")
    .max(160, "Nama item maksimal 160 karakter."),
  description: z.string().trim().max(300, "Catatan item maksimal 300 karakter.").optional(),
  expense_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal nota tidak valid (YYYY-MM-DD)."),
  amount: z
    .number()
    .int("Nominal item harus bilangan bulat Rupiah.")
    .positive("Nominal item harus lebih dari Rp 0."),
});

const auditBatchSchema = z.object({
  batchId: z.string().uuid("ID paket pengeluaran tidak valid."),
  sourceAccountId: z.string().uuid("Akun sumber dana tidak valid.").nullable().optional(),
  decisions: z
    .array(
      z.object({
        item_id: z.string().uuid("ID item tidak valid."),
        status: z.enum(["APPROVED", "REJECTED"]),
        rejection_reason: z.string().trim().max(250).optional(),
      })
    )
    .min(1, "Keputusan audit minimal berisi 1 item."),
});

export async function createExpenseBatchAction(
  formData: FormData
): Promise<ActionResult<{ batchId: string }>> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const headerParsed = batchHeaderSchema.safeParse({
    title: formData.get("title"),
    expenseType: formData.get("expenseType"),
    divisionId: String(formData.get("divisionId") ?? "").trim() || undefined,
    payeeName: String(formData.get("payeeName") ?? "").trim() || undefined,
    overrideBudgetNote: String(formData.get("overrideBudgetNote") ?? "").trim() || undefined,
  });

  if (!headerParsed.success) {
    return {
      success: false,
      error: headerParsed.error.issues[0]?.message ?? "Data header paket tidak valid.",
    };
  }

  const { title, expenseType, payeeName, overrideBudgetNote } = headerParsed.data;
  const effectiveDivisionId =
    auth.session.role === "DIVISI"
      ? auth.session.divisionId
      : headerParsed.data.divisionId || null;

  if (!effectiveDivisionId || !z.string().uuid().safeParse(effectiveDivisionId).success) {
    return { success: false, error: "Divisi wajib dipilih dengan valid." };
  }

  if (expenseType === "REIMBURSE_REQUEST" && (!payeeName || payeeName.length < 2)) {
    return {
      success: false,
      error: "Nama anggota/penerima pencairan wajib diisi untuk pengajuan Reimburse talangan.",
    };
  }

  const rawItemsMeta = String(formData.get("itemsMeta") ?? "");
  let parsedMetaArray: unknown;
  try {
    parsedMetaArray = JSON.parse(rawItemsMeta);
  } catch {
    return { success: false, error: "Format daftar item belanja tidak valid." };
  }

  const itemsValidation = z
    .array(batchItemMetaSchema)
    .min(1, "Paket pengajuan wajib berisi minimal 1 item belanja.")
    .max(30, "Maksimal 30 item nota dalam satu paket pengajuan.")
    .safeParse(parsedMetaArray);

  if (!itemsValidation.success) {
    return {
      success: false,
      error: itemsValidation.error.issues[0]?.message ?? "Rincian item belanja tidak valid.",
    };
  }

  const itemsMeta = itemsValidation.data;
  const itemFiles: File[] = [];
  for (let i = 0; i < itemsMeta.length; i += 1) {
    const entry = formData.get(`receiptFile_${i}`);
    if (!(entry instanceof File) || entry.size <= 0) {
      return {
        success: false,
        error: `Foto nota terkompresi (< 200 KB) wajib diunggah untuk item #${i + 1} (${itemsMeta[i].item_name}).`,
      };
    }
    itemFiles.push(entry);
  }

  const uploadedPaths: string[] = [];
  try {
    const rpcItemsPayload: Array<{
      item_name: string;
      description: string | null;
      expense_date: string;
      amount: number;
      receipt_url: string;
    }> = [];

    for (let i = 0; i < itemsMeta.length; i += 1) {
      const uploaded = await uploadReceiptFile(itemFiles[i], "expense-batches");
      uploadedPaths.push(uploaded.path);
      rpcItemsPayload.push({
        item_name: itemsMeta[i].item_name,
        description: itemsMeta[i].description || null,
        expense_date: itemsMeta[i].expense_date,
        amount: itemsMeta[i].amount,
        receipt_url: uploaded.path,
      });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("rpc_create_expense_batch", {
      p_division_id: effectiveDivisionId,
      p_title: title,
      p_expense_type: expenseType,
      p_payee_name: payeeName || null,
      p_items: rpcItemsPayload,
      p_override_budget_note:
        auth.session.role === "INTI" ? overrideBudgetNote || null : null,
      p_actor_id: auth.session.id,
    });

    if (error) {
      await Promise.all(uploadedPaths.map((p) => deleteReceiptFile(p)));
      return {
        success: false,
        error: error.message || "Gagal menyimpan paket pengajuan pengeluaran.",
      };
    }

    const resData = data as {
      batch_id?: string;
      item_count?: number;
      requested_total?: number;
      budget_override?: boolean;
    } | null;

    revalidatePath("/expenses");
    revalidatePath("/divisions");
    revalidatePath("/reports");
    revalidatePath("/");

    return {
      success: true,
      data: { batchId: resData?.batch_id ?? "" },
      message: `Paket "${title}" (${resData?.item_count ?? itemsMeta.length} item, total ${formatRupiah(
        resData?.requested_total ?? 0
      )}) berhasil diajukan dengan status PENDING.${
        resData?.budget_override ? " (Otorisasi khusus INTI dicatat di audit log)" : ""
      }`,
    };
  } catch (err) {
    await Promise.all(uploadedPaths.map((p) => deleteReceiptFile(p)));
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal mengunggah foto nota paket pengeluaran.",
    };
  }
}

export async function auditExpenseBatchAction(input: {
  batchId: string;
  sourceAccountId: string | null;
  decisions: Array<{
    item_id: string;
    status: "APPROVED" | "REJECTED";
    rejection_reason?: string;
  }>;
}): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = auditBatchSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data keputusan audit tidak valid.",
    };
  }

  for (const dec of parsed.data.decisions) {
    if (dec.status === "REJECTED" && (!dec.rejection_reason || dec.rejection_reason.length < 3)) {
      return {
        success: false,
        error: "Setiap item yang ditolak wajib disertai alasan penolakan minimal 3 karakter.",
      };
    }
  }

  const hasAnyApproved = parsed.data.decisions.some((d) => d.status === "APPROVED");
  if (hasAnyApproved && !parsed.data.sourceAccountId) {
    return {
      success: false,
      error: "Pilih akun dompet sumber dana untuk mencairkan item yang disetujui.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_audit_expense_batch", {
    p_batch_id: parsed.data.batchId,
    p_decisions: parsed.data.decisions.map((d) => ({
      item_id: d.item_id,
      status: d.status,
      rejection_reason: d.status === "REJECTED" ? d.rejection_reason ?? "" : null,
    })),
    p_source_account_id: hasAnyApproved ? parsed.data.sourceAccountId ?? null : null,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return {
      success: false,
      error: error.message || "Gagal menyimpan hasil audit paket pengeluaran.",
    };
  }

  const result = data as {
    status?: string;
    approved_total?: number;
    approved_count?: number;
    rejected_count?: number;
    rejected_receipt_paths?: string[];
  } | null;

  // Hapus foto nota item yang ditolak dari Storage (aturan AGENTS.md)
  const rejectedPaths = Array.isArray(result?.rejected_receipt_paths)
    ? result.rejected_receipt_paths
    : [];
  if (rejectedPaths.length > 0) {
    await Promise.all(rejectedPaths.map((p) => deleteReceiptFile(p)));
  }

  revalidatePath("/expenses");
  revalidatePath("/accounts");
  revalidatePath("/divisions");
  revalidatePath("/reports");
  revalidatePath("/");

  const approvedTotal = Number(result?.approved_total ?? 0);
  const statusLabel = result?.status ?? "AUDITED";

  return {
    success: true,
    message:
      approvedTotal > 0
        ? `Audit selesai (${statusLabel}): ${result?.approved_count ?? 0} item disetujui (${formatRupiah(
            approvedTotal
          )} dipotong dari dompet), ${result?.rejected_count ?? 0} item ditolak.`
        : `Audit selesai (REJECTED): seluruh ${result?.rejected_count ?? 0} item ditolak, saldo dompet tidak terpotong, dan file nota dihapus dari Storage.`,
  };
}

export async function getBatchItemReceiptUrlAction(
  itemId: string
): Promise<ActionResult<{ signedUrl: string }>> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!z.string().uuid().safeParse(itemId).success) {
    return { success: false, error: "ID item nota tidak valid." };
  }

  const supabase = getSupabaseAdmin();
  const { data: item, error } = await supabase
    .from("expense_batch_items")
    .select("id, receipt_url, batch:expense_batches!inner(id, division_id)")
    .eq("id", itemId)
    .maybeSingle();

  if (error || !item) {
    return { success: false, error: "Data item nota tidak ditemukan." };
  }

  const batchObj = Array.isArray(item.batch) ? item.batch[0] ?? null : item.batch ?? null;
  if (auth.session.role === "DIVISI" && batchObj?.division_id !== auth.session.divisionId) {
    return { success: false, error: "Anda tidak memiliki izin melihat nota divisi lain." };
  }

  if (!item.receipt_url) {
    return {
      success: false,
      error: "Foto nota tidak tersedia (kemungkinan item telah ditolak dan file dihapus).",
    };
  }

  try {
    const signedUrl = await getSignedReceiptUrl(item.receipt_url, 600);
    return { success: true, data: { signedUrl } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal memuat Signed URL nota.",
    };
  }
}
