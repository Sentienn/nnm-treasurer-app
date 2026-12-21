"use client";

import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpDown,
  ArrowUpRight,
  Building2,
  Clock,
  Download,
  Info,
  Landmark,
  Printer,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import { downloadCsvFile } from "@/lib/csv";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import {
  formatMonthKeyLabel,
  type CashflowEntry,
  type ReportBalanceSummary,
  type ReportFineScope,
} from "@/lib/reports-calculator";
import type {
  CashAccountRow,
  DivisionRabSummary,
  UserRole,
  WalletGroup,
} from "@/lib/types";

export interface SettlementReportRow {
  id: string;
  dateIso: string;
  sourceWallet: "DIVISI_WALLET" | "DANUS_WALLET";
  divisionName: string;
  sourceAccountName: string;
  targetAccountName: string;
  method: string;
  totalAmount: number;
  adminFee: number;
  netReceived: number;
  status: string;
}

export interface MemberDuesReportRow {
  id: string;
  fullName: string;
  nim: string;
  divisionName: string;
  status: string;
  kasPleno: number;
  kasDivisi: number;
  seragam: number;
  exitSettlement: number;
  totalPaid: number;
  arrears: number;
}

export interface DanusSessionReportRow {
  id: string;
  title: string;
  sessionDate: string;
  status: string;
  capitalSource: string;
  capitalOwnerName: string | null;
  capitalAmount: number;
  totalGrossRevenue: number;
  capitalReimbursed: number;
  capitalShortfall: number;
  netProfit: number;
}

export interface FineReportRow {
  id: string;
  memberName: string;
  nim: string;
  divisionName: string;
  type: string;
  /** Prepared for Prompt 3B: distinguishes central vs division-internal fines */
  scope: ReportFineScope;
  originalAmount: number;
  adjustedAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: string;
  notes: string;
  createdAt: string;
}

interface ReportsDashboardProps {
  userRole: UserRole;
  divisionName: string | null;
  periodMonths: number;
  visibleGroups: WalletGroup[];
  cashAccounts: CashAccountRow[];
  balanceSummary: ReportBalanceSummary;
  cashflowEntries: CashflowEntry[];
  divisionFilterOptions: Array<{ id: string; name: string }>;
  settlementRows: SettlementReportRow[];
  memberDuesRows: MemberDuesReportRow[];
  danusSessionRows: DanusSessionReportRow[];
  fineRows: FineReportRow[];
  rabSummaries: DivisionRabSummary[];
}

const WALLET_META: Record<
  WalletGroup,
  { label: string; border: string; badge: string; icon: React.ComponentType<{ className?: string }> }
> = {
  INTI_WALLET: {
    label: "Dompet Inti (INTI_WALLET)",
    border: "border-indigo-200",
    badge: "bg-indigo-100 text-indigo-800",
    icon: Landmark,
  },
  DIVISI_WALLET: {
    label: "Dompet Divisi (DIVISI_WALLET)",
    border: "border-emerald-200",
    badge: "bg-emerald-100 text-emerald-800",
    icon: Building2,
  },
  DANUS_WALLET: {
    label: "Dompet Danus (DANUS_WALLET)",
    border: "border-amber-200",
    badge: "bg-amber-100 text-amber-800",
    icon: ShoppingBag,
  },
};

export function ReportsDashboard({
  userRole,
  divisionName,
  periodMonths,
  visibleGroups,
  cashAccounts,
  balanceSummary,
  cashflowEntries,
  divisionFilterOptions,
  settlementRows,
  memberDuesRows,
  danusSessionRows,
  fineRows,
  rabSummaries,
}: ReportsDashboardProps) {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const scopeSlug =
    userRole === "DIVISI" && divisionName
      ? `divisi-${divisionName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
      : userRole.toLowerCase();

  // Chronological Cashflow Filters (client-side, instant)
  const [monthFilter, setMonthFilter] = useState<string>("ALL");
  const [flowFilter, setFlowFilter] = useState<"ALL" | "IN" | "OUT">("ALL");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");
  const [sortOrder, setSortOrder] = useState<"DESC" | "ASC">("DESC");

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const row of cashflowEntries) {
      if (row.monthKey) set.add(row.monthKey);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [cashflowEntries]);

  const filteredCashflow = useMemo(() => {
    const filtered = cashflowEntries.filter((row) => {
      if (monthFilter !== "ALL" && row.monthKey !== monthFilter) return false;
      if (flowFilter !== "ALL" && row.flow !== flowFilter) return false;
      if (divisionFilter !== "ALL") {
        if (divisionFilter === "__CENTRAL__") {
          if (row.divisionId !== null) return false;
        } else if (row.divisionId !== divisionFilter) {
          return false;
        }
      }
      return true;
    });

    if (sortOrder === "ASC") {
      return [...filtered].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
    }
    return filtered;
  }, [cashflowEntries, monthFilter, flowFilter, divisionFilter, sortOrder]);

  const cashflowTotals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const row of filteredCashflow) {
      if (row.flow === "IN") totalIn += row.amount;
      else totalOut += row.amount;
    }
    return {
      totalIn,
      totalOut,
      net: totalIn - totalOut,
    };
  }, [filteredCashflow]);

  const totalDanusProfitSettled = settlementRows
    .filter((s) => s.sourceWallet === "DANUS_WALLET" && s.status === "APPROVED")
    .reduce((sum, s) => sum + s.netReceived, 0);

  const totalDanusGross = danusSessionRows.reduce((sum, s) => sum + s.totalGrossRevenue, 0);
  const totalDanusReimbursed = danusSessionRows.reduce((sum, s) => sum + s.capitalReimbursed, 0);
  const totalDanusShortfall = danusSessionRows.reduce((sum, s) => sum + s.capitalShortfall, 0);

  const hasActiveCashflowFilter =
    monthFilter !== "ALL" || flowFilter !== "ALL" || divisionFilter !== "ALL";

  function exportCashflowCsv() {
    downloadCsvFile(
      `mutasi-arus-kas-${scopeSlug}-${dateStamp}.csv`,
      [
        "Tanggal (WIB)",
        "Arus",
        "Kategori",
        "Divisi / Sumber",
        "Keterangan",
        "Alur Akun",
        "Nominal (Rp)",
        "Status",
      ],
      filteredCashflow.map((r) => [
        formatWibDateTime(r.dateIso),
        r.flow === "IN" ? "CASH IN" : "CASH OUT",
        r.categoryLabel,
        r.divisionName,
        r.description,
        r.accountFlow,
        r.flow === "IN" ? r.amount : -r.amount,
        r.status,
      ])
    );
  }

  function exportMemberDuesCsv() {
    downloadCsvFile(
      `rekap-iuran-${periodMonths}bln-${scopeSlug}-${dateStamp}.csv`,
      [
        "Nama Anggota",
        "NIM",
        "Divisi",
        "Status",
        "Kas Pleno (Rp)",
        "Kas Divisi (Rp)",
        "Seragam (Rp)",
        "Exit Settlement (Rp)",
        "Total Dibayar (Rp)",
        "Sisa Tunggakan Kas (Rp)",
      ],
      memberDuesRows.map((m) => [
        m.fullName,
        m.nim,
        m.divisionName,
        m.status,
        m.kasPleno,
        m.kasDivisi,
        m.seragam,
        m.exitSettlement,
        m.totalPaid,
        m.arrears,
      ])
    );
  }

  function exportSettlementsCsv() {
    downloadCsvFile(
      `rekap-setoran-${scopeSlug}-${dateStamp}.csv`,
      [
        "Tanggal (WIB)",
        "Sumber",
        "Akun Asal",
        "Akun Tujuan",
        "Metode",
        "Total Setoran (Rp)",
        "Biaya Admin (Rp)",
        "Bersih Diterima (Rp)",
        "Status",
      ],
      settlementRows.map((s) => [
        formatWibDateTime(s.dateIso),
        s.divisionName,
        s.sourceAccountName,
        s.targetAccountName,
        s.method,
        s.totalAmount,
        s.adminFee,
        s.netReceived,
        s.status,
      ])
    );
  }

  function exportDanusCsv() {
    downloadCsvFile(
      `rekap-danus-${dateStamp}.csv`,
      [
        "Judul Sesi",
        "Tanggal",
        "Status",
        "Sumber Modal",
        "Pemilik Modal",
        "Modal Awal (Rp)",
        "Omzet Kotor (Rp)",
        "Modal Kembali (Rp)",
        "Selisih Kurang (Rp)",
        "Profit Bersih (Rp)",
      ],
      danusSessionRows.map((d) => [
        d.title,
        d.sessionDate,
        d.status,
        d.capitalSource,
        d.capitalOwnerName ?? "-",
        d.capitalAmount,
        d.totalGrossRevenue,
        d.capitalReimbursed,
        d.capitalShortfall,
        d.netProfit,
      ])
    );
  }

  function exportFinesCsv() {
    downloadCsvFile(
      `rekap-denda-piutang-${dateStamp}.csv`,
      [
        "Nama Anggota",
        "NIM",
        "Divisi",
        "Jenis",
        "Nominal Awal (Rp)",
        "Nominal Final (Rp)",
        "Sudah Dibayar (Rp)",
        "Sisa Tagihan (Rp)",
        "Status",
        "Catatan",
      ],
      fineRows.map((f) => [
        f.memberName,
        f.nim,
        f.divisionName,
        f.type,
        f.originalAmount,
        f.adjustedAmount,
        f.paidAmount,
        f.remainingAmount,
        f.status,
        f.notes,
      ])
    );
  }

  function exportRabCsv() {
    downloadCsvFile(
      `realisasi-rab-${scopeSlug}-${dateStamp}.csv`,
      [
        "Divisi",
        "Pagu RAB (Rp)",
        "Realisasi Disetujui (Rp)",
        "Antrean Pending (Rp)",
        "Sisa Pagu (Rp)",
        "Persentase Terpakai (%)",
      ],
      rabSummaries.map((r) => {
        const pct =
          r.rab_budget > 0
            ? Math.round((r.used_approved / r.rab_budget) * 1000) / 10
            : 0;
        return [
          r.name,
          r.rab_budget,
          r.used_approved,
          r.used_pending,
          r.remaining_rab,
          pct,
        ];
      })
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar (hidden when printing) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm no-print print:hidden">
        <div className="text-xs text-slate-600">
          Gunakan filter arus kas &amp; tombol <strong>Unduh CSV</strong> (UTF-8 BOM untuk Excel)
          atau cetak laporan ke PDF.
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition cursor-pointer"
        >
          <Printer className="h-4 w-4" />
          Cetak / Simpan PDF
        </button>
      </div>

      {/* 1. RINGKASAN PEMISAHAN SALDO UTAMA */}
      {userRole === "INTI" && (
        <section className="space-y-3 print-break-inside-avoid">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              1. Ringkasan Pemisahan Saldo Utama
            </h2>
            <p className="text-xs text-slate-600">
              Memisahkan uang riil yang sudah siap pakai di pusat dengan dana yang masih tertahan di
              Bendahara Divisi (belum disetor / belum disetujui Inti).
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Kartu 1: Saldo Likuid Pusat */}
            <div className="rounded-2xl border-2 border-indigo-200 bg-white p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800">
                  SIAP PAKAI · INTI_WALLET
                </span>
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                  <Landmark className="h-4 w-4" />
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-600">
                  Saldo Likuid Pusat (cash_accounts)
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tracking-tight text-slate-900">
                  {formatRupiah(balanceSummary.liquidCenterBalance)}
                </p>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500 border-t border-slate-100 pt-2.5">
                Uang riil yang sudah benar-benar masuk di rekening/kas Bendahara Inti (sudah
                dikurangi seluruh pengeluaran RAB &amp; reimburse yang disetujui).
              </p>
            </div>

            {/* Kartu 2: Dana Tertahan di Divisi */}
            <div className="rounded-2xl border-2 border-amber-200 bg-white p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  BELUM MASUK PUSAT · /settlements
                </span>
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <Clock className="h-4 w-4" />
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-600">Dana Tertahan di Divisi</p>
                <p className="mt-1 font-mono text-2xl font-bold tracking-tight text-amber-900">
                  {formatRupiah(balanceSummary.heldAtDivisionsBalance)}
                </p>
              </div>
              <div className="space-y-1 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <span>Belum dibuat batch setoran:</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {formatRupiah(balanceSummary.heldUnbatchedDivisi)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Menunggu approve INTI:</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {formatRupiah(balanceSummary.heldPendingApprovalInti)}
                  </span>
                </div>
              </div>
            </div>

            {/* Kartu 3: Total Kas Tercatat */}
            <div className="rounded-2xl border-2 border-slate-300 bg-white p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-800">
                  LIKUID + TERTAHAN DIVISI
                </span>
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                  <Wallet className="h-4 w-4" />
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-600">Total Kas Tercatat</p>
                <p className="mt-1 font-mono text-2xl font-bold tracking-tight text-slate-900">
                  {formatRupiah(balanceSummary.recordedTotalBalance)}
                </p>
              </div>
              <div className="flex items-start gap-1.5 border-t border-slate-100 pt-2.5 text-[11px] leading-relaxed text-slate-600">
                <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-600" />
                <span>
                  Dana tertahan di divisi <strong>belum bisa dipakai</strong> sebelum disetor dan
                  disetujui (APPROVED) oleh Bendahara Inti. Tidak termasuk{" "}
                  <code>DANUS_WALLET</code>.
                </span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Ringkasan Saldo Khusus DIVISI */}
      {userRole === "DIVISI" && (
        <section className="space-y-3 print-break-inside-avoid">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              1. Ringkasan Dana Divisi {divisionName ?? ""}
            </h2>
            <p className="text-xs text-slate-600">
              Posisi dana yang masih tertahan di divisi Anda dan belum masuk ke rekening pusat Inti.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-600">Belum Disetor (COLLECTED)</p>
              <p className="mt-1 font-mono text-xl font-bold text-amber-900">
                {formatRupiah(balanceSummary.heldUnbatchedDivisi)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Siap diajukan di /settlements</p>
            </div>
            <div className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-600">Menunggu Approve INTI</p>
              <p className="mt-1 font-mono text-xl font-bold text-indigo-900">
                {formatRupiah(balanceSummary.heldPendingApprovalInti)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Batch setoran / pemasukan eksternal PENDING
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-600">Saldo Akun DIVISI_WALLET</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-900">
                {formatRupiah(balanceSummary.divisiWalletAccountBalance)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Posisi saldo aktif di kas divisi</p>
            </div>
          </div>
        </section>
      )}

      {/* Rincian Akun Kas per Dompet (Terpisah: INTI, DIVISI, DANUS) */}
      <section className="space-y-3 print-break-inside-avoid">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            {userRole === "INTI"
              ? "Rincian Akun per Dompet (INTI · DIVISI · DANUS Terpisah)"
              : userRole === "DIVISI"
                ? `Rincian Akun Kas Divisi ${divisionName ?? ""}`
                : "1. Posisi Saldo Dompet Danus (DANUS_WALLET)"}
          </h2>
          {userRole === "INTI" && (
            <p className="text-xs text-slate-500">
              Sesuai aturan integritas akuntansi, saldo akun <code>INTI_WALLET</code>,{" "}
              <code>DIVISI_WALLET</code>, dan <code>DANUS_WALLET</code> ditampilkan terpisah per
              dompet.
            </p>
          )}
        </div>

        <div
          className={`grid grid-cols-1 gap-4 ${
            visibleGroups.length === 3 ? "lg:grid-cols-3" : "max-w-xl"
          }`}
        >
          {visibleGroups.map((group) => {
            const meta = WALLET_META[group];
            const Icon = meta.icon;
            const groupAccs = cashAccounts.filter((a) => a.wallet_group === group);
            const subtotal = groupAccs.reduce((sum, a) => sum + Math.trunc(a.current_balance), 0);

            return (
              <div
                key={group}
                className={`rounded-2xl border ${meta.border} bg-white p-4 shadow-sm space-y-3`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${meta.badge}`}
                  >
                    {group}
                  </span>
                  <Icon className="h-4 w-4 text-slate-500" />
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">{meta.label}</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-slate-900">
                    {formatRupiah(subtotal)}
                  </p>
                </div>
                <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
                  {groupAccs.length === 0 ? (
                    <p className="text-xs italic text-slate-400">Belum ada akun kas aktif.</p>
                  ) : (
                    groupAccs.map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate text-slate-600">
                          {a.name}
                          {a.division?.name ? ` (${a.division.name})` : ""}
                        </span>
                        <span className="shrink-0 font-mono font-semibold text-slate-900">
                          {formatRupiah(a.current_balance)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. TABEL MUTASI ARUS KAS KRONOLOGIS (CASH IN / CASH OUT) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {userRole === "INTI"
                ? "2. Mutasi Arus Kas Kronologis (Cash In / Cash Out)"
                : userRole === "DIVISI"
                  ? `2. Mutasi Arus Kas Divisi ${divisionName ?? ""}`
                  : "2. Mutasi Setoran Profit Danus (Cash In)"}
            </h2>
            <p className="text-xs text-slate-500">
              {userRole === "INTI"
                ? "Sumber transaksi riil sah (Iuran terverifikasi, Pemasukan Eksternal, Profit Danus, Denda PAID, RAB/Reimburse disetujui) — bebas double counting dengan /settlements."
                : `Menampilkan ${filteredCashflow.length} mutasi arus kas terurut kronologis.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print print:hidden">
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === "DESC" ? "ASC" : "DESC"))}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {sortOrder === "DESC" ? "Terbaru di Atas" : "Terlama di Atas"}
            </button>
            <button
              type="button"
              onClick={exportCashflowCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>
        </div>

        {/* Filter Bar (hidden on print) */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 no-print print:hidden">
          <select
            aria-label="Filter Bulan atau Periode"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-slate-900 focus:bg-white focus:outline-none"
          >
            <option value="ALL">Semua Bulan / Periode</option>
            {availableMonths.map((mk) => (
              <option key={mk} value={mk}>
                {formatMonthKeyLabel(mk)} ({mk})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Jenis Arus Kas"
            value={flowFilter}
            onChange={(e) => setFlowFilter(e.target.value as "ALL" | "IN" | "OUT")}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-slate-900 focus:bg-white focus:outline-none"
          >
            <option value="ALL">Semua Jenis Arus</option>
            <option value="IN">Cash In (Pemasukan)</option>
            <option value="OUT">Cash Out (Pengeluaran)</option>
          </select>

          {userRole === "INTI" && (
            <select
              aria-label="Filter Divisi"
              value={divisionFilter}
              onChange={(e) => setDivisionFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-slate-900 focus:bg-white focus:outline-none"
            >
              <option value="ALL">Semua Divisi &amp; Pusat</option>
              <option value="__CENTRAL__">Pusat (Inti / Danus)</option>
              {divisionFilterOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  Divisi {d.name}
                </option>
              ))}
            </select>
          )}

          {hasActiveCashflowFilter && (
            <button
              type="button"
              onClick={() => {
                setMonthFilter("ALL");
                setFlowFilter("ALL");
                setDivisionFilter("ALL");
              }}
              className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition cursor-pointer"
            >
              Reset Filter
            </button>
          )}
        </div>

        {/* Summary Strip for Active Filter */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex items-center justify-between sm:block">
            <span className="text-slate-600 flex items-center gap-1">
              <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-600" />
              Total Cash In ({filteredCashflow.filter((r) => r.flow === "IN").length} trx)
            </span>
            <p className="font-mono text-sm font-bold text-emerald-700 sm:mt-0.5">
              +{formatRupiah(cashflowTotals.totalIn)}
            </p>
          </div>
          <div className="flex items-center justify-between sm:block">
            <span className="text-slate-600 flex items-center gap-1">
              <ArrowUpRight className="h-3.5 w-3.5 text-rose-600" />
              Total Cash Out ({filteredCashflow.filter((r) => r.flow === "OUT").length} trx)
            </span>
            <p className="font-mono text-sm font-bold text-rose-700 sm:mt-0.5">
              -{formatRupiah(cashflowTotals.totalOut)}
            </p>
          </div>
          <div className="flex items-center justify-between sm:block">
            <span className="text-slate-600">Arus Kas Bersih (Net)</span>
            <p
              className={`font-mono text-sm font-bold sm:mt-0.5 ${
                cashflowTotals.net >= 0 ? "text-slate-900" : "text-rose-700"
              }`}
            >
              {cashflowTotals.net >= 0 ? "+" : "-"}
              {formatRupiah(Math.abs(cashflowTotals.net))}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Waktu (WIB)</th>
                <th className="px-3 py-2.5">Arus</th>
                <th className="px-3 py-2.5">Kategori</th>
                <th className="px-3 py-2.5">Divisi / Sumber</th>
                <th className="px-3 py-2.5">Keterangan</th>
                <th className="px-3 py-2.5">Akun</th>
                <th className="px-3 py-2.5 text-right">Nominal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCashflow.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                    Tidak ada mutasi arus kas yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                filteredCashflow.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                      {formatWibDateTime(row.dateIso)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.flow === "IN"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {row.flow === "IN" ? "CASH IN" : "CASH OUT"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800">
                      {row.categoryLabel}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                      {row.divisionName}
                    </td>
                    <td className="px-3 py-2 text-slate-800">{row.description}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                      {row.accountFlow}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2 text-right font-mono font-bold ${
                        row.flow === "IN" ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {row.flow === "IN" ? "+" : "-"}
                      {formatRupiah(row.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Rekap Iuran Anggota (INTI & DIVISI) */}
      {(userRole === "INTI" || userRole === "DIVISI") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                3. Rekap Iuran Anggota {periodMonths} Bulan
              </h2>
              <p className="text-xs text-slate-500">
                Akumulasi pembayaran non-void untuk KAS_PLENO, KAS_DIVISI, SERAGAM, dan
                EXIT_SETTLEMENT ({memberDuesRows.length} anggota).
              </p>
            </div>
            <button
              type="button"
              onClick={exportMemberDuesCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print print:hidden cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Anggota</th>
                  <th className="px-3 py-2">Divisi</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Kas Pleno</th>
                  <th className="px-3 py-2 text-right">Kas Divisi</th>
                  <th className="px-3 py-2 text-right">Seragam</th>
                  <th className="px-3 py-2 text-right">Exit</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2 text-right">Tunggakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {memberDuesRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-slate-400">
                      Belum ada data anggota.
                    </td>
                  </tr>
                ) : (
                  memberDuesRows.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2">
                        <p className="font-semibold text-slate-900">{m.fullName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{m.nim}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                        {m.divisionName}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{m.status}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(m.kasPleno)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(m.kasDivisi)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(m.seragam)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(m.exitSettlement)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-bold text-slate-900">
                        {formatRupiah(m.totalPaid)}
                      </td>
                      <td
                        className={`whitespace-nowrap px-3 py-2 text-right font-mono font-semibold ${
                          m.arrears > 0 ? "text-rose-700" : "text-emerald-700"
                        }`}
                      >
                        {formatRupiah(m.arrears)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Status Setoran ke Inti (DIVISI & DANUS) */}
      {(userRole === "DIVISI" || userRole === "DANUS") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {userRole === "DANUS"
                  ? "3. Rekap Setoran Profit Danus ke Inti"
                  : "4. Status Setoran Divisi ke Inti"}
              </h2>
              <p className="text-xs text-slate-500">
                {userRole === "DANUS"
                  ? `Total profit bersih disetor & disetujui Inti: ${formatRupiah(totalDanusProfitSettled)}.`
                  : `Riwayat pengajuan batch setoran Tahap 2 (${settlementRows.length} batch).`}
              </p>
            </div>
            <button
              type="button"
              onClick={exportSettlementsCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print print:hidden cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Waktu (WIB)</th>
                  <th className="px-3 py-2">Akun Asal &rarr; Tujuan</th>
                  <th className="px-3 py-2">Metode</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2 text-right">Admin</th>
                  <th className="px-3 py-2 text-right">Bersih</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {settlementRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                      Belum ada riwayat setoran ke Inti.
                    </td>
                  </tr>
                ) : (
                  settlementRows.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                        {formatWibDateTime(s.dateIso)}
                      </td>
                      <td className="px-3 py-2 text-slate-700">
                        {s.sourceAccountName} &rarr; {s.targetAccountName}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{s.method}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(s.totalAmount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-slate-500">
                        {formatRupiah(s.adminFee)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-bold text-slate-900">
                        {formatRupiah(s.netReceived)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-700">
                        {s.status}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Rekap Sesi & Modal Danus (INTI & DANUS) */}
      {(userRole === "INTI" || userRole === "DANUS") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                4. Rekap Sesi &amp; Modal Danus
              </h2>
              <p className="text-xs text-slate-500">
                Omzet Kotor: <strong className="font-mono">{formatRupiah(totalDanusGross)}</strong>{" "}
                · Modal Kembali:{" "}
                <strong className="font-mono">{formatRupiah(totalDanusReimbursed)}</strong> ·
                Selisih Kurang:{" "}
                <strong className="font-mono text-rose-700">
                  {formatRupiah(totalDanusShortfall)}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={exportDanusCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print print:hidden cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Sesi</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Sumber Modal</th>
                  <th className="px-3 py-2 text-right">Modal</th>
                  <th className="px-3 py-2 text-right">Omzet Kotor</th>
                  <th className="px-3 py-2 text-right">Modal Kembali</th>
                  <th className="px-3 py-2 text-right">Selisih Kurang</th>
                  <th className="px-3 py-2 text-right">Profit Bersih</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {danusSessionRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-slate-400">
                      Belum ada sesi Danus.
                    </td>
                  </tr>
                ) : (
                  danusSessionRows.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2">
                        <p className="font-semibold text-slate-900">{d.title}</p>
                        <p className="text-[11px] text-slate-500">{d.sessionDate}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-700">
                        {d.status}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                        {d.capitalSource === "PERSONAL_ADVANCE"
                          ? `Talangan (${d.capitalOwnerName ?? "-"})`
                          : "Kas Inti"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(d.capitalAmount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(d.totalGrossRevenue)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(d.capitalReimbursed)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-rose-700">
                        {formatRupiah(d.capitalShortfall)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-bold text-emerald-700">
                        {formatRupiah(d.netProfit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Rekap Denda & Piutang (KHUSUS INTI — role DANUS tidak pernah mengakses data denda) */}
      {userRole === "INTI" && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">5. Rekap Denda &amp; Piutang</h2>
              <p className="text-xs text-slate-500">
                Total sisa piutang aktif:{" "}
                <strong className="font-mono text-rose-700">
                  {formatRupiah(fineRows.reduce((sum, f) => sum + f.remainingAmount, 0))}
                </strong>{" "}
                ({fineRows.length} tagihan sah).
              </p>
            </div>
            <button
              type="button"
              onClick={exportFinesCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print print:hidden cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Anggota</th>
                  <th className="px-3 py-2">Jenis</th>
                  <th className="px-3 py-2 text-right">Final</th>
                  <th className="px-3 py-2 text-right">Dibayar</th>
                  <th className="px-3 py-2 text-right">Sisa</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fineRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                      Tidak ada catatan denda atau piutang.
                    </td>
                  </tr>
                ) : (
                  fineRows.map((f) => (
                    <tr key={f.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2">
                        <p className="font-semibold text-slate-900">{f.memberName}</p>
                        <p className="text-[11px] text-slate-500">
                          {f.nim} · {f.divisionName}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">
                        {f.type}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {formatRupiah(f.adjustedAmount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-emerald-700">
                        {formatRupiah(f.paidAmount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-bold text-rose-700">
                        {formatRupiah(f.remainingAmount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-700">
                        {f.status}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{f.notes}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Realisasi Pagu RAB per Divisi (INTI & DIVISI) */}
      {(userRole === "INTI" || userRole === "DIVISI") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3 print-break-inside-avoid">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {userRole === "INTI"
                  ? "6. Realisasi Pagu RAB per Divisi"
                  : `5. Realisasi Pagu RAB Divisi ${divisionName ?? ""}`}
              </h2>
              <p className="text-xs text-slate-500">
                Perbandingan pagu RAB terhadap realisasi disetujui dan antrean pending.
              </p>
            </div>
            <button
              type="button"
              onClick={exportRabCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print print:hidden cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Divisi</th>
                  <th className="px-3 py-2 text-right">Pagu RAB</th>
                  <th className="px-3 py-2 text-right">Disetujui</th>
                  <th className="px-3 py-2 text-right">Pending</th>
                  <th className="px-3 py-2 text-right">Sisa Pagu</th>
                  <th className="px-3 py-2 text-right">Serapan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rabSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                      Belum ada data pagu RAB divisi.
                    </td>
                  </tr>
                ) : (
                  rabSummaries.map((r) => {
                    const pct =
                      r.rab_budget > 0
                        ? Math.round((r.used_approved / r.rab_budget) * 1000) / 10
                        : 0;
                    const pctColor =
                      pct > 90
                        ? "text-rose-700"
                        : pct >= 70
                          ? "text-amber-700"
                          : "text-emerald-700";
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 font-semibold text-slate-900">{r.name}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                          {formatRupiah(r.rab_budget)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-indigo-700">
                          {formatRupiah(r.used_approved)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-amber-700">
                          {formatRupiah(r.used_pending)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-bold text-emerald-700">
                          {formatRupiah(r.remaining_rab)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2 text-right font-mono font-semibold ${pctColor}`}
                        >
                          {pct}%
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
