"use client";

import {
  Download,
  Printer,
  Landmark,
  Building2,
  ShoppingBag,
} from "lucide-react";
import { downloadCsvFile } from "@/lib/csv";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  CashAccountRow,
  DivisionRabSummary,
  UserRole,
  WalletGroup,
} from "@/lib/types";

export interface LedgerReportRow {
  id: string;
  dateIso: string;
  category: string;
  description: string;
  accountFlow: string;
  amount: number;
  flow: "IN" | "OUT" | "TRANSFER";
  status: string;
}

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
  ledgerRows: LedgerReportRow[];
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
  ledgerRows,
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

  const totalDanusProfitSettled = settlementRows
    .filter((s) => s.sourceWallet === "DANUS_WALLET" && s.status === "APPROVED")
    .reduce((sum, s) => sum + s.netReceived, 0);

  const totalDanusGross = danusSessionRows.reduce((sum, s) => sum + s.totalGrossRevenue, 0);
  const totalDanusReimbursed = danusSessionRows.reduce((sum, s) => sum + s.capitalReimbursed, 0);
  const totalDanusShortfall = danusSessionRows.reduce((sum, s) => sum + s.capitalShortfall, 0);

  function exportLedgerCsv() {
    downloadCsvFile(
      `buku-kas-${scopeSlug}-${dateStamp}.csv`,
      ["Tanggal (WIB)", "Kategori", "Keterangan", "Alur Akun", "Arus", "Nominal (Rp)", "Status"],
      ledgerRows.map((r) => [
        formatWibDateTime(r.dateIso),
        r.category,
        r.description,
        r.accountFlow,
        r.flow,
        r.amount,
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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm no-print">
        <div className="text-xs text-slate-600">
          Gunakan tombol <strong>Unduh CSV</strong> di setiap tabel (format UTF-8 BOM untuk Excel
          Windows) atau cetak seluruh laporan menjadi PDF.
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition"
        >
          <Printer className="h-4 w-4" />
          Cetak / Simpan PDF
        </button>
      </div>

      {/* 1. Posisi Saldo Dompet Terpisah (DILARANG menggabungkan ketiga dompet) */}
      <section className="space-y-3 print-break-inside-avoid">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {userRole === "INTI"
              ? "1. Posisi Saldo 3 Dompet (Terpisah)"
              : userRole === "DIVISI"
                ? `1. Posisi Saldo Dompet Divisi ${divisionName ?? ""}`
                : "1. Posisi Saldo Dompet Danus (DANUS_WALLET)"}
          </h2>
          {userRole === "INTI" && (
            <p className="text-xs text-slate-500">
              Sesuai prinsip integritas akuntansi, saldo INTI_WALLET, DIVISI_WALLET, dan
              DANUS_WALLET ditampilkan terpisah tanpa total gabungan.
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
                      <div
                        key={a.id}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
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

      {/* 2. Buku Kas Umum (INTI) / Arus Kas Divisi (DIVISI) */}
      {(userRole === "INTI" || userRole === "DIVISI") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {userRole === "INTI"
                  ? "2. Buku Kas Umum (Transaksi & Setoran Disetujui)"
                  : `2. Arus Kas Dompet Divisi ${divisionName ?? ""}`}
              </h2>
              <p className="text-xs text-slate-500">
                Menampilkan {ledgerRows.length} baris transaksi terbaru.
              </p>
            </div>
            <button
              type="button"
              onClick={exportLedgerCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Waktu (WIB)</th>
                  <th className="px-3 py-2">Kategori</th>
                  <th className="px-3 py-2">Keterangan</th>
                  <th className="px-3 py-2">Akun</th>
                  <th className="px-3 py-2 text-right">Nominal</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledgerRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                      Belum ada catatan arus kas.
                    </td>
                  </tr>
                ) : (
                  ledgerRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2 text-slate-500">
                        {formatWibDateTime(row.dateIso)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-800">
                        {row.category}
                      </td>
                      <td className="px-3 py-2 text-slate-700">{row.description}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-500">
                        {row.accountFlow}
                      </td>
                      <td
                        className={`whitespace-nowrap px-3 py-2 text-right font-mono font-semibold ${
                          row.flow === "IN"
                            ? "text-emerald-700"
                            : row.flow === "OUT"
                              ? "text-rose-700"
                              : "text-indigo-700"
                        }`}
                      >
                        {row.flow === "IN" ? "+" : row.flow === "OUT" ? "-" : ""}
                        {formatRupiah(row.amount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{row.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 3. Rekap Iuran Anggota 7 Bulan (INTI & DIVISI) */}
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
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
                        <p className="font-mono text-[11px] text-slate-400">{m.nim}</p>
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
                  ? "2. Rekap Setoran Profit Danus ke Inti"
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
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
                      <td className="whitespace-nowrap px-3 py-2 text-slate-500">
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
                {userRole === "INTI"
                  ? "4. Rekap Sesi & Modal Danus"
                  : "3. Rekap Seluruh Sesi Danus"}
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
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
                        <p className="text-[11px] text-slate-400">{d.sessionDate}</p>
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
                ({fineRows.length} tagihan non-void).
              </p>
            </div>
            <button
              type="button"
              onClick={exportFinesCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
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
                        <p className="text-[11px] text-slate-400">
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
                      <td className="px-3 py-2 text-slate-500">{f.notes}</td>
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 no-print"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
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
