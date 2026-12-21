import type { CashAccountRow } from "@/lib/types";

/**
 * Defensive status list & scope types prepared for Prompt 3B
 * (inter-division fines with PENDING_APPROVAL/REJECTED & DIVISION_INTERNAL scope).
 */
export const EXCLUDED_FINE_STATUSES = new Set<string>([
  "VOIDED",
  "PENDING_APPROVAL",
  "REJECTED",
]);

export type ReportFineScope = "CENTRAL" | "DIVISION_INTERNAL";

export type CashflowDirection = "IN" | "OUT";

export type CashflowSourceType =
  | "KAS_PLENO"
  | "KAS_DIVISI"
  | "SERAGAM"
  | "EXTERNAL_INCOME"
  | "DANUS_SETTLEMENT"
  | "DENDA_PAID"
  | "RAB_EXPENSE"
  | "REIMBURSE"
  | "ADMIN_FEE";

export interface CashflowEntry {
  id: string;
  dateIso: string;
  /** YYYY-MM formatted in Asia/Jakarta (WIB) for reliable month filtering */
  monthKey: string;
  flow: CashflowDirection;
  source: CashflowSourceType;
  /** Prepared for Prompt 3B: separates central cashflow from division-internal fines */
  scope: ReportFineScope;
  categoryLabel: string;
  description: string;
  divisionId: string | null;
  divisionName: string;
  accountFlow: string;
  amount: number;
  status: string;
}

export interface ReportBalanceSummary {
  /** Saldo Likuid Pusat: uang riil di akun INTI_WALLET (cash_accounts) */
  liquidCenterBalance: number;
  /** Dana Tertahan di Divisi: total kas/iuran/denda & pemasukan eksternal divisi yang belum masuk/approved INTI */
  heldAtDivisionsBalance: number;
  /** Rincian dana tertahan: masih di tangan Bendahara Divisi (COLLECTED_DIVISI) */
  heldUnbatchedDivisi: number;
  /** Rincian dana tertahan: sudah diajukan di /settlements atau external_incomes PENDING menunggu approve INTI */
  heldPendingApprovalInti: number;
  /** Total Kas Tercatat: Likuid Pusat + Dana Tertahan di Divisi (tidak termasuk DANUS_WALLET) */
  recordedTotalBalance: number;
  /** Saldo terpisah DANUS_WALLET (tidak digabung ke Total Kas Tercatat sesuai aturan dompet terpisah) */
  danusWalletBalance: number;
  /** Saldo aktual akun DIVISI_WALLET pada cash_accounts (untuk referensi per dompet) */
  divisiWalletAccountBalance: number;
}

export interface FineEligibilityInput {
  status: string;
  /** Optional field prepared for Prompt 3B */
  scope?: ReportFineScope | null;
}

/**
 * Defensive helper for Prompt 3B:
 * Excludes VOIDED, PENDING_APPROVAL, REJECTED fines and optionally filters out DIVISION_INTERNAL.
 */
export function isEligibleFineForReport(
  fine: FineEligibilityInput,
  options?: { includeDivisionInternal?: boolean }
): boolean {
  if (EXCLUDED_FINE_STATUSES.has(fine.status)) {
    return false;
  }
  const effectiveScope: ReportFineScope = fine.scope ?? "CENTRAL";
  if (!options?.includeDivisionInternal && effectiveScope === "DIVISION_INTERNAL") {
    return false;
  }
  return true;
}

/**
 * Extracts YYYY-MM in WIB (Asia/Jakarta) from an ISO timestamp.
 */
export function toWibMonthKey(dateIso: string): string {
  const date = new Date(dateIso);
  if (Number.isNaN(date.getTime())) {
    return dateIso.slice(0, 7);
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? dateIso.slice(0, 4);
  const month = parts.find((p) => p.type === "month")?.value ?? dateIso.slice(5, 7);
  return `${year}-${month}`;
}

export function formatMonthKeyLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!year || !month || month < 1 || month > 12) return monthKey;
  const date = new Date(Date.UTC(year, month - 1, 15));
  return new Intl.DateTimeFormat("id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/**
 * Computes separated report balances with strict anti-double counting:
 * - liquidCenterBalance: sum of active INTI_WALLET accounts (already reflects approved cash in minus approved cash out)
 * - heldAtDivisionsBalance: COLLECTED_DIVISI + SUBMITTED_TO_INTI (non-historical member_payments)
 *   + PENDING division external_incomes (never adds PENDING settlement_batches on top of SUBMITTED_TO_INTI)
 * - recordedTotalBalance: liquidCenterBalance + heldAtDivisionsBalance
 */
export function calculateReportBalances(params: {
  cashAccounts: CashAccountRow[];
  unsettledPayments: Array<{ amount: number; status: string; is_historical?: boolean | null }>;
  pendingDivisionExternalIncomes: Array<{ amount: number; status: string }>;
}): ReportBalanceSummary {
  let liquidCenterBalance = 0;
  let divisiWalletAccountBalance = 0;
  let danusWalletBalance = 0;

  for (const acc of params.cashAccounts) {
    const bal = Math.trunc(Number(acc.current_balance ?? 0));
    if (acc.wallet_group === "INTI_WALLET") {
      liquidCenterBalance += bal;
    } else if (acc.wallet_group === "DIVISI_WALLET") {
      divisiWalletAccountBalance += bal;
    } else if (acc.wallet_group === "DANUS_WALLET") {
      danusWalletBalance += bal;
    }
  }

  let heldUnbatchedDivisi = 0;
  let heldSubmittedBatches = 0;

  for (const p of params.unsettledPayments) {
    if (p.is_historical) continue;
    const amt = Math.trunc(Number(p.amount ?? 0));
    if (p.status === "COLLECTED_DIVISI") {
      heldUnbatchedDivisi += amt;
    } else if (p.status === "SUBMITTED_TO_INTI") {
      heldSubmittedBatches += amt;
    }
  }

  let heldPendingExternal = 0;
  for (const inc of params.pendingDivisionExternalIncomes) {
    if (inc.status === "PENDING") {
      heldPendingExternal += Math.trunc(Number(inc.amount ?? 0));
    }
  }

  const heldPendingApprovalInti = heldSubmittedBatches + heldPendingExternal;
  const heldAtDivisionsBalance = heldUnbatchedDivisi + heldPendingApprovalInti;
  const recordedTotalBalance = liquidCenterBalance + heldAtDivisionsBalance;

  return {
    liquidCenterBalance,
    heldAtDivisionsBalance,
    heldUnbatchedDivisi,
    heldPendingApprovalInti,
    recordedTotalBalance,
    danusWalletBalance,
    divisiWalletAccountBalance,
  };
}
