import { FileSpreadsheet } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { ExpensesManager } from "@/components/ExpensesManager";
import type {
  CashAccountRow,
  DivisionRabSummary,
  ExpenseAndTransferRow,
  ExpenseBatchItemRow,
  ExpenseBatchRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const IMPOSSIBLE_UUID = "00000000-0000-0000-0000-000000000000";

export default async function ExpensesPage() {
  const user = await requireAuth(["INTI", "DIVISI", "DANUS"]);
  const supabase = getSupabaseAdmin();
  const safeDivId = user.divisionId ?? IMPOSSIBLE_UUID;

  // Legacy expenses_and_transfers query (DANUS locked to DANUS_CAPITAL_SHORTFALL read-only;
  // INTI & DIVISI keep access to legacy RAB/Reimburse history & INTI INTERNAL_TRANSFER)
  let txQuery = supabase
    .from("expenses_and_transfers")
    .select(
      "id, tx_type, division_id, source_account_id, target_account_id, amount, description, receipt_image_path, status, requested_by, approved_by, approved_at, void_reason, created_at, division:divisions(id, name), source_account:cash_accounts!expenses_and_transfers_source_account_id_fkey(id, name, wallet_group), target_account:cash_accounts!expenses_and_transfers_target_account_id_fkey(id, name, wallet_group), requester:users!expenses_and_transfers_requested_by_fkey(id, full_name), approver:users!expenses_and_transfers_approved_by_fkey(id, full_name)"
    )
    .order("created_at", { ascending: false })
    .limit(150);

  if (user.role === "DIVISI") {
    txQuery = txQuery
      .eq("division_id", safeDivId)
      .in("tx_type", ["RAB_EXPENSE", "REIMBURSE_REQUEST"]);
  } else if (user.role === "DANUS") {
    txQuery = txQuery.eq("tx_type", "DANUS_CAPITAL_SHORTFALL");
  } else {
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
    divisionsQuery = divisionsQuery.eq("id", safeDivId);
  }

  let batchesQuery = supabase
    .from("expense_batches")
    .select(
      "id, division_id, submitted_by, title, expense_type, payee_name, status, requested_total, approved_total, source_account_id, override_budget_note, approved_by, approved_at, created_at, division:divisions(id, name), source_account:cash_accounts!expense_batches_source_account_id_fkey(id, name, wallet_group), submitter:users!expense_batches_submitted_by_fkey(id, full_name), approver:users!expense_batches_approved_by_fkey(id, full_name), items:expense_batch_items(id, batch_id, item_name, description, expense_date, amount, receipt_url, status, rejection_reason, reviewed_by, reviewed_at, created_at)"
    )
    .order("created_at", { ascending: false })
    .limit(150);

  if (user.role === "DIVISI") {
    batchesQuery = batchesQuery.eq("division_id", safeDivId);
  }

  const [txRes, divisionsRes, legacyRabUsageRes, batchesRes, batchItemsUsageRes, accountsRes] =
    await Promise.all([
      txQuery,
      user.role === "DANUS" ? Promise.resolve({ data: [], error: null }) : divisionsQuery,
      user.role === "DANUS"
        ? Promise.resolve({ data: [], error: null })
        : (() => {
            let q = supabase
              .from("expenses_and_transfers")
              .select("division_id, amount, status")
              .in("tx_type", ["RAB_EXPENSE", "REIMBURSE_REQUEST"])
              .in("status", ["PENDING", "APPROVED"]);
            if (user.role === "DIVISI") {
              q = q.eq("division_id", safeDivId);
            }
            return q;
          })(),
      user.role === "DANUS" ? Promise.resolve({ data: [], error: null }) : batchesQuery,
      user.role === "DANUS"
        ? Promise.resolve({ data: [], error: null })
        : (() => {
            let q = supabase
              .from("expense_batch_items")
              .select("amount, status, batch:expense_batches!inner(division_id, status)")
              .in("status", ["PENDING", "APPROVED"]);
            if (user.role === "DIVISI") {
              q = q.eq("batch.division_id", safeDivId);
            }
            return q;
          })(),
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

  // 1) Akumulasi legacy expenses_and_transfers
  for (const row of legacyRabUsageRes.data ?? []) {
    if (!row.division_id) continue;
    const amt = Number(row.amount ?? 0);
    if (row.status === "APPROVED") {
      approvedMap.set(row.division_id, (approvedMap.get(row.division_id) ?? 0) + amt);
    } else if (row.status === "PENDING") {
      pendingMap.set(row.division_id, (pendingMap.get(row.division_id) ?? 0) + amt);
    }
  }

  // 2) Akumulasi item paket baru Fase 6 (tanpa double counting)
  for (const row of batchItemsUsageRes.data ?? []) {
    const batchObj = Array.isArray(row.batch) ? row.batch[0] ?? null : row.batch ?? null;
    const divId = batchObj?.division_id;
    if (!divId) continue;
    const amt = Number(row.amount ?? 0);
    if (row.status === "APPROVED") {
      approvedMap.set(divId, (approvedMap.get(divId) ?? 0) + amt);
    } else if (row.status === "PENDING" && batchObj?.status === "PENDING") {
      pendingMap.set(divId, (pendingMap.get(divId) ?? 0) + amt);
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

  const expenseBatches: ExpenseBatchRow[] = (batchesRes.data ?? []).map((b) => {
    const rawItems = Array.isArray(b.items) ? b.items : [];
    const items: ExpenseBatchItemRow[] = rawItems
      .map((it) => ({
        ...it,
        amount: Number(it.amount ?? 0),
      }))
      .sort((a, c) => a.created_at.localeCompare(c.created_at));

    return {
      ...b,
      requested_total: Number(b.requested_total ?? 0),
      approved_total: Number(b.approved_total ?? 0),
      division: Array.isArray(b.division) ? b.division[0] ?? null : b.division ?? null,
      source_account: Array.isArray(b.source_account)
        ? b.source_account[0] ?? null
        : b.source_account ?? null,
      submitter: Array.isArray(b.submitter) ? b.submitter[0] ?? null : b.submitter ?? null,
      approver: Array.isArray(b.approver) ? b.approver[0] ?? null : b.approver ?? null,
      items,
    };
  });

  const cashAccounts: CashAccountRow[] = (accountsRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const loadError = txRes.error?.message ?? batchesRes.error?.message ?? null;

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
              : "Pengeluaran RAB, Paket Reimburse & Audit Parsial"}
          </h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? "Pantau serapan pagu RAB 3-warna per divisi, audit parsial paket nota item-by-item, dan lakukan pindah buku antar-akun kas."
              : user.role === "DIVISI"
                ? `Pantau serapan pagu RAB Divisi ${user.divisionName ?? ""} dan ajukan paket pengeluaran/reimburse multi-item dengan AI Autofill Nota.`
                : "Daftar catatan kekurangan/selisih modal sesi Danus (DANUS_CAPITAL_SHORTFALL) — mode baca."}
          </p>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data pengeluaran: {loadError}
          {batchesRes.error && (
            <p className="mt-1 text-xs">
              Pastikan migrasi <code>supabase/schema_fase6.sql</code> sudah dijalankan di Supabase SQL Editor.
            </p>
          )}
        </div>
      )}

      <ExpensesManager
        userRole={user.role}
        userDivisionId={user.divisionId}
        rabSummaries={rabSummaries}
        expenseBatches={expenseBatches}
        transactions={transactions}
        cashAccounts={cashAccounts}
      />
    </div>
  );
}
