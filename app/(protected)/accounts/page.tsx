import { Landmark } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { AccountsManager } from "@/components/AccountsManager";
import type { CashAccountRow, DivisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function AccountsPage() {
  await requireAuth(["INTI"]);
  const supabase = getSupabaseAdmin();

  const [accountsRes, divisionsRes, openingRes] = await Promise.all([
    supabase
      .from("cash_accounts")
      .select(
        "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at, division:divisions(id, name)"
      )
      .order("is_active", { ascending: false })
      .order("name", { ascending: true }),
    supabase
      .from("divisions")
      .select("id, name, rab_budget, is_active, created_at")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("expenses_and_transfers")
      .select("target_account_id")
      .eq("tx_type", "OPENING_BALANCE")
      .eq("status", "APPROVED"),
  ]);

  const openingAccountIds = new Set(
    (openingRes.data ?? [])
      .map((row) => row.target_account_id)
      .filter((id): id is string => Boolean(id))
  );

  const accounts: CashAccountRow[] = (accountsRes.data ?? []).map((row) => ({
    ...row,
    current_balance: Number(row.current_balance ?? 0),
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
    has_opening_balance: openingAccountIds.has(row.id),
  }));

  const activeDivisions: DivisionRow[] = (divisionsRes.data ?? []).map((row) => ({
    ...row,
    rab_budget: Number(row.rab_budget ?? 0),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
          <Landmark className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Master Akun Kas</h1>
          <p className="text-sm text-slate-600">
            Kelola akun dompet terpisah, catat saldo awal via jurnal atomik{" "}
            <span className="font-mono font-medium">OPENING_BALANCE</span>, dan nonaktifkan akun bersaldo Rp 0.
          </p>
        </div>
      </div>

      {accountsRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat akun kas: {accountsRes.error.message}
        </div>
      )}

      <AccountsManager accounts={accounts} activeDivisions={activeDivisions} />
    </div>
  );
}
