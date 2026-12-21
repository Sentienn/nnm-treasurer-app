import { BarChart3 } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
import { getCachedDivisions, getCachedMembers } from "@/lib/reference-cache";
import { getEffectiveFeeNominal } from "@/lib/fees";
import { formatWibDateTime } from "@/lib/format";
import {
  calculateReportBalances,
  isEligibleFineForReport,
  toWibMonthKey,
  type CashflowEntry,
} from "@/lib/reports-calculator";
import {
  ReportsDashboard,
  type DanusSessionReportRow,
  type FineReportRow,
  type MemberDuesReportRow,
  type SettlementReportRow,
} from "@/components/ReportsDashboard";
import type { CashAccountRow, DivisionRabSummary, MemberWaiverRow, WalletGroup } from "@/lib/types";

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

  // 2) All Supabase queries executed in parallel via Promise.all
  const [
    accountsRes,
    settings,
    expensesRes,
    expenseBatchesRes,
    expenseBatchItemsRes,
    externalIncomesRes,
    settlementsRes,
    allMembers,
    paymentsRes,
    waiversRes,
    danusSessionsRes,
    finesRes,
    allDivisions,
    rabUsageRes,
  ] = await Promise.all([
    accountsQuery,
    getFeeSettingsConfig(),

    // Legacy RAB & Reimburse Expenses (exclude OPENING_BALANCE & INTERNAL_TRANSFER from cashflow)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("expenses_and_transfers")
            .select(
              "id, tx_type, division_id, amount, description, status, created_at, approved_at, division:divisions(id, name), source_account:cash_accounts!expenses_and_transfers_source_account_id_fkey(id, name)"
            )
            .in("tx_type", ["RAB_EXPENSE", "REIMBURSE_REQUEST"])
            .eq("status", "APPROVED")
            .order("created_at", { ascending: false })
            .limit(500);
          if (user.role === "DIVISI") {
            q = q.eq("division_id", safeDivId);
          }
          return q;
        })(),

    // Fase 6 Multi-Item Expense Batches (APPROVED & PARTIAL_APPROVED)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("expense_batches")
            .select(
              "id, division_id, title, expense_type, payee_name, status, requested_total, approved_total, created_at, approved_at, division:divisions(id, name), source_account:cash_accounts!expense_batches_source_account_id_fkey(id, name)"
            )
            .in("status", ["APPROVED", "PARTIAL_APPROVED"])
            .order("created_at", { ascending: false })
            .limit(500);
          if (user.role === "DIVISI") {
            q = q.eq("division_id", safeDivId);
          }
          return q;
        })(),

    // Fase 6 Expense Batch Items for RAB realization (INTI & DIVISI only)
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

    // External Incomes: APPROVED (for Cash In) + PENDING (for Dana Tertahan di Divisi)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("external_incomes")
            .select(
              "id, source_name, category, amount, income_date, notes, division_id, status, created_at, verified_at, division:divisions(id, name), target_account:cash_accounts!external_incomes_target_account_id_fkey(id, name)"
            )
            .in("status", ["APPROVED", "PENDING"])
            .order("created_at", { ascending: false })
            .limit(500);
          if (user.role === "DIVISI") {
            q = q.eq("division_id", safeDivId);
          }
          return q;
        })(),

    // Settlement batches:
    // INTI: APPROVED only (used ONLY for DANUS_WALLET Cash In & admin_fee Cash Out -> anti-double counting!)
    // DIVISI: own division all statuses; DANUS: DANUS_WALLET all statuses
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

    // Members (INTI & DIVISI only — cached reference master)
    user.role === "DANUS" ? Promise.resolve([]) : getCachedMembers(),

    // Member payments non-voided (INTI & DIVISI; scoped at DB level for DIVISI)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("member_payments")
            .select(
              "id, member_id, fee_type, period_month, amount, payment_method, status, is_historical, created_at, cash_account:cash_accounts(id, name), member:members!inner(id, full_name, division_id, division:divisions(id, name))"
            )
            .neq("status", "VOIDED")
            .order("created_at", { ascending: false })
            .limit(5000);
          if (user.role === "DIVISI") {
            q = q.eq("member.division_id", safeDivId);
          }
          return q;
        })(),

    // Member waivers (INTI & DIVISI; scoped at DB level for DIVISI)
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("member_waivers")
            .select(
              "id, member_id, fee_type, reduced_amount, effective_from_month, reason, created_by, created_at, member:members!inner(division_id)"
            );
          if (user.role === "DIVISI") {
            q = q.eq("member.division_id", safeDivId);
          }
          return q;
        })(),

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

    // Fines & Receivables (INTI only; DANUS forbidden)
    // Fase 7 sync: strictly APPROVED & fund_destination = 'INTI' (excludes PENDING_APPROVAL, REJECTED, DIVISION_INTERNAL)
    user.role !== "INTI"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("fines_and_settlements")
          .select(
            "id, member_id, type, target_type, target_division_id, fund_destination, approval_status, original_amount, adjusted_amount, paid_amount, status, notes, reason, created_at, member:members(id, full_name, nim, division:divisions(id, name)), target_division:divisions!fines_and_settlements_target_division_id_fkey(id, name), cash_account:cash_accounts(id, name)"
          )
          .neq("status", "VOIDED")
          .eq("approval_status", "APPROVED")
          .eq("fund_destination", "INTI")
          .order("created_at", { ascending: false })
          .limit(500),

    // Active Divisions for RAB summary, KAS_DIVISI rates, and Division filter (cached reference master)
    user.role === "DANUS" ? Promise.resolve([]) : getCachedDivisions(),

    // Legacy RAB usage (INTI & DIVISI only)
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

  const rawPayments = paymentsRes.data ?? [];
  const rawExternalIncomes = externalIncomesRes.data ?? [];

  // ---------------------------------------------------------------------------
  // 1) PEMISAHAN SALDO (ANTI-DOUBLE COUNTING)
  // ---------------------------------------------------------------------------
  const unsettledPayments = rawPayments
    .filter((p) => p.status === "COLLECTED_DIVISI" || p.status === "SUBMITTED_TO_INTI")
    .map((p) => ({
      amount: Number(p.amount ?? 0),
      status: p.status,
      is_historical: p.is_historical,
    }));

  const pendingDivisionExternalIncomes = rawExternalIncomes
    .filter((inc) => inc.status === "PENDING" && inc.division_id !== null)
    .map((inc) => ({
      amount: Number(inc.amount ?? 0),
      status: inc.status,
    }));

  const balanceSummary = calculateReportBalances({
    cashAccounts,
    unsettledPayments,
    pendingDivisionExternalIncomes,
  });

  // ---------------------------------------------------------------------------
  // 2) TABEL MUTASI ARUS KAS KRONOLOGIS (CASH IN / CASH OUT — ANTI-DOUBLE COUNTING)
  // ---------------------------------------------------------------------------
  const cashflowEntries: CashflowEntry[] = [];

  // A. Cash In: Iuran Anggota & Denda PAID (via member_payments)
  //    - INTI: hanya yang sudah VERIFIED_INTI & non-historical (bukan setoran /settlements DIVISI lagi!)
  //    - DIVISI: transaksi non-historical milik divisinya
  for (const p of rawPayments) {
    if (p.is_historical) continue;
    if (user.role === "INTI" && p.status !== "VERIFIED_INTI") continue;

    const m = Array.isArray(p.member) ? p.member[0] ?? null : p.member ?? null;
    if (user.role === "DIVISI" && m?.division_id !== safeDivId) continue;

    const mDiv = m
      ? Array.isArray(m.division)
        ? m.division[0] ?? null
        : m.division ?? null
      : null;
    const acc = Array.isArray(p.cash_account)
      ? p.cash_account[0] ?? null
      : p.cash_account ?? null;

    const isFineOrExit = p.fee_type === "FINE" || p.fee_type === "EXIT_SETTLEMENT";
    const source: CashflowEntry["source"] =
      p.fee_type === "KAS_PLENO"
        ? "KAS_PLENO"
        : p.fee_type === "KAS_DIVISI"
          ? "KAS_DIVISI"
          : p.fee_type === "SERAGAM"
            ? "SERAGAM"
            : "DENDA_PAID";

    const categoryLabel =
      p.fee_type === "KAS_PLENO"
        ? "Kas Pleno"
        : p.fee_type === "KAS_DIVISI"
          ? "Kas Divisi"
          : p.fee_type === "SERAGAM"
            ? "Seragam"
            : p.fee_type === "EXIT_SETTLEMENT"
              ? "Exit Settlement (Lunas)"
              : "Denda (Lunas)";

    const description = isFineOrExit
      ? `${categoryLabel} — ${m?.full_name ?? "Anggota"}`
      : `${categoryLabel} — ${m?.full_name ?? "Anggota"}${
          p.period_month ? ` (Bln ${p.period_month})` : ""
        }`;

    cashflowEntries.push({
      id: `pay-${p.id}`,
      dateIso: p.created_at,
      monthKey: toWibMonthKey(p.created_at),
      flow: "IN",
      source,
      scope: "CENTRAL",
      categoryLabel,
      description,
      divisionId: m?.division_id ?? null,
      divisionName: mDiv?.name ?? "Pusat (Inti)",
      accountFlow: acc?.name ? `Ke ${acc.name}` : p.payment_method,
      amount: Number(p.amount ?? 0),
      status: p.status,
    });
  }

  // B. Cash In: Pemasukan Eksternal Terverifikasi (APPROVED only)
  for (const inc of rawExternalIncomes) {
    if (inc.status !== "APPROVED") continue;
    const tgt = Array.isArray(inc.target_account)
      ? inc.target_account[0] ?? null
      : inc.target_account ?? null;
    const div = Array.isArray(inc.division) ? inc.division[0] ?? null : inc.division ?? null;
    const dateIso = inc.verified_at ?? inc.created_at;

    cashflowEntries.push({
      id: `ext-${inc.id}`,
      dateIso,
      monthKey: toWibMonthKey(dateIso),
      flow: "IN",
      source: "EXTERNAL_INCOME",
      scope: "CENTRAL",
      categoryLabel: "Pemasukan Eksternal",
      description: `${inc.source_name}${inc.notes ? ` — ${inc.notes}` : ""}`,
      divisionId: inc.division_id ?? null,
      divisionName: div?.name ?? "Pusat (Inti)",
      accountFlow: tgt ? `Ke ${tgt.name}` : "-",
      amount: Number(inc.amount ?? 0),
      status: inc.status,
    });
  }

  // C. Settlement Batches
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
      divisionName: div?.name ?? (b.source_wallet === "DANUS_WALLET" ? "Danus" : "-"),
      sourceAccountName: src?.name ?? "-",
      targetAccountName: tgt?.name ?? "-",
      method: b.method,
      totalAmount: Number(b.total_amount ?? 0),
      adminFee: Number(b.admin_fee_deduction ?? 0),
      netReceived: Number(b.net_received ?? 0),
      status: b.status,
    };
  });

  // Anti-double counting:
  // - DIVISI_WALLET settlements are NEVER added as Cash In (already counted via VERIFIED_INTI member_payments).
  // - ONLY DANUS_WALLET APPROVED settlements are added as Cash In (Danus sales are not in member_payments).
  // - Bank admin fees (admin_fee_deduction > 0) on APPROVED settlements are recorded as Cash Out.
  if (user.role === "INTI" || user.role === "DANUS") {
    for (const s of settlementRows) {
      if (s.status !== "APPROVED") continue;
      if (s.sourceWallet === "DANUS_WALLET" && s.netReceived > 0) {
        cashflowEntries.push({
          id: `danus-set-${s.id}`,
          dateIso: s.dateIso,
          monthKey: toWibMonthKey(s.dateIso),
          flow: "IN",
          source: "DANUS_SETTLEMENT",
          scope: "CENTRAL",
          categoryLabel: "Setoran Profit Danus",
          description: `Setoran Profit Danus (${
            s.method === "CASH_EMERGENCY_INTI" ? "Tunai Darurat" : "Transfer Bank Jago"
          })`,
          divisionId: null,
          divisionName: "Danus",
          accountFlow: `${s.sourceAccountName} → ${s.targetAccountName}`,
          amount: s.netReceived,
          status: s.status,
        });
      }
      if (user.role === "INTI" && s.adminFee > 0) {
        cashflowEntries.push({
          id: `set-fee-${s.id}`,
          dateIso: s.dateIso,
          monthKey: toWibMonthKey(s.dateIso),
          flow: "OUT",
          source: "ADMIN_FEE",
          scope: "CENTRAL",
          categoryLabel: "Biaya Admin Transfer",
          description: `Potongan biaya admin setoran ${s.divisionName}`,
          divisionId: null,
          divisionName: s.divisionName,
          accountFlow: `${s.sourceAccountName} → ${s.targetAccountName}`,
          amount: s.adminFee,
          status: s.status,
        });
      }
    }
  }

  // D. Cash Out: Pengeluaran RAB & Reimburse Legacy (APPROVED)
  for (const tx of expensesRes.data ?? []) {
    const src = Array.isArray(tx.source_account)
      ? tx.source_account[0] ?? null
      : tx.source_account ?? null;
    const div = Array.isArray(tx.division) ? tx.division[0] ?? null : tx.division ?? null;
    const dateIso = tx.approved_at ?? tx.created_at;
    const isReimburse = tx.tx_type === "REIMBURSE_REQUEST";

    cashflowEntries.push({
      id: `exp-${tx.id}`,
      dateIso,
      monthKey: toWibMonthKey(dateIso),
      flow: "OUT",
      source: isReimburse ? "REIMBURSE" : "RAB_EXPENSE",
      scope: "CENTRAL",
      categoryLabel: isReimburse ? "Reimburse (Legacy)" : "Pengeluaran RAB (Legacy)",
      description: tx.description,
      divisionId: tx.division_id ?? null,
      divisionName: div?.name ?? "Pusat (Inti)",
      accountFlow: src ? `Dari ${src.name}` : "-",
      amount: Number(tx.amount ?? 0),
      status: tx.status,
    });
  }

  // E. Cash Out: Pengeluaran RAB & Reimburse Paket Fase 6 (APPROVED / PARTIAL_APPROVED)
  for (const batch of expenseBatchesRes.data ?? []) {
    const approvedAmt = Number(batch.approved_total ?? 0);
    if (approvedAmt <= 0) continue;

    const src = Array.isArray(batch.source_account)
      ? batch.source_account[0] ?? null
      : batch.source_account ?? null;
    const div = Array.isArray(batch.division) ? batch.division[0] ?? null : batch.division ?? null;
    const dateIso = batch.approved_at ?? batch.created_at;
    const isReimburse = batch.expense_type === "REIMBURSE";

    cashflowEntries.push({
      id: `batch-${batch.id}`,
      dateIso,
      monthKey: toWibMonthKey(dateIso),
      flow: "OUT",
      source: isReimburse ? "REIMBURSE" : "RAB_EXPENSE",
      scope: "CENTRAL",
      categoryLabel: isReimburse ? "Reimburse" : "Pengeluaran RAB",
      description: `${batch.title}${batch.payee_name ? ` (Penerima: ${batch.payee_name})` : ""}`,
      divisionId: batch.division_id ?? null,
      divisionName: div?.name ?? "Pusat (Inti)",
      accountFlow: src ? `Dari ${src.name}` : "-",
      amount: approvedAmt,
      status: batch.status,
    });
  }

  // F. Cash In: Pelunasan Denda Antar-Divisi (target_type = 'DIVISION', APPROVED, INTI, paid_amount > 0)
  //    (Tidak ada di member_payments karena member_id = NULL -> bebas double counting)
  if (user.role === "INTI") {
    for (const f of finesRes.data ?? []) {
      if (
        f.target_type !== "DIVISION" ||
        f.approval_status !== "APPROVED" ||
        f.fund_destination !== "INTI"
      ) {
        continue;
      }
      const paidAmt = Number(f.paid_amount ?? 0);
      if (paidAmt <= 0) continue;

      const targetDiv = Array.isArray(f.target_division)
        ? f.target_division[0] ?? null
        : f.target_division ?? null;
      const acc = Array.isArray(f.cash_account)
        ? f.cash_account[0] ?? null
        : f.cash_account ?? null;
      const targetName = targetDiv?.name ? `Divisi ${targetDiv.name}` : "Inti (Pusat)";

      cashflowEntries.push({
        id: `divfine-${f.id}`,
        dateIso: f.created_at,
        monthKey: toWibMonthKey(f.created_at),
        flow: "IN",
        source: "DENDA_PAID",
        scope: "CENTRAL",
        categoryLabel: "Denda Antar-Divisi (Lunas)",
        description: `${targetName} — ${f.reason || f.notes || "Denda antar-divisi"}`,
        divisionId: f.target_division_id ?? null,
        divisionName: targetDiv?.name ?? "Pusat (Inti)",
        accountFlow: acc?.name ? `Ke ${acc.name}` : "Kas Pusat",
        amount: paidAmt,
        status: f.status,
      });
    }
  }

  // Sort chronologically newest first by default
  cashflowEntries.sort((a, b) => b.dateIso.localeCompare(a.dateIso));

  // ---------------------------------------------------------------------------
  // 3) REKAP PENDUKUNG (IURAN 7 BULAN, DANUS, DENDA, RAB)
  // ---------------------------------------------------------------------------
  const waivers: MemberWaiverRow[] = (waiversRes.data ?? []).map((w) => ({
    id: w.id,
    member_id: w.member_id,
    fee_type: w.fee_type,
    reduced_amount: Number(w.reduced_amount ?? 0),
    effective_from_month: w.effective_from_month,
    reason: w.reason,
    created_by: w.created_by,
    created_at: w.created_at,
  }));

  const scopedActiveDivisions = allDivisions.filter((d) => {
    if (!d.is_active) return false;
    if (user.role === "DIVISI") return d.id === safeDivId;
    return true;
  });

  const divisionKasMap = new Map<string, number>();
  for (const d of scopedActiveDivisions) {
    divisionKasMap.set(d.id, Number(d.kas_divisi_nominal ?? settings.kasDivisiNominal));
  }

  const memberPaymentTotals = new Map<
    string,
    {
      kasPleno: number;
      kasDivisi: number;
      seragam: number;
      exitSettlement: number;
      plenoByMonth: Map<number, number>;
      divisiByMonth: Map<number, number>;
    }
  >();

  for (const p of rawPayments) {
    const m = Array.isArray(p.member) ? p.member[0] ?? null : p.member ?? null;
    if (user.role === "DIVISI" && m?.division_id !== safeDivId) continue;
    const entry = memberPaymentTotals.get(p.member_id) ?? {
      kasPleno: 0,
      kasDivisi: 0,
      seragam: 0,
      exitSettlement: 0,
      plenoByMonth: new Map<number, number>(),
      divisiByMonth: new Map<number, number>(),
    };
    const amt = Number(p.amount ?? 0);
    if (p.fee_type === "KAS_PLENO") {
      entry.kasPleno += amt;
      if (p.period_month) {
        entry.plenoByMonth.set(
          p.period_month,
          (entry.plenoByMonth.get(p.period_month) ?? 0) + amt
        );
      }
    } else if (p.fee_type === "KAS_DIVISI") {
      entry.kasDivisi += amt;
      if (p.period_month) {
        entry.divisiByMonth.set(
          p.period_month,
          (entry.divisiByMonth.get(p.period_month) ?? 0) + amt
        );
      }
    } else if (p.fee_type === "SERAGAM") {
      entry.seragam += amt;
    } else if (p.fee_type === "EXIT_SETTLEMENT") {
      entry.exitSettlement += amt;
    }
    memberPaymentTotals.set(p.member_id, entry);
  }

  const scopedMembers =
    user.role === "DIVISI"
      ? allMembers.filter((m) => m.division_id === safeDivId)
      : allMembers;

  const memberDuesRows: MemberDuesReportRow[] = scopedMembers
    .map((m) => {
      const div = m.division ?? null;
      const totals = memberPaymentTotals.get(m.id) ?? {
        kasPleno: 0,
        kasDivisi: 0,
        seragam: 0,
        exitSettlement: 0,
        plenoByMonth: new Map<number, number>(),
        divisiByMonth: new Map<number, number>(),
      };
      const totalPaid =
        totals.kasPleno + totals.kasDivisi + totals.seragam + totals.exitSettlement;

      let arrears = 0;
      if (m.status === "ACTIVE") {
        const divKas = divisionKasMap.get(m.division_id) ?? settings.kasDivisiNominal;
        for (let month = 1; month <= settings.periodMonths; month += 1) {
          const expPleno = getEffectiveFeeNominal(waivers, m.id, "KAS_PLENO", month, settings);
          const paidPleno = totals.plenoByMonth.get(month) ?? 0;
          arrears += Math.max(0, expPleno - paidPleno);

          const expDivisi = getEffectiveFeeNominal(
            waivers,
            m.id,
            "KAS_DIVISI",
            month,
            settings,
            divKas
          );
          const paidDivisi = totals.divisiByMonth.get(month) ?? 0;
          arrears += Math.max(0, expDivisi - paidDivisi);
        }
      }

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
        totalPaid,
        arrears,
      };
    })
    .filter((row) => row.status === "ACTIVE" || row.totalPaid > 0);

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

  // Defensively filtered via isEligibleFineForReport (APPROVED & INTI only, safe for member_id = NULL)
  const fineRows: FineReportRow[] = (finesRes.data ?? [])
    .filter((f) =>
      isEligibleFineForReport({
        status: f.approval_status && f.approval_status !== "APPROVED" ? f.approval_status : f.status,
        scope: f.fund_destination === "DIVISION_INTERNAL" ? "DIVISION_INTERNAL" : "CENTRAL",
      })
    )
    .map((f) => {
      const m = Array.isArray(f.member) ? f.member[0] ?? null : f.member ?? null;
      const div = m
        ? Array.isArray(m.division)
          ? m.division[0] ?? null
          : m.division ?? null
        : null;
      const targetDiv = Array.isArray(f.target_division)
        ? f.target_division[0] ?? null
        : f.target_division ?? null;
      const isDivisionFine = f.target_type === "DIVISION";
      const original = Number(f.original_amount ?? 0);
      const adjusted = Number(f.adjusted_amount ?? 0);
      const paid = Number(f.paid_amount ?? 0);
      return {
        id: f.id,
        memberName: isDivisionFine
          ? targetDiv?.name
            ? `Divisi ${targetDiv.name}`
            : "Inti (Pusat)"
          : m?.full_name ?? "-",
        nim: isDivisionFine ? "ANTAR-DIVISI" : m?.nim ?? "-",
        divisionName: isDivisionFine
          ? targetDiv?.name ?? "Inti (Pusat)"
          : div?.name ?? "-",
        type: isDivisionFine ? "DENDA ANTAR-DIVISI" : f.type,
        scope: "CENTRAL",
        originalAmount: original,
        adjustedAmount: adjusted,
        paidAmount: paid,
        remainingAmount:
          f.status === "WRITTEN_OFF" || f.status === "PAID"
            ? 0
            : Math.max(0, adjusted - paid),
        status: f.status,
        notes: f.reason ?? f.notes ?? "-",
        createdAt: f.created_at,
      };
    });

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
  for (const row of expenseBatchItemsRes.data ?? []) {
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

  const rabSummaries: DivisionRabSummary[] = scopedActiveDivisions.map((d) => {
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

  const divisionFilterOptions = scopedActiveDivisions.map((d) => ({
    id: d.id,
    name: d.name,
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white print:hidden">
          <BarChart3 className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Laporan Keuangan, Pemisahan Saldo &amp; Arus Kas
          </h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? `Pemisahan saldo likuid pusat vs dana tertahan di divisi, mutasi arus kas kronologis anti-double counting, serta rekap ${settings.periodMonths} bulan.`
              : user.role === "DIVISI"
                ? `Laporan keuangan khusus Divisi ${user.divisionName ?? ""} (dana tertahan divisi, arus kas kronologis, rekap iuran ${settings.periodMonths} bulan & RAB).`
                : "Laporan khusus DANUS_WALLET, mutasi setoran profit, serta rekap sesi & modal Danus."}
          </p>
          <p className="mt-1 text-xs text-slate-500">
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
        balanceSummary={balanceSummary}
        cashflowEntries={cashflowEntries}
        divisionFilterOptions={divisionFilterOptions}
        settlementRows={settlementRows}
        memberDuesRows={memberDuesRows}
        danusSessionRows={danusSessionRows}
        fineRows={fineRows}
        rabSummaries={rabSummaries}
      />
    </div>
  );
}
