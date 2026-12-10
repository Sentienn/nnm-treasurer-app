"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { formatRupiah } from "@/lib/format";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

const createAccountSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Nama akun kas minimal 2 karakter.")
      .max(100, "Nama akun kas maksimal 100 karakter."),
    walletGroup: z.enum(["INTI_WALLET", "DIVISI_WALLET", "DANUS_WALLET"]),
    accountType: z.enum(["BANK", "EWALLET", "CASH"]),
    divisionId: z.string().trim().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.walletGroup === "DIVISI_WALLET" && !val.divisionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Divisi wajib dipilih untuk akun DIVISI_WALLET.",
        path: ["divisionId"],
      });
    }
    if (val.walletGroup !== "DIVISI_WALLET" && val.divisionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Divisi tidak boleh diisi untuk INTI_WALLET atau DANUS_WALLET.",
        path: ["divisionId"],
      });
    }
  });

const openingBalanceSchema = z.object({
  accountId: z.string().uuid("Akun kas tidak valid."),
  amount: z
    .string()
    .trim()
    .regex(/^\d+$/, "Nominal saldo awal harus berupa bilangan bulat Rupiah.")
    .transform((v) => Number(v))
    .refine((n) => Number.isSafeInteger(n) && n > 0, "Nominal saldo awal harus lebih dari Rp 0."),
  description: z
    .string()
    .trim()
    .min(3, "Keterangan saldo awal minimal 3 karakter.")
    .max(250, "Keterangan maksimal 250 karakter."),
});

export async function createCashAccountAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const walletGroup = String(formData.get("walletGroup") ?? "");
  const rawDivisionId = String(formData.get("divisionId") ?? "").trim();

  const parsed = createAccountSchema.safeParse({
    name: formData.get("name"),
    walletGroup,
    accountType: formData.get("accountType"),
    divisionId: walletGroup === "DIVISI_WALLET" ? rawDivisionId || undefined : undefined,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Data akun kas tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();

  if (parsed.data.walletGroup === "DIVISI_WALLET" && parsed.data.divisionId) {
    const { data: division } = await supabase
      .from("divisions")
      .select("id, is_active")
      .eq("id", parsed.data.divisionId)
      .maybeSingle();

    if (!division || !division.is_active) {
      return { success: false, error: "Divisi yang dipilih tidak ditemukan atau sudah nonaktif." };
    }
  }

  const { data, error } = await supabase
    .from("cash_accounts")
    .insert({
      name: parsed.data.name,
      wallet_group: parsed.data.walletGroup,
      account_type: parsed.data.accountType,
      division_id: parsed.data.walletGroup === "DIVISI_WALLET" ? parsed.data.divisionId : null,
      current_balance: 0,
      is_active: true,
    })
    .select("id, name, wallet_group, account_type, division_id, current_balance, is_active")
    .single();

  if (error || !data) {
    return { success: false, error: error?.message ?? "Gagal menambahkan akun kas." };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "CREATE_CASH_ACCOUNT",
    tableName: "cash_accounts",
    recordId: data.id,
    oldData: null,
    newData: {
      name: data.name,
      wallet_group: data.wallet_group,
      account_type: data.account_type,
      division_id: data.division_id,
      current_balance: 0,
    },
    reason: "Pembuatan master akun kas baru",
  });

  revalidatePath("/accounts");
  revalidatePath("/");
  return { success: true, message: `Akun kas "${data.name}" berhasil ditambahkan.` };
}

export async function deactivateCashAccountAction(accountId: string): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const supabase = getSupabaseAdmin();
  const { data: account, error: fetchError } = await supabase
    .from("cash_accounts")
    .select("id, name, wallet_group, current_balance, is_active")
    .eq("id", accountId)
    .maybeSingle();

  if (fetchError || !account) {
    return { success: false, error: "Akun kas tidak ditemukan." };
  }

  if (!account.is_active) {
    return { success: true, message: "Akun kas ini sudah dalam status nonaktif." };
  }

  const currentBalance = Number(account.current_balance ?? 0);
  if (currentBalance !== 0) {
    return {
      success: false,
      error: `Akun "${account.name}" tidak dapat dinonaktifkan karena saldo masih ${formatRupiah(
        currentBalance
      )}. Saldo akun harus Rp 0 (pindah buku / selesaikan saldo terlebih dahulu).`,
    };
  }

  const { error: updateError } = await supabase
    .from("cash_accounts")
    .update({ is_active: false })
    .eq("id", accountId)
    .eq("current_balance", 0);

  if (updateError) {
    return { success: false, error: `Gagal menonaktifkan akun kas: ${updateError.message}` };
  }

  await writeAuditLog({
    actorUserId: auth.session.id,
    action: "DEACTIVATE_CASH_ACCOUNT",
    tableName: "cash_accounts",
    recordId: accountId,
    oldData: { is_active: true, current_balance: currentBalance, name: account.name },
    newData: { is_active: false, current_balance: currentBalance, name: account.name },
    reason: "Penonaktifan akun kas dengan saldo Rp 0",
  });

  revalidatePath("/accounts");
  revalidatePath("/");
  return { success: true, message: `Akun kas "${account.name}" berhasil dinonaktifkan.` };
}

export async function recordOpeningBalanceAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const auth = await requireActionAuth(["INTI"]);
  if (auth.error || !auth.session) {
    return { success: false, error: auth.error ?? "Akses ditolak." };
  }

  const parsed = openingBalanceSchema.safeParse({
    accountId: formData.get("accountId"),
    amount: formData.get("amount"),
    description: formData.get("description"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input saldo awal tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_record_opening_balance", {
    p_account_id: parsed.data.accountId,
    p_amount: parsed.data.amount,
    p_description: parsed.data.description,
    p_actor_id: auth.session.id,
  });

  if (error) {
    const rawMsg = error.message || "Gagal mencatat saldo awal.";
    if (rawMsg.includes("OPENING_BALANCE_EXISTS") || error.code === "23505") {
      return {
        success: false,
        error: "Akun kas ini sudah pernah diberi jurnal saldo awal (OPENING_BALANCE).",
      };
    }
    return { success: false, error: rawMsg };
  }

  const result = data as { new_balance?: number } | null;

  revalidatePath("/accounts");
  revalidatePath("/");
  return {
    success: true,
    message: `Saldo awal ${formatRupiah(parsed.data.amount)} berhasil dicatat (saldo kini: ${formatRupiah(
      result?.new_balance ?? parsed.data.amount
    )}).`,
  };
}
