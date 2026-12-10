import { FileSpreadsheet } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { ExpensesManager } from "@/components/ExpensesManager";
import type {
  CashAccountRow,
  DivisionRabSummary,
  ExpenseAndTransferRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ExpensesPage() {
  const user = await requireAuth(["INTI", "DIVISI", "DANUS"]);
  const supabase = getSupabaseAdmin();

  let txQuery = supabase
    .from("expenses_and_transfers")
    .select(
      "id, tx_type, division_id, source_account_id, target_account_id, amount, description, receipt_image_path, status, requested_by, approved_by, approved_at, void_reason, created_at, division:divisions(id, name), source_account:cash_accounts!expenses_and_transfers_source_account_id_fkey(id, name, wallet_group), target_account:cash_accounts!expenses_and_transfers_target_account_id_fkey(id, name, wallet_group), requester:users!expenses_and_transfers_requested_by_fkey(id, full_name), approver:users!expenses_and_transfers_approved_by_fkey(id, full_name)"
    )
    .order("created_at", { ascending: false })
    .limit(150);

  if (user.role === "DIVISI") {
    txQuery = txQuery
      .eq("division_id", user.divisionId ?? "00000000-0000-0000-0000-000000000000")
      .in("tx_type", ["RAB_EXPENSE", "REIMBURSE_REQUEST"]);
  } else if (user.role === "DANUS") {
    txQuery = txQuery.eq("tx_type", "DANUS_CAPITAL_SHORTFALL");
  } else {
    // INTI sees RAB, Reimburse, Internal Transfer, and Danus Capital Shortfall
    txQuery = txQuery.in("tx_type", [
      "RAB_EXPENSE",
      "REIMBURSE_REQUEST",
      "INTERNAL_TRANSFER",
      "DANUS_CAPITAL_SHORTFALL",
    ]);
  }

  let divisionsQuery = supabase
    .from("divisions")
    .select("id, name, rab_budget, is_active")
    .eq("is_active", true)
    .order("name", { ascending: true });

  if (user.role === "DIVISI") {
    divisionsQuery = divisionsQuery.eq(
      "id",
      user.divisionId ?? "00000000-0000-0000-0000-000000000000"
    );
  }

  const [txRes, divisionsRes, rabUsageRes, accountsRes] = await Promise.all([
    txQuery,
    user.role === "DANUS" ? Promise.resolve({ data: [], error: null }) : divisionsQuery,
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("expenses_and_transfers")
          .select("division_id, amount, status")
          .in("tx_type", ["RAB_EXPENSE", "REIMBURSE_REQUEST"])
          .in("status", ["PENDING", "APPROVED"]),
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("cash_accounts")
          .select(
            "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at"
          )
          .eq("is_active", true)
          .order("wallet_group", { ascending: true })
          .order("name", { ascending: true }),
  ]);

  const approvedMap = new Map<string, number>();
  const pendingMap = new Map<string, number>();
  for (const row of rabUsageRes.data ?? []) {
    if (!row.division_id) continue;
    const amt = Number(row.amount ?? 0);
    if (row.status === "APPROVED") {
      approvedMap.set(row.division_id, (approvedMap.get(row.division_id) ?? 0) + amt);
    } else if (row.status === "PENDING") {
      pendingMap.set(row.division_id, (pendingMap.get(row.division_id) ?? 0) + amt);
    }
  }

  const rabSummaries: DivisionRabSummary[] = (divisionsRes.data ?? []).map((d) => {
    const budget = Number(d.rab_budget ?? 0);
    const usedApproved = approvedMap.get(d.id) ?? 0;
    const usedPending = pendingMap.get(d.id) ?? 0;
    return {
      id: d.id,
      name: d.name,
      rab_budget: budget,
      used_approved: usedApproved,
      used_pending: usedPending,
      remaining_rab: Math.max(0, budget - usedApproved - usedPending),
    };
  });

  const transactions: ExpenseAndTransferRow[] = (txRes.data ?? []).map((t) => ({
    ...t,
    amount: Number(t.amount ?? 0),
    division: Array.isArray(t.division) ? t.division[0] ?? null : t.division ?? null,
    source_account: Array.isArray(t.source_account)
      ? t.source_account[0] ?? null
      : t.source_account ?? null,
    target_account: Array.isArray(t.target_account)
      ? t.target_account[0] ?? null
      : t.target_account ?? null,
    requester: Array.isArray(t.requester) ? t.requester[0] ?? null : t.requester ?? null,
    approver: Array.isArray(t.approver) ? t.approver[0] ?? null : t.approver ?? null,
  }));

  const cashAccounts: CashAccountRow[] = (accountsRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
          <FileSpreadsheet className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {user.role === "DANUS"
              ? "Catatan Selisih Modal Danus"
              : "Pengeluaran RAB, Reimburse & Pindah Buku"}
          </h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? "Pantau sisa pagu RAB per divisi, verifikasi pengajuan struk privat (Signed URL 10 menit), dan lakukan pindah buku antar-akun kas."
              : user.role === "DIVISI"
                ? `Pantau sisa pagu RAB Divisi ${user.divisionName ?? ""} dan ajukan pengeluaran/reimburse dengan foto struk terkompresi (< 200 KB).`
                : "Daftar catatan kekurangan/selisih modal sesi Danus (DANUS_CAPITAL_SHORTFALL) — mode baca."}
          </p>
        </div>
      </div>

      {txRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data pengeluaran: {txRes.error.message}
        </div>
      )}

      <ExpensesManager
        userRole={user.role}
        userDivisionId={user.divisionId}
        rabSummaries={rabSummaries}
        transactions={transactions}
        cashAccounts={cashAccounts}
      />
    </div>
  );
}
