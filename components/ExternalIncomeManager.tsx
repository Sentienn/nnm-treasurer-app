"use client";

import { useMemo, useState } from "react";
import {
  PlusCircle,
  Upload,
  CheckCircle2,
  AlertCircle,
  Eye,
  X,
  Building2,
  Calendar,
} from "lucide-react";
import {
  getExternalIncomeReceiptUrlAction,
  recordExternalIncomeAction,
} from "@/lib/actions/external-income";
import { compressReceiptImage } from "@/lib/image-compression";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  ActionResult,
  CashAccountRow,
  ExternalIncomeCategory,
  ExternalIncomeRow,
  ExternalIncomeStatus,
  UserRole,
} from "@/lib/types";

interface ExternalIncomeManagerProps {
  userRole: UserRole;
  userDivisionName: string | null;
  incomes: ExternalIncomeRow[];
  targetAccounts: CashAccountRow[];
}

const CATEGORY_LABELS: Record<ExternalIncomeCategory, string> = {
  CAMPUS_FUND: "Dana Kampus",
  SPONSOR: "Sponsor",
  DONATION: "Donasi",
  OTHER: "Lainnya",
};

function statusBadge(status: ExternalIncomeStatus): string {
  switch (status) {
    case "PENDING":
      return "bg-amber-100 text-amber-800 border-amber-200";
    case "APPROVED":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "REJECTED":
      return "bg-rose-100 text-rose-800 border-rose-200";
    case "VOIDED":
      return "bg-slate-200 text-slate-700 border-slate-300";
  }
}

export function ExternalIncomeManager({
  userRole,
  userDivisionName,
  incomes,
  targetAccounts,
}: ExternalIncomeManagerProps) {
  const isInti = userRole === "INTI";
  const todayStr = new Date().toISOString().slice(0, 10);

  const [sourceName, setSourceName] = useState("");
  const [category, setCategory] = useState<ExternalIncomeCategory>("SPONSOR");
  const [amount, setAmount] = useState("");
  const [incomeDate, setIncomeDate] = useState(todayStr);
  const [notes, setNotes] = useState("");
  const [targetAccountId, setTargetAccountId] = useState(targetAccounts[0]?.id ?? "");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptInfo, setReceiptInfo] = useState("");
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);
  const [receiptModalUrl, setReceiptModalUrl] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  const effectiveTargetId = targetAccounts.some((a) => a.id === targetAccountId)
    ? targetAccountId
    : targetAccounts[0]?.id ?? "";

  const filteredIncomes = useMemo(() => {
    if (statusFilter === "ALL") return incomes;
    return incomes.filter((i) => i.status === statusFilter);
  }, [incomes, statusFilter]);

  const summary = useMemo(() => {
    let approvedTotal = 0;
    let pendingTotal = 0;
    let pendingCount = 0;
    for (const item of incomes) {
      if (item.status === "APPROVED") approvedTotal += item.amount;
      if (item.status === "PENDING") {
        pendingTotal += item.amount;
        pendingCount += 1;
      }
    }
    return { approvedTotal, pendingTotal, pendingCount };
  }, [incomes]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setResult(null);
    if (!file) {
      setReceiptFile(null);
      setReceiptInfo("");
      return;
    }

    setIsCompressing(true);
    try {
      const compressed = await compressReceiptImage(file);
      if (compressed.size > 200 * 1024) {
        throw new Error("Ukuran gambar setelah kompresi masih melebihi 200 KB.");
      }
      setReceiptFile(compressed);
      setReceiptInfo(
        `${compressed.name} (${Math.ceil(compressed.size / 1024)} KB — terkompresi siap unggah)`
      );
    } catch (err) {
      setReceiptFile(null);
      setReceiptInfo("");
      setResult({
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengompres bukti transaksi.",
      });
    } finally {
      setIsCompressing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);

    if (!receiptFile) {
      setResult({
        success: false,
        error: "Unggah foto bukti transaksi / nota (< 200 KB) terlebih dahulu.",
      });
      return;
    }

    if (isInti && !effectiveTargetId) {
      setResult({
        success: false,
        error: "Pilih akun dompet tujuan terlebih dahulu.",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("sourceName", sourceName);
      fd.set("category", category);
      fd.set("amount", amount);
      fd.set("incomeDate", incomeDate);
      fd.set("notes", notes);
      if (effectiveTargetId) {
        fd.set("targetAccountId", effectiveTargetId);
      }
      fd.set("receiptFile", receiptFile);

      const res = await recordExternalIncomeAction(fd);
      setResult(res);
      if (res.success) {
        setSourceName("");
        setAmount("");
        setNotes("");
        setReceiptFile(null);
        setReceiptInfo("");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleViewReceipt(incomeId: string) {
    setReceiptError(null);
    setLoadingReceiptId(incomeId);
    try {
      const res = await getExternalIncomeReceiptUrlAction(incomeId);
      if (!res.success || !res.data?.signedUrl) {
        setReceiptError(res.error ?? "Gagal memuat foto bukti transaksi.");
        return;
      }
      setReceiptModalUrl(res.data.signedUrl);
    } finally {
      setLoadingReceiptId(null);
    }
  }

  return (
    <div className="space-y-6">
      {result && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
            result.success
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {result.success ? (
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
          )}
          <span>{result.success ? result.message : result.error}</span>
        </div>
      )}

      {receiptError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
          <span>{receiptError}</span>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Total Pemasukan Eksternal Disetujui</p>
          <p className="mt-1 font-mono text-lg font-bold text-emerald-700">
            {formatRupiah(summary.approvedTotal)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">
            Menunggu Verifikasi INTI (Antrean /settlements)
          </p>
          <p className="mt-1 font-mono text-lg font-bold text-amber-700">
            {formatRupiah(summary.pendingTotal)}{" "}
            <span className="text-xs font-sans font-medium text-slate-500">
              ({summary.pendingCount} pengajuan)
            </span>
          </p>
        </div>
      </div>

      {/* Form Pencatatan */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <PlusCircle className="h-5 w-5 text-indigo-600" />
              <h2 className="text-base font-bold text-slate-900">
                {isInti
                  ? "Catat Pemasukan Eksternal Langsung (INTI)"
                  : `Ajukan Pemasukan Eksternal Divisi ${userDivisionName ?? ""}`}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {isInti
                ? "Dana kampus, sponsor, atau donasi langsung menambah saldo akun dompet pilihan dan tercatat di audit log."
                : "Dana eksternal divisi wajib disertai bukti transfer/nota (< 200 KB) dan masuk ke antrean verifikasi /settlements untuk disetujui INTI sebelum menambah saldo pusat."}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Sumber Dana *
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={150}
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              placeholder="Contoh: Dana Kemahasiswaan / Sponsor PT ABC / Donasi Alumni"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Kategori Sumber *
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExternalIncomeCategory)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="CAMPUS_FUND">Dana Kampus</option>
              <option value="SPONSOR">Sponsor</option>
              <option value="DONATION">Donasi</option>
              <option value="OTHER">Lainnya</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nominal (Rp bulat) *
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Contoh: 1500000"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Tanggal Pemasukan *
            </label>
            <input
              type="date"
              required
              value={incomeDate}
              onChange={(e) => setIncomeDate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {isInti
                ? "Akun Dompet Tujuan *"
                : "Usulan Akun Dompet Pusat (INTI_WALLET)"}
            </label>
            <select
              value={effectiveTargetId}
              onChange={(e) => setTargetAccountId(e.target.value)}
              required={isInti}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              {targetAccounts.length === 0 && (
                <option value="">Belum ada akun dompet aktif</option>
              )}
              {targetAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  [{acc.wallet_group}] {acc.name} ({formatRupiah(acc.current_balance)})
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Catatan / Keterangan *
            </label>
            <textarea
              rows={2}
              required
              minLength={3}
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contoh: Pencairan tahap 1 proposal kegiatan NNM 18"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            Bukti Transaksi / Nota (Wajib, otomatis dikompres &lt; 200 KB) *
          </label>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
              <Upload className="h-4 w-4" />
              {isCompressing ? "Mengompres..." : "Pilih Foto Bukti"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
            {receiptInfo && (
              <span className="text-xs text-emerald-700 font-medium">{receiptInfo}</span>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting || isCompressing || (isInti && !effectiveTargetId)}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
          >
            {isSubmitting
              ? "Menyimpan..."
              : isInti
                ? "Simpan & Tambah Saldo"
                : "Kirim ke Antrean /settlements"}
          </button>
        </div>
      </form>

      {/* Filter & Riwayat */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">Riwayat Pemasukan Eksternal</h2>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">Semua Status ({incomes.length})</option>
            <option value="PENDING">PENDING</option>
            <option value="APPROVED">APPROVED</option>
            <option value="REJECTED">REJECTED</option>
          </select>
        </div>

        {filteredIncomes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Belum ada catatan pemasukan eksternal.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredIncomes.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge(
                          item.status
                        )}`}
                      >
                        {item.status}
                      </span>
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                        {CATEGORY_LABELS[item.category]}
                      </span>
                      {item.division?.name && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          <Building2 className="h-3 w-3" />
                          {item.division.name}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-900">{item.source_name}</p>
                    {item.notes && <p className="text-xs text-slate-600">{item.notes}</p>}
                    <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        Tanggal: {item.income_date}
                      </span>
                      <span>·</span>
                      <span>
                        Tujuan: <strong>{item.target_account?.name ?? "Menunggu pilihan INTI"}</strong>
                      </span>
                      <span>·</span>
                      <span>Dicatat oleh {item.submitter?.full_name ?? "-"}</span>
                      <span>({formatWibDateTime(item.created_at)})</span>
                    </p>
                    {item.rejection_reason && (
                      <p className="text-xs font-medium text-rose-700">
                        Alasan Ditolak: {item.rejection_reason}
                      </p>
                    )}
                  </div>

                  <div className="text-left sm:text-right">
                    <p className="text-[11px] text-slate-500">Nominal</p>
                    <p className="font-mono text-base font-bold text-emerald-700">
                      +{formatRupiah(item.amount)}
                    </p>
                  </div>
                </div>

                {item.receipt_image_path && (
                  <div className="flex justify-end border-t border-slate-100 pt-2.5">
                    <button
                      type="button"
                      disabled={loadingReceiptId === item.id}
                      onClick={() => handleViewReceipt(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {loadingReceiptId === item.id ? "Memuat..." : "Lihat Bukti Transaksi"}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal: Signed URL Receipt Viewer */}
      {receiptModalUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Bukti Pemasukan Eksternal (Signed URL)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Akses privat sementara langsung dari bucket receipts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModalUrl(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 flex items-center justify-center max-h-[70vh]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={receiptModalUrl}
                alt="Bukti pemasukan eksternal"
                className="max-h-[68vh] w-auto object-contain"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setReceiptModalUrl(null)}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
