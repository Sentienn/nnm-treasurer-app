"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { formatRupiah } from "@/lib/format";
import { deleteReceiptFile, getSignedReceiptUrl, uploadReceiptFile } from "@/lib/storage";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const MAX_EVIDENCE_BYTES = 200 * 1024; // 200 KB hard limit for optional fine evidence

const createFineV2Schema = z.object({
  targetType: z.enum(["MEMBER", "DIVISION"]),
  memberId: z.string().trim().optional().default(""),
  targetDivisionId: z.string().trim().optional().default(""),
  fundDestination: z.enum(["INTI", "DIVISION_INTERNAL"]).default("INTI"),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal denda harus bilangan bulat Rupiah (> 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal denda harus lebih dari Rp 0."),
  reason: z
    .string()
    .trim()
    .min(3, "Alasan/keterangan denda wajib diisi minimal 3 karakter.")
    .max(500, "Alasan/keterangan maksimal 500 karakter."),
});

const reviewDivisionFineSchema = z.object({
  fineId: z.string().uuid("ID pengajuan denda tidak valid."),
  decision: z.enum(["APPROVED", "REJECTED"]),
  reviewNote: z.string().trim().max(500, "Catatan review maksimal 500 karakter.").default(""),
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
  memberId: z.string().trim().optional().default(""),
  fineType: z.enum(["DANUS_LATE", "DANUS_DEBT", "MANUAL_FINE", "EXIT_SETTLEMENT"]),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal pelunasan harus bilangan bulat Rupiah (> 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal pelunasan harus lebih dari Rp 0."),
  paymentMethod: z.enum(["CASH", "QRIS", "TRANSFER"]),
  cashAccountId: z.string().trim().optional().default(""),
});

export async function createFineAction(formData: FormData): Promise<ActionResult> {
  // Strictly INTI & DIVISI only (role DANUS forbidden from /fines)
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = createFineV2Schema.safeParse({
    targetType: formData.get("targetType") ?? "MEMBER",
    memberId: String(formData.get("memberId") ?? ""),
    targetDivisionId: String(formData.get("targetDivisionId") ?? ""),
    fundDestination: formData.get("fundDestination") ?? "INTI",
    amount: String(formData.get("amount") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data denda tidak valid.",
    };
  }

  const { targetType, amount, reason } = parsed.data;
  const memberId = targetType === "MEMBER" ? parsed.data.memberId : "";
  const rawTargetDiv = targetType === "DIVISION" ? parsed.data.targetDivisionId : "";

  if (targetType === "MEMBER") {
    if (!z.string().uuid().safeParse(memberId).success) {
      return { success: false, error: "Anggota wajib dipilih untuk denda anggota." };
    }
  } else {
    if (reason.length < 10) {
      return {
        success: false,
        error: "Alasan denda antar-divisi wajib diisi minimal 10 karakter.",
      };
    }
    if (rawTargetDiv !== "__INTI__" && !z.string().uuid().safeParse(rawTargetDiv).success) {
      return { success: false, error: "Divisi target (termasuk Inti) wajib dipilih." };
    }
  }

  // Force fundDestination = 'INTI' for inter-division fines
  const fundDestination = targetType === "DIVISION" ? "INTI" : parsed.data.fundDestination;

  // Optional evidence file upload (< 200 KB, private `receipts` bucket)
  let uploadedEvidencePath: string | null = null;
  const rawFile = formData.get("evidenceFile");
  if (rawFile && typeof rawFile === "object" && "size" in rawFile && rawFile.size > 0) {
    const file = rawFile as File;
    if (file.size > MAX_EVIDENCE_BYTES) {
      return {
        success: false,
        error: `Ukuran foto bukti melebihi 200 KB (${Math.ceil(file.size / 1024)} KB). Kompres gambar terlebih dahulu.`,
      };
    }
    try {
      const uploaded = await uploadReceiptFile(file, "fines-evidence");
      uploadedEvidencePath = uploaded.path;
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengunggah foto bukti denda.",
      };
    }
  }

  const targetDivisionUuid =
    targetType === "DIVISION" ? (rawTargetDiv === "__INTI__" ? null : rawTargetDiv) : null;

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_create_fine_v2", {
    p_target_type: targetType,
    p_member_id: targetType === "MEMBER" ? memberId : null,
    p_target_division_id: targetDivisionUuid,
    p_fund_destination: fundDestination,
    p_amount: amount,
    p_reason: reason,
    p_evidence_url: uploadedEvidencePath,
    p_actor_id: auth.session.id,
  });

  if (error) {
    if (uploadedEvidencePath) {
      await deleteReceiptFile(uploadedEvidencePath);
    }
    return { success: false, error: error.message || "Gagal menyimpan pengajuan denda." };
  }

  revalidatePath("/fines");
  revalidatePath("/reports");
  revalidatePath("/");

  if (targetType === "DIVISION") {
    return {
      success: true,
      message: `Pengajuan denda antar-divisi sebesar ${formatRupiah(amount)} berhasil dikirim (PENDING_APPROVAL) dan menunggu tinjauan Bendahara Inti.`,
    };
  }

  return {
    success: true,
    message: `Denda anggota sebesar ${formatRupiah(amount)} (${
      fundDestination === "DIVISION_INTERNAL" ? "Kas Internal Divisi" : "Setor ke Pusat"
    }) berhasil dibuat.`,
  };
}

export async function reviewDivisionFineAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = reviewDivisionFineSchema.safeParse({
    fineId: formData.get("fineId"),
    decision: formData.get("decision"),
    reviewNote: String(formData.get("reviewNote") ?? ""),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data review denda tidak valid.",
    };
  }

  if (parsed.data.decision === "REJECTED" && parsed.data.reviewNote.length < 3) {
    return {
      success: false,
      error: "Alasan penolakan (review note) wajib diisi minimal 3 karakter.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc("rpc_review_division_fine", {
    p_fine_id: parsed.data.fineId,
    p_decision: parsed.data.decision,
    p_review_note: parsed.data.reviewNote,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal menyimpan hasil review denda." };
  }

  revalidatePath("/fines");
  revalidatePath("/reports");
  revalidatePath("/");

  return {
    success: true,
    message:
      parsed.data.decision === "APPROVED"
        ? "Denda antar-divisi disetujui (APPROVED) dan kini berstatus tagihan aktif (UNPAID)."
        : "Pengajuan denda antar-divisi ditolak (REJECTED) beserta catatan audit.",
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
  revalidatePath("/reports");
  revalidatePath("/");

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
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = payFineSchema.safeParse({
    fineId: formData.get("fineId"),
    memberId: String(formData.get("memberId") ?? ""),
    fineType: formData.get("fineType"),
    amount: String(formData.get("amount") ?? ""),
    paymentMethod: formData.get("paymentMethod"),
    cashAccountId: String(formData.get("cashAccountId") ?? ""),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data pelunasan denda tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();

  // Check authoritative fine state on server (target_type, fund_destination, approval_status)
  const { data: fineRow, error: fineFetchErr } = await supabase
    .from("fines_and_settlements")
    .select("id, member_id, target_type, fund_destination, approval_status")
    .eq("id", parsed.data.fineId)
    .maybeSingle();

  if (fineFetchErr || !fineRow) {
    return { success: false, error: "Data tagihan denda tidak ditemukan." };
  }

  if (fineRow.approval_status && fineRow.approval_status !== "APPROVED") {
    return {
      success: false,
      error: "Tagihan denda belum disetujui (APPROVED) oleh Bendahara Inti.",
    };
  }

  const isDivisionInternal = fineRow.fund_destination === "DIVISION_INTERNAL";
  const isInterDivision = fineRow.target_type === "DIVISION";

  if (isDivisionInternal || isInterDivision) {
    if (isInterDivision && !z.string().uuid().safeParse(parsed.data.cashAccountId).success) {
      return { success: false, error: "Akun INTI_WALLET tujuan wajib dipilih." };
    }

    const { data, error } = await supabase.rpc("rpc_pay_fine_v2", {
      p_fine_id: parsed.data.fineId,
      p_amount: parsed.data.amount,
      p_payment_method: parsed.data.paymentMethod,
      p_cash_account_id: isInterDivision ? parsed.data.cashAccountId : null,
      p_actor_id: auth.session.id,
    });

    if (error) {
      return { success: false, error: error.message || "Gagal mencatat pelunasan denda." };
    }

    const result = data as { status?: string } | null;

    revalidatePath("/fines");
    revalidatePath("/accounts");
    revalidatePath("/reports");
    revalidatePath("/");

    return {
      success: true,
      message: isDivisionInternal
        ? `Pelunasan Kas Internal Divisi sebesar ${formatRupiah(parsed.data.amount)} berhasil dicatat (${
            result?.status ?? "PAID"
          }).`
        : `Pelunasan denda antar-divisi sebesar ${formatRupiah(parsed.data.amount)} berhasil masuk ke kas pusat (${
            result?.status ?? "PAID"
          }).`,
    };
  }

  // Standard MEMBER + INTI fine -> reuse rpc_record_member_payment
  if (!fineRow.member_id || !z.string().uuid().safeParse(parsed.data.cashAccountId).success) {
    return { success: false, error: "Akun dompet tujuan wajib dipilih." };
  }

  const feeType = parsed.data.fineType === "EXIT_SETTLEMENT" ? "EXIT_SETTLEMENT" : "FINE";

  const { data, error } = await supabase.rpc("rpc_record_member_payment", {
    p_member_id: fineRow.member_id,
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

export async function getFineEvidenceUrlAction(
  fineId: string
): Promise<ActionResult<{ signedUrl: string }>> {
  const auth = await requireActionAuth(["INTI", "DIVISI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  if (!z.string().uuid().safeParse(fineId).success) {
    return { success: false, error: "ID denda tidak valid." };
  }

  const supabase = getSupabaseAdmin();
  const { data: fine, error } = await supabase
    .from("fines_and_settlements")
    .select("id, evidence_url")
    .eq("id", fineId)
    .maybeSingle();

  if (error || !fine || !fine.evidence_url) {
    return { success: false, error: "Foto bukti denda tidak tersedia." };
  }

  try {
    const signedUrl = await getSignedReceiptUrl(fine.evidence_url);
    return { success: true, message: "OK", data: { signedUrl } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal membuat Signed URL bukti denda.",
    };
  }
}
