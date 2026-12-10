"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { formatRupiah } from "@/lib/format";
import { deleteReceiptFile, getSignedReceiptUrl, uploadReceiptFile } from "@/lib/storage";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const createBatchSchema = z.object({
  paymentIds: z
    .array(z.string().uuid("ID pembayaran tidak valid."))
    .min(1, "Pilih minimal 1 item pembayaran untuk disetorkan."),
  sourceAccountId: z.string().uuid("Akun sumber divisi wajib dipilih."),
  targetAccountId: z.string().uuid("Akun tujuan Inti wajib dipilih."),
  method: z.enum(["TRANSFER_JAGO", "CASH_EMERGENCY_INTI"]),
});

const approveBatchSchema = z.object({
  batchId: z.string().uuid("ID batch setoran tidak valid."),
  targetAccountId: z.string().uuid("Akun tujuan Inti wajib dipilih."),
  adminFeeDeduction: z
    .string()
    .trim()
    .regex(/^\d+$/, "Potongan biaya admin harus berupa bilangan bulat Rupiah (>= 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 0, "Potongan biaya admin tidak valid."),
});

const rejectBatchSchema = z.object({
  batchId: z.string().uuid("ID batch setoran tidak valid."),
  rejectionReason: z
    .string()
    .trim()
    .min(3, "Alasan penolakan wajib diisi minimal 3 karakter.")
    .max(250, "Alasan penolakan maksimal 250 karakter."),
});

export async function createSettlementBatchAction(
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const rawPaymentIds = formData
    .getAll("paymentIds")
    .map((v) => String(v).trim())
    .filter(Boolean);

  const parsed = createBatchSchema.safeParse({
    paymentIds: rawPaymentIds,
    sourceAccountId: formData.get("sourceAccountId"),
    targetAccountId: formData.get("targetAccountId"),
    method: formData.get("method"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data batch setoran tidak valid.",
    };
  }

  // Rule 2: CASH_EMERGENCY_INTI only for INTI
  if (parsed.data.method === "CASH_EMERGENCY_INTI" && auth.session.role !== "INTI") {
    return {
      success: false,
      error: "Mode darurat Terima Tunai Langsung hanya boleh dilakukan oleh role INTI.",
    };
  }

  const proofEntry = formData.get("proofFile");
  const proofFile = proofEntry instanceof File && proofEntry.size > 0 ? proofEntry : null;

  if (parsed.data.method === "TRANSFER_JAGO" && !proofFile) {
    return {
      success: false,
      error: "Setoran Transfer Bank Jago wajib menyertakan 1 foto bukti transfer.",
    };
  }

  let uploadedPath: string | null = null;
  if (proofFile) {
    try {
      const uploaded = await uploadReceiptFile(proofFile, "settlements");
      uploadedPath = uploaded.path;
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengunggah foto bukti transfer.",
      };
    }
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_create_settlement_batch", {
    p_payment_ids: parsed.data.paymentIds,
    p_source_account_id: parsed.data.sourceAccountId,
    p_target_account_id: parsed.data.targetAccountId,
    p_method: parsed.data.method,
    p_proof_image_path: uploadedPath,
    p_actor_id: auth.session.id,
  });

  if (error) {
    // Cleanup uploaded receipt if DB transaction rolled back
    if (uploadedPath) {
      await deleteReceiptFile(uploadedPath);
    }
    return { success: false, error: error.message || "Gagal membuat batch setoran." };
  }

  const result = data as { total_amount?: number; payment_count?: number } | null;

  revalidatePath("/settlements");
  revalidatePath("/cash");
  return {
    success: true,
    message: `Batch setoran (${result?.payment_count ?? parsed.data.paymentIds.length} item, total ${formatRupiah(
      result?.total_amount ?? 0
    )}) berhasil diajukan dengan status PENDING.`,
  };
}

export async function approveSettlementBatchAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = approveBatchSchema.safeParse({
    batchId: formData.get("batchId"),
    targetAccountId: formData.get("targetAccountId"),
    adminFeeDeduction: String(formData.get("adminFeeDeduction") ?? "0") || "0",
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input persetujuan setoran tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_approve_settlement_batch", {
    p_batch_id: parsed.data.batchId,
    p_target_account_id: parsed.data.targetAccountId,
    p_admin_fee_deduction: parsed.data.adminFeeDeduction,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal menyetujui batch setoran." };
  }

  const result = data as { net_received?: number; verified_payments_count?: number } | null;

  revalidatePath("/settlements");
  revalidatePath("/cash");
  revalidatePath("/accounts");
  revalidatePath("/");

  return {
    success: true,
    message: `Setoran disetujui! ${result?.verified_payments_count ?? 0} item terverifikasi, bersih diterima ${formatRupiah(
      result?.net_received ?? 0
    )}.`,
  };
}

export async function rejectSettlementBatchAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = rejectBatchSchema.safeParse({
    batchId: formData.get("batchId"),
    rejectionReason: formData.get("rejectionReason"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Alasan penolakan tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_reject_settlement_batch", {
    p_batch_id: parsed.data.batchId,
    p_rejection_reason: parsed.data.rejectionReason,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal menolak batch setoran." };
  }

  const result = data as { proof_image_path?: string | null; reverted_payments_count?: number } | null;

  // Hard rule: automatically delete rejected proof image from private Storage
  if (result?.proof_image_path) {
    await deleteReceiptFile(result.proof_image_path);
  }

  revalidatePath("/settlements");
  revalidatePath("/cash");
  return {
    success: true,
    message: `Batch setoran ditolak. ${
      result?.reverted_payments_count ?? 0
    } item dikembalikan ke COLLECTED_DIVISI dan foto bukti telah dihapus dari Storage.`,
  };
}

export async function getSettlementReceiptUrlAction(
  batchId: string
): Promise<ActionResult<{ signedUrl: string }>> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { data: batch, error } = await supabase
    .from("settlement_batches")
    .select("id, division_id, proof_image_path")
    .eq("id", batchId)
    .maybeSingle();

  if (error || !batch) {
    return { success: false, error: "Batch setoran tidak ditemukan." };
  }

  if (auth.session.role === "DIVISI" && batch.division_id !== auth.session.divisionId) {
    return { success: false, error: "Anda tidak memiliki izin melihat bukti divisi lain." };
  }

  if (!batch.proof_image_path) {
    return { success: false, error: "Batch setoran ini tidak memiliki foto bukti transfer." };
  }

  try {
    const signedUrl = await getSignedReceiptUrl(batch.proof_image_path, 600);
    return { success: true, data: { signedUrl } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal memuat Signed URL bukti transfer.",
    };
  }
}
