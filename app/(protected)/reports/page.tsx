import { BarChart3 } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
import { formatWibDateTime } from "@/lib/format";
import {
  ReportsDashboard,
  type DanusSessionReportRow,
  type FineReportRow,
  type LedgerReportRow,
  type MemberDuesReportRow,
  type SettlementReportRow,
} from "@/components/ReportsDashboard";
import type { CashAccountRow, DivisionRabSummary, WalletGroup } from "@/lib/types";

export const dynamic = "force-dynamic";

const IMPOSSIBLE_UUID = "00000000-0000-0000-0000-000000000000";

export default async function ReportsPage() {
  const user = await requireAuth(["INTI", "DIVISI", "DANUS"]);
  const supabase = getSupabaseAdmin();

  const safeDivId = user.divisionId ?? IMPOSSIBLE_UUID;

  // 1) Cash accounts strictly scoped by role
  let accountsQuery = supabase
    .from("cash_accounts")
    .select(
      "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at, division:divisions(id, name)"
    )
    .eq("is_active", true)
    .order("name", { ascending: true });

  let visibleGroups: WalletGroup[];
  if (user.role === "INTI") {
    visibleGroups = ["INTI_WALLET", "DIVISI_WALLET", "DANUS_WALLET"];
  } else if (user.role === "DIVISI") {
    visibleGroups = ["DIVISI_WALLET"];
    accountsQuery = accountsQuery
      .eq("wallet_group", "DIVISI_WALLET")
      .eq("division_id", safeDivId);
  } else {
    visibleGroups = ["DANUS_WALLET"];
    accountsQuery = accountsQuery.eq("wallet_group", "DANUS_WALLET");
  }

  // 2) Role-scoped parallel queries
  const [
    accountsRes,
    settings,
    expensesRes,
    settlementsRes,
    membersRes,
    paymentsRes,
    danusSessionsRes,
    finesRes,
    divisionsRes,
    rabUsageRes,
  ] = await Promise.all([
    accountsQuery,
    getFeeSettingsConfig(),

    // Expenses & Transfers (INTI: all APPROVED; DIVISI: own division; DANUS: none)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("expenses_and_transfers")
            .select(
              "id, tx_type, division_id, amount, description, status, created_at, approved_at, division:divisions(id, name), source_account:cash_accounts!expenses_and_transfers_source_account_id_fkey(id, name), target_account:cash_accounts!expenses_and_transfers_target_account_id_fkey(id, name)"
            )
            .order("created_at", { ascending: false })
            .limit(500);
          if (user.role === "INTI") {
            q = q.eq("status", "APPROVED");
          } else {
            q = q.eq("division_id", safeDivId).neq("status", "VOIDED");
          }
          return q;
        })(),

    // Settlement batches (INTI: APPROVED for ledger; DIVISI: own division all statuses; DANUS: DANUS_WALLET all statuses)
    (() => {
      let q = supabase
        .from("settlement_batches")
        .select(
          "id, source_wallet, division_id, total_amount, admin_fee_deduction, net_received, method, status, created_at, verified_at, division:divisions(id, name), source_account:cash_accounts!settlement_batches_source_account_id_fkey(id, name), target_account:cash_accounts!settlement_batches_target_account_id_fkey(id, name)"
        )
        .order("created_at", { ascending: false })
        .limit(500);
      if (user.role === "INTI") {
        q = q.eq("status", "APPROVED");
      } else if (user.role === "DIVISI") {
        q = q.eq("source_wallet", "DIVISI_WALLET").eq("division_id", safeDivId);
      } else {
        q = q.eq("source_wallet", "DANUS_WALLET");
      }
      return q;
    })(),

    // Members (INTI & DIVISI only)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("members")
            .select("id, full_name, nim, division_id, status, division:divisions(id, name)")
            .order("full_name", { ascending: true });
          if (user.role === "DIVISI") {
            q = q.eq("division_id", safeDivId);
          }
          return q;
        })(),

    // Member payments non-voided (INTI & DIVISI only)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("member_payments")
          .select(
            "id, member_id, fee_type, period_month, amount, payment_method, status, created_at, cash_account:cash_accounts(id, name), member:members!inner(id, full_name, division_id)"
          )
          .neq("status", "VOIDED")
          .order("created_at", { ascending: false })
          .limit(2000),

    // Danus sessions (INTI & DANUS only)
    user.role === "DIVISI"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("danus_sessions")
          .select(
            "id, title, session_date, status, capital_source, capital_amount, capital_owner_name, total_gross_revenue, capital_reimbursed, capital_shortfall, closed_at"
          )
          .order("session_date", { ascending: false })
          .limit(200),

    // Fines & Receivables (INTI only; DANUS forbidden, DIVISI not in scope of /reports)
    user.role !== "INTI"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("fines_and_settlements")
          .select(
            "id, member_id, type, original_amount, adjusted_amount, paid_amount, status, notes, created_at, member:members(id, full_name, nim, division:divisions(id, name))"
          )
          .neq("status", "VOIDED")
          .order("created_at", { ascending: false })
          .limit(500),

    // Divisions for RAB summary (INTI & DIVISI only)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("divisions")
            .select("id, name, rab_budget, is_active")
            .eq("is_active", true)
            .order("name", { ascending: true });
          if (user.role === "DIVISI") {
            q = q.eq("id", safeDivId);
          }
          return q;
        })(),

    // RAB usage (INTI & DIVISI only)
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
  ]);

  const cashAccounts: CashAccountRow[] = (accountsRes.data ?? []).map((row) => ({
    ...row,
    current_balance: Number(row.current_balance ?? 0),
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
  }));

  // Build General Ledger / Cashflow rows
  const ledgerRows: LedgerReportRow[] = [];

  for (const tx of expensesRes.data ?? []) {
    const src = Array.isArray(tx.source_account)
      ? tx.source_account[0] ?? null
      : tx.source_account ?? null;
    const tgt = Array.isArray(tx.target_account)
      ? tx.target_account[0] ?? null
      : tx.target_account ?? null;
    const div = Array.isArray(tx.division) ? tx.division[0] ?? null : tx.division ?? null;

    const flow: LedgerReportRow["flow"] =
      tx.tx_type === "OPENING_BALANCE"
        ? "IN"
        : tx.tx_type === "INTERNAL_TRANSFER"
          ? "TRANSFER"
          : "OUT";

    ledgerRows.push({
      id: `exp-${tx.id}`,
      dateIso: tx.approved_at ?? tx.created_at,
      category: tx.tx_type,
      description: div?.name ? `[${div.name}] ${tx.description}` : tx.description,
      accountFlow:
        src && tgt
          ? `${src.name} → ${tgt.name}`
          : src
            ? `Dari ${src.name}`
            : tgt
              ? `Ke ${tgt.name}`
              : "-",
      amount: Number(tx.amount ?? 0),
      flow,
      status: tx.status,
    });
  }

  const settlementRows: SettlementReportRow[] = (settlementsRes.data ?? []).map((b) => {
    const div = Array.isArray(b.division) ? b.division[0] ?? null : b.division ?? null;
    const src = Array.isArray(b.source_account)
      ? b.source_account[0] ?? null
      : b.source_account ?? null;
    const tgt = Array.isArray(b.target_account)
      ? b.target_account[0] ?? null
      : b.target_account ?? null;

    return {
      id: b.id,
      dateIso: b.verified_at ?? b.created_at,
      sourceWallet: b.source_wallet,
      divisionName: div?.name ?? (b.source_wallet === "DANUS_WALLET" ? "Profit Danus" : "-"),
      sourceAccountName: src?.name ?? "-",
      targetAccountName: tgt?.name ?? "-",
      method: b.method,
      totalAmount: Number(b.total_amount ?? 0),
      adminFee: Number(b.admin_fee_deduction ?? 0),
      netReceived: Number(b.net_received ?? 0),
      status: b.status,
    };
  });

  if (user.role === "INTI") {
    for (const s of settlementRows) {
      ledgerRows.push({
        id: `set-${s.id}`,
        dateIso: s.dateIso,
        category: "SETTLEMENT_APPROVED",
        description: `Setoran ${s.divisionName} (${s.method === "CASH_EMERGENCY_INTI" ? "Tunai Darurat" : "Transfer Jago"})`,
        accountFlow: `${s.sourceAccountName} → ${s.targetAccountName}`,
        amount: s.netReceived,
        flow: "IN",
        status: s.status,
      });
    }
  } else if (user.role === "DIVISI") {
    // Include division's collected member payments & approved settlements in division cashflow
    for (const p of paymentsRes.data ?? []) {
      const m = Array.isArray(p.member) ? p.member[0] ?? null : p.member ?? null;
      if (!m || m.division_id !== safeDivId) continue;
      const acc = Array.isArray(p.cash_account)
        ? p.cash_account[0] ?? null
        : p.cash_account ?? null;
      ledgerRows.push({
        id: `pay-${p.id}`,
        dateIso: p.created_at,
        category: p.fee_type,
        description: `Iuran ${m.full_name}${p.period_month ? ` (Bln ${p.period_month})` : ""}`,
        accountFlow: acc?.name ? `Ke ${acc.name}` : p.payment_method,
        amount: Number(p.amount ?? 0),
        flow: "IN",
        status: p.status,
      });
    }
    for (const s of settlementRows) {
      if (s.status === "APPROVED") {
        ledgerRows.push({
          id: `set-${s.id}`,
          dateIso: s.dateIso,
          category: "SETORAN_KE_INTI",
          description: `Setoran ke Inti (${s.method})`,
          accountFlow: `${s.sourceAccountName} → ${s.targetAccountName}`,
          amount: s.totalAmount,
          flow: "OUT",
          status: s.status,
        });
      }
    }
  }

  ledgerRows.sort((a, b) => b.dateIso.localeCompare(a.dateIso));

  // Build Member 7-Month Dues Recap (INTI & DIVISI)
  const memberPaymentTotals = new Map<
    string,
    { kasPleno: number; kasDivisi: number; seragam: number; exitSettlement: number }
  >();

  for (const p of paymentsRes.data ?? []) {
    const m = Array.isArray(p.member) ? p.member[0] ?? null : p.member ?? null;
    if (user.role === "DIVISI" && m?.division_id !== safeDivId) continue;
    const entry = memberPaymentTotals.get(p.member_id) ?? {
      kasPleno: 0,
      kasDivisi: 0,
      seragam: 0,
      exitSettlement: 0,
    };
    const amt = Number(p.amount ?? 0);
    if (p.fee_type === "KAS_PLENO") entry.kasPleno += amt;
    else if (p.fee_type === "KAS_DIVISI") entry.kasDivisi += amt;
    else if (p.fee_type === "SERAGAM") entry.seragam += amt;
    else if (p.fee_type === "EXIT_SETTLEMENT") entry.exitSettlement += amt;
    memberPaymentTotals.set(p.member_id, entry);
  }

  const memberDuesRows: MemberDuesReportRow[] = (membersRes.data ?? []).map((m) => {
    const div = Array.isArray(m.division) ? m.division[0] ?? null : m.division ?? null;
    const totals = memberPaymentTotals.get(m.id) ?? {
      kasPleno: 0,
      kasDivisi: 0,
      seragam: 0,
      exitSettlement: 0,
    };
    return {
      id: m.id,
      fullName: m.full_name,
      nim: m.nim,
      divisionName: div?.name ?? "-",
      status: m.status,
      kasPleno: totals.kasPleno,
      kasDivisi: totals.kasDivisi,
      seragam: totals.seragam,
      exitSettlement: totals.exitSettlement,
      totalPaid:
        totals.kasPleno + totals.kasDivisi + totals.seragam + totals.exitSettlement,
    };
  });

  // Build Danus Session Recap (INTI & DANUS)
  const danusSessionRows: DanusSessionReportRow[] = (danusSessionsRes.data ?? []).map((s) => {
    const gross = Number(s.total_gross_revenue ?? 0);
    const reimbursed = Number(s.capital_reimbursed ?? 0);
    const shortfall = Number(s.capital_shortfall ?? 0);
    const capital = Number(s.capital_amount ?? 0);
    return {
      id: s.id,
      title: s.title,
      sessionDate: s.session_date,
      status: s.status,
      capitalSource: s.capital_source,
      capitalOwnerName: s.capital_owner_name,
      capitalAmount: capital,
      totalGrossRevenue: gross,
      capitalReimbursed: reimbursed,
      capitalShortfall: shortfall,
      netProfit: Math.max(0, gross - reimbursed),
    };
  });

  // Build Fines & Receivables Recap (INTI only)
  const fineRows: FineReportRow[] = (finesRes.data ?? []).map((f) => {
    const m = Array.isArray(f.member) ? f.member[0] ?? null : f.member ?? null;
    const div = m
      ? Array.isArray(m.division)
        ? m.division[0] ?? null
        : m.division ?? null
      : null;
    const original = Number(f.original_amount ?? 0);
    const adjusted = Number(f.adjusted_amount ?? 0);
    const paid = Number(f.paid_amount ?? 0);
    return {
      id: f.id,
      memberName: m?.full_name ?? "-",
      nim: m?.nim ?? "-",
      divisionName: div?.name ?? "-",
      type: f.type,
      originalAmount: original,
      adjustedAmount: adjusted,
      paidAmount: paid,
      remainingAmount:
        f.status === "WRITTEN_OFF" || f.status === "PAID"
          ? 0
          : Math.max(0, adjusted - paid),
      status: f.status,
      notes: f.notes ?? "-",
      createdAt: f.created_at,
    };
  });

  // Build Division RAB Summary (INTI & DIVISI)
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

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white no-print">
          <BarChart3 className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Laporan Keuangan &amp; Ekspor
          </h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? `Rekap menyeluruh periode ${settings.periodMonths} bulan (3 dompet terpisah, buku kas umum, iuran, Danus, denda & realisasi RAB).`
              : user.role === "DIVISI"
                ? `Laporan keuangan khusus Divisi ${user.divisionName ?? ""} (arus kas divisi, rekap iuran ${settings.periodMonths} bulan, setoran & pagu RAB).`
                : "Laporan khusus DANUS_WALLET, rekap sesi Danus, pengembalian modal & setoran profit ke Inti."}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Dicetak oleh {user.fullName} ({user.role}
            {user.divisionName ? ` - ${user.divisionName}` : ""}) ·{" "}
            {formatWibDateTime(new Date())}
          </p>
        </div>
      </div>

      <ReportsDashboard
        userRole={user.role}
        divisionName={user.divisionName}
        periodMonths={settings.periodMonths}
        visibleGroups={visibleGroups}
        cashAccounts={cashAccounts}
        ledgerRows={ledgerRows}
        settlementRows={settlementRows}
        memberDuesRows={memberDuesRows}
        danusSessionRows={danusSessionRows}
        fineRows={fineRows}
        rabSummaries={rabSummaries}
      />
    </div>
  );
}
