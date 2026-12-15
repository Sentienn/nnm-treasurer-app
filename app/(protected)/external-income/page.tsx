import { HandCoins } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { ExternalIncomeManager } from "@/components/ExternalIncomeManager";
import type { CashAccountRow, ExternalIncomeRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ExternalIncomePage() {
  const user = await requireAuth(["INTI", "DIVISI"]);
  const supabase = getSupabaseAdmin();

  let incomesQuery = supabase
    .from("external_incomes")
    .select(
      "id, source_name, category, amount, income_date, notes, receipt_image_path, division_id, target_account_id, status, submitted_by, verified_by, verified_at, rejection_reason, created_at, division:divisions(id, name), target_account:cash_accounts!external_incomes_target_account_id_fkey(id, name, wallet_group), submitter:users!external_incomes_submitted_by_fkey(id, full_name, role), verifier:users!external_incomes_verified_by_fkey(id, full_name)"
    )
    .order("created_at", { ascending: false })
    .limit(150);

  let accountsQuery = supabase
    .from("cash_accounts")
    .select(
      "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at"
    )
    .eq("is_active", true)
    .order("wallet_group", { ascending: true })
    .order("name", { ascending: true });

  if (user.role === "DIVISI") {
    incomesQuery = incomesQuery.eq(
      "division_id",
      user.divisionId ?? "00000000-0000-0000-0000-000000000000"
    );
    accountsQuery = accountsQuery.eq("wallet_group", "INTI_WALLET");
  }

  const [incomesRes, accountsRes] = await Promise.all([incomesQuery, accountsQuery]);

  const incomes: ExternalIncomeRow[] = (incomesRes.data ?? []).map((row) => ({
    ...row,
    amount: Number(row.amount ?? 0),
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
    target_account: Array.isArray(row.target_account)
      ? row.target_account[0] ?? null
      : row.target_account ?? null,
    submitter: Array.isArray(row.submitter) ? row.submitter[0] ?? null : row.submitter ?? null,
    verifier: Array.isArray(row.verifier) ? row.verifier[0] ?? null : row.verifier ?? null,
  }));

  const targetAccounts: CashAccountRow[] = (accountsRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
          <HandCoins className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pemasukan Eksternal</h1>
          <p className="text-sm text-slate-600">
            Catat dana dari luar kepanitiaan (dana kampus, sponsor, donasi) dengan bukti transaksi
            terkompresi (&lt; 200 KB).
          </p>
        </div>
      </div>

      {incomesRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data pemasukan eksternal: {incomesRes.error.message}
        </div>
      )}

      <ExternalIncomeManager
        userRole={user.role}
        userDivisionName={user.divisionName}
        incomes={incomes}
        targetAccounts={targetAccounts}
      />
    </div>
  );
}
