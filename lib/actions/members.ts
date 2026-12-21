"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { CACHE_TAGS } from "@/lib/reference-cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { formatRupiah } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const createMemberSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Nama lengkap anggota minimal 2 karakter.")
    .max(120, "Nama lengkap maksimal 120 karakter."),
  nim: z
    .string()
    .trim()
    .min(3, "NIM minimal 3 karakter.")
    .max(40, "NIM maksimal 40 karakter.")
    .regex(/^[a-zA-Z0-9._-]+$/, "NIM hanya boleh berisi huruf, angka, titik, strip, atau underscore."),
  divisionId: z.string().uuid("Divisi wajib dipilih."),
});

const updateMemberSchema = createMemberSchema.extend({
  memberId: z.string().uuid("ID anggota tidak valid."),
});

const createWaiverSchema = z.object({
  memberId: z.string().uuid("ID anggota tidak valid."),
  feeType: z.enum(["KAS_PLENO", "KAS_DIVISI", "SERAGAM"]),
  reducedAmount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal keringanan harus berupa bilangan bulat Rupiah (>= 0).")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 0, "Nominal keringanan tidak valid."),
  effectiveFromMonth: z
    .string()
    .trim()
    .regex(/^\d+$/, "Bulan efektif harus berupa angka bulat.")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 1 && n <= 24, "Bulan efektif minimal 1."),
  reason: z
    .string()
    .trim()
    .min(3, "Alasan keringanan wajib diisi minimal 3 karakter.")
    .max(250, "Alasan maksimal 250 karakter."),
});

const processExitSchema = z.object({
  memberId: z.string().uuid("ID anggota tidak valid."),
  exitMonth: z
    .string()
    .trim()
    .regex(/^\d+$/, "Bulan keluar harus berupa angka bulat.")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n >= 1, "Bulan keluar minimal 1."),
});

const adjustExitSettlementSchema = z.object({
  settlementId: z.string().uuid("ID tagihan exit settlement tidak valid."),
  mode: z.enum(["ADJUST", "WRITE_OFF"]),
  adjustedAmount: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? Number(v) : 0)),
  reason: z
    .string()
    .trim()
    .min(3, "Alasan penyesuaian/write-off wajib diisi minimal 3 karakter.")
    .max(250, "Alasan maksimal 250 karakter."),
});

export async function createMemberAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = createMemberSchema.safeParse({
    fullName: formData.get("fullName"),
    nim: formData.get("nim"),
    divisionId: formData.get("divisionId"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data anggota tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();

  const { data: division } = await supabase
    .from("divisions")
    .select("id, name, is_active")
    .eq("id", parsed.data.divisionId)
    .maybeSingle();

  if (!division || !division.is_active) {
    return { success: false, error: "Divisi tidak ditemukan atau sudah nonaktif." };
  }

  const { data, error } = await supabase
    .from("members")
    .insert({
      full_name: parsed.data.fullName,
      nim: parsed.data.nim,
      division_id: parsed.data.divisionId,
      status: "ACTIVE",
    })
    .select("id, full_name, nim, division_id, status")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      return { success: false, error: `NIM "${parsed.data.nim}" sudah terdaftar.` };
    }
    return { success: false, error: error?.message ?? "Gagal menambahkan anggota." };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "CREATE_MEMBER",
    tableName: "members",
    recordId: data.id,
    oldData: null,
    newData: {
      full_name: data.full_name,
      nim: data.nim,
      division_id: data.division_id,
      division_name: division.name,
      status: data.status,
    },
    reason: "Penambahan anggota baru organisasi",
  });

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/members");
  revalidatePath("/cash");
  return { success: true, message: `Anggota "${data.full_name}" berhasil ditambahkan.` };
}

const bulkImportRowSchema = z.object({
  fullName: createMemberSchema.shape.fullName,
  nim: createMemberSchema.shape.nim,
  divisionId: createMemberSchema.shape.divisionId,
});

const bulkImportMembersSchema = z
  .array(bulkImportRowSchema)
  .min(1, "Minimal 1 baris anggota valid untuk diimpor.")
  .max(500, "Maksimal 500 anggota per sekali impor.");

export async function bulkImportMembersAction(
  rows: Array<{ fullName: string; nim: string; divisionId: string }>
): Promise<ActionResult<{ insertedCount: number; skippedDuplicates: string[] }>> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = bulkImportMembersSchema.safeParse(rows);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data impor massal anggota tidak valid.",
    };
  }

  // Deduplicate by NIM within batch (preserve first occurrence)
  const seenNims = new Set<string>();
  const uniqueRows: Array<{ fullName: string; nim: string; divisionId: string }> = [];
  const skippedDuplicates: string[] = [];

  for (const row of parsed.data) {
    const key = row.nim.toLowerCase();
    if (seenNims.has(key)) {
      skippedDuplicates.push(row.nim);
      continue;
    }
    seenNims.add(key);
    uniqueRows.push(row);
  }

  const supabase = getSupabaseAdmin();

  // Validate all referenced divisions are active
  const divisionIds = Array.from(new Set(uniqueRows.map((r) => r.divisionId)));
  const { data: activeDivisions, error: divErr } = await supabase
    .from("divisions")
    .select("id, name")
    .in("id", divisionIds)
    .eq("is_active", true);

  if (divErr) {
    return { success: false, error: `Gagal memvalidasi divisi: ${divErr.message}` };
  }

  const activeDivSet = new Set((activeDivisions ?? []).map((d) => d.id));
  const invalidDivRow = uniqueRows.find((r) => !activeDivSet.has(r.divisionId));
  if (invalidDivRow) {
    return {
      success: false,
      error: `Divisi untuk anggota "${invalidDivRow.fullName}" tidak ditemukan atau sudah nonaktif.`,
    };
  }

  // Check existing NIMs in database so we skip duplicates cleanly
  const allNims = uniqueRows.map((r) => r.nim);
  const { data: existingMembers, error: existingErr } = await supabase
    .from("members")
    .select("nim")
    .in("nim", allNims);

  if (existingErr) {
    return { success: false, error: `Gagal memeriksa NIM terdaftar: ${existingErr.message}` };
  }

  const existingNimSet = new Set((existingMembers ?? []).map((m) => m.nim.toLowerCase()));
  const toInsert = [];

  for (const row of uniqueRows) {
    if (existingNimSet.has(row.nim.toLowerCase())) {
      skippedDuplicates.push(row.nim);
      continue;
    }
    toInsert.push({
      full_name: row.fullName,
      nim: row.nim,
      division_id: row.divisionId,
      status: "ACTIVE" as const,
    });
  }

  if (toInsert.length === 0) {
    return {
      success: false,
      error: "Semua NIM pada data impor sudah terdaftar di sistem.",
    };
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("members")
    .insert(toInsert)
    .select("id, nim");

  if (insertErr) {
    if (insertErr.code === "23505") {
      return {
        success: false,
        error: "Terdapat NIM duplikat yang sudah terdaftar. Muat ulang halaman lalu coba lagi.",
      };
    }
    return { success: false, error: insertErr.message ?? "Gagal menyimpan data impor anggota." };
  }

  const insertedCount = inserted?.length ?? toInsert.length;

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "BULK_IMPORT_MEMBERS",
    tableName: "members",
    recordId: null,
    oldData: null,
    newData: {
      inserted_count: insertedCount,
      skipped_duplicates_count: skippedDuplicates.length,
      sample_nims: (inserted ?? []).slice(0, 20).map((m) => m.nim),
    },
    reason: `Impor massal ${insertedCount} anggota baru melalui halaman /members`,
  });

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/members");
  revalidatePath("/cash");

  const skipNote =
    skippedDuplicates.length > 0
      ? ` (${skippedDuplicates.length} NIM duplikat/sudah terdaftar dilewati)`
      : "";

  return {
    success: true,
    message: `Berhasil mengimpor ${insertedCount} anggota baru${skipNote}.`,
    data: {
      insertedCount,
      skippedDuplicates,
    },
  };
}

export async function updateMemberAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = updateMemberSchema.safeParse({
    memberId: formData.get("memberId"),
    fullName: formData.get("fullName"),
    nim: formData.get("nim"),
    divisionId: formData.get("divisionId"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data edit anggota tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();

  const { data: existing } = await supabase
    .from("members")
    .select("id, full_name, nim, division_id, status")
    .eq("id", parsed.data.memberId)
    .maybeSingle();

  if (!existing) {
    return { success: false, error: "Anggota tidak ditemukan." };
  }

  if (existing.status !== "ACTIVE") {
    return {
      success: false,
      error: "Data anggota berstatus EXITED tidak dapat diubah.",
    };
  }

  const { data: division } = await supabase
    .from("divisions")
    .select("id, is_active")
    .eq("id", parsed.data.divisionId)
    .maybeSingle();

  if (!division || !division.is_active) {
    return { success: false, error: "Divisi tujuan tidak ditemukan atau nonaktif." };
  }

  const { error } = await supabase
    .from("members")
    .update({
      full_name: parsed.data.fullName,
      nim: parsed.data.nim,
      division_id: parsed.data.divisionId,
    })
    .eq("id", existing.id)
    .eq("status", "ACTIVE");

  if (error) {
    if (error.code === "23505") {
      return { success: false, error: `NIM "${parsed.data.nim}" sudah digunakan anggota lain.` };
    }
    return { success: false, error: `Gagal memperbarui anggota: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "UPDATE_MEMBER",
    tableName: "members",
    recordId: existing.id,
    oldData: {
      full_name: existing.full_name,
      nim: existing.nim,
      division_id: existing.division_id,
    },
    newData: {
      full_name: parsed.data.fullName,
      nim: parsed.data.nim,
      division_id: parsed.data.divisionId,
    },
    reason: "Perubahan data dasar anggota aktif",
  });

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/members");
  revalidatePath("/cash");
  return { success: true, message: `Data anggota "${parsed.data.fullName}" berhasil diperbarui.` };
}

export async function createMemberWaiverAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = createWaiverSchema.safeParse({
    memberId: formData.get("memberId"),
    feeType: formData.get("feeType"),
    reducedAmount: formData.get("reducedAmount"),
    effectiveFromMonth: formData.get("effectiveFromMonth"),
    reason: formData.get("reason"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data keringanan iuran tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();

  const { data: member } = await supabase
    .from("members")
    .select("id, full_name, status")
    .eq("id", parsed.data.memberId)
    .maybeSingle();

  if (!member) {
    return { success: false, error: "Anggota tidak ditemukan." };
  }

  if (member.status !== "ACTIVE") {
    return {
      success: false,
      error: "Keringanan iuran hanya dapat ditetapkan untuk anggota berstatus ACTIVE.",
    };
  }

  const { data, error } = await supabase
    .from("member_waivers")
    .insert({
      member_id: parsed.data.memberId,
      fee_type: parsed.data.feeType,
      reduced_amount: parsed.data.reducedAmount,
      effective_from_month: parsed.data.effectiveFromMonth,
      reason: parsed.data.reason,
      created_by: auth.session.id,
    })
    .select("id, member_id, fee_type, reduced_amount, effective_from_month, reason")
    .single();

  if (error || !data) {
    return { success: false, error: error?.message ?? "Gagal menyimpan keringanan iuran." };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "CREATE_MEMBER_WAIVER",
    tableName: "member_waivers",
    recordId: data.id,
    oldData: null,
    newData: {
      member_id: data.member_id,
      member_name: member.full_name,
      fee_type: data.fee_type,
      reduced_amount: data.reduced_amount,
      effective_from_month: data.effective_from_month,
    },
    reason: data.reason,
  });

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/members");
  revalidatePath("/cash");
  return {
    success: true,
    message: `Keringanan ${data.fee_type} (${formatRupiah(data.reduced_amount)} mulai bulan ${
      data.effective_from_month
    }) untuk "${member.full_name}" berhasil disimpan.`,
  };
}

export async function processMemberExitAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = processExitSchema.safeParse({
    memberId: formData.get("memberId"),
    exitMonth: formData.get("exitMonth"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input proses keluar tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_process_member_exit", {
    p_member_id: parsed.data.memberId,
    p_exit_month: parsed.data.exitMonth,
    p_actor_id: auth.session.id,
  });

  if (error) {
    return { success: false, error: error.message || "Gagal memproses anggota keluar." };
  }

  const result = data as { grand_total?: number } | null;
  const grandTotal = Number(result?.grand_total ?? 0);

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/members");
  revalidatePath("/cash");
  revalidatePath("/fines");
  revalidatePath("/danus");
  revalidatePath("/danus/plotting");
  revalidatePath("/reports");
  revalidatePath("/");
  return {
    success: true,
    message:
      grandTotal > 0
        ? `Anggota berhasil diproses keluar. Tagihan tunggal EXIT_SETTLEMENT sebesar ${formatRupiah(
            grandTotal
          )} telah diterbitkan.`
        : "Anggota berhasil diproses keluar tanpa sisa tagihan (Rp 0).",
  };
}

export async function adjustExitSettlementAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = adjustExitSettlementSchema.safeParse({
    settlementId: formData.get("settlementId"),
    mode: formData.get("mode"),
    adjustedAmount: formData.get("adjustedAmount"),
    reason: formData.get("reason"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input penyesuaian tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from("fines_and_settlements")
    .select("id, member_id, type, original_amount, adjusted_amount, paid_amount, status, notes")
    .eq("id", parsed.data.settlementId)
    .maybeSingle();

  if (!existing || existing.type !== "EXIT_SETTLEMENT") {
    return { success: false, error: "Tagihan EXIT_SETTLEMENT tidak ditemukan." };
  }

  if (existing.status !== "UNPAID" && existing.status !== "PARTIAL") {
    return {
      success: false,
      error: `Tagihan ini sudah berstatus ${existing.status} dan tidak dapat disesuaikan lagi.`,
    };
  }

  const paidAmount = Number(existing.paid_amount ?? 0);
  let newAdjusted = Number(existing.adjusted_amount ?? 0);
  let newStatus: "UNPAID" | "PARTIAL" | "PAID" | "WRITTEN_OFF" = existing.status;

  if (parsed.data.mode === "WRITE_OFF") {
    newAdjusted = paidAmount;
    newStatus = "WRITTEN_OFF";
  } else {
    const requested = Math.trunc(parsed.data.adjustedAmount);
    if (!Number.isSafeInteger(requested) || requested < paidAmount) {
      return {
        success: false,
        error: `Nominal penyesuaian tidak boleh lebih kecil dari jumlah yang sudah dibayar (${formatRupiah(
          paidAmount
        )}).`,
      };
    }
    newAdjusted = requested;
    if (newAdjusted === paidAmount) {
      newStatus = paidAmount > 0 ? "PAID" : "WRITTEN_OFF";
    } else if (paidAmount > 0) {
      newStatus = "PARTIAL";
    } else {
      newStatus = "UNPAID";
    }
  }

  const updatedNotes = `${existing.notes ?? ""} [${
    parsed.data.mode === "WRITE_OFF" ? "WRITE-OFF" : "PENYESUAIAN"
  } INTI: ${parsed.data.reason}]`.trim();

  const { error } = await supabase
    .from("fines_and_settlements")
    .update({
      adjusted_amount: newAdjusted,
      status: newStatus,
      notes: updatedNotes,
    })
    .eq("id", existing.id);

  if (error) {
    return { success: false, error: `Gagal memperbarui tagihan: ${error.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action:
      parsed.data.mode === "WRITE_OFF"
        ? "WRITE_OFF_EXIT_SETTLEMENT"
        : "ADJUST_EXIT_SETTLEMENT",
    tableName: "fines_and_settlements",
    recordId: existing.id,
    oldData: {
      adjusted_amount: Number(existing.adjusted_amount),
      paid_amount: paidAmount,
      status: existing.status,
    },
    newData: {
      adjusted_amount: newAdjusted,
      paid_amount: paidAmount,
      status: newStatus,
    },
    reason: parsed.data.reason,
  });

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/members");
  revalidatePath("/cash");
  return {
    success: true,
    message:
      parsed.data.mode === "WRITE_OFF"
        ? "Sisa tagihan EXIT_SETTLEMENT berhasil di-write-off."
        : `Tagihan EXIT_SETTLEMENT berhasil disesuaikan menjadi ${formatRupiah(newAdjusted)}.`,
  };
}
