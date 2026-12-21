"use client";

import { useActionState, useDeferredValue, useMemo, useState } from "react";
import {
  PlusCircle,
  Ban,
  CheckCircle2,
  AlertCircle,
  Search,
  History,
  Upload,
  Eye,
  Info,
  X,
} from "lucide-react";
import {
  getMemberPaymentReceiptUrlAction,
  recordMemberPaymentAction,
  recordMultiPeriodPaymentAction,
  voidMemberPaymentAction,
} from "@/lib/actions/cash";
import { getEffectiveFeeNominal, getMemberPaidAmount } from "@/lib/fees";
import { compressReceiptImage } from "@/lib/image-compression";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import { MemberSearchSelect } from "@/components/MemberSearchSelect";
import type {
  ActionResult,
  CashAccountRow,
  DivisionRow,
  FeeSettingsConfig,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
  PaymentFeeType,
  PaymentMethod,
  PaymentStatus,
  UserRole,
} from "@/lib/types";

interface CashManagerProps {
  userRole: UserRole;
  members: MemberRow[];
  divisions: DivisionRow[];
  waivers: MemberWaiverRow[];
  payments: MemberPaymentRow[];
  accounts: CashAccountRow[];
  settings: FeeSettingsConfig;
}

type CashRoutineFeeType = "KAS_PLENO" | "KAS_DIVISI" | "SERAGAM";

const FEE_TYPE_LABELS: Record<PaymentFeeType, string> = {
  KAS_PLENO: "Kas Pleno",
  KAS_DIVISI: "Kas Divisi",
  SERAGAM: "Seragam",
  FINE: "Denda",
  EXIT_SETTLEMENT: "Exit Settlement",
};

function paymentStatusBadge(status: PaymentStatus): string {
  switch (status) {
    case "COLLECTED_DIVISI":
      return "bg-emerald-100 text-emerald-800";
    case "SUBMITTED_TO_INTI":
      return "bg-amber-100 text-amber-800";
    case "VERIFIED_INTI":
      return "bg-indigo-100 text-indigo-800";
    case "VOIDED":
      return "bg-rose-100 text-rose-800 line-through";
  }
}

export function CashManager({
  userRole,
  members,
  divisions,
  waivers,
  payments,
  accounts,
  settings,
}: CashManagerProps) {
  const isInti = userRole === "INTI";
  const months = useMemo(
    () => Array.from({ length: settings.periodMonths }, (_, i) => i + 1),
    [settings.periodMonths]
  );

  // Per-division KAS_DIVISI tariff map
  const divisionKasMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of divisions) {
      map.set(d.id, Number(d.kas_divisi_nominal ?? settings.kasDivisiNominal));
    }
    return map;
  }, [divisions, settings.kasDivisiNominal]);

  // Filters
  const [search, setSearch] = useState("");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");
  const [matrixTab, setMatrixTab] = useState<"KAS_PLENO" | "KAS_DIVISI" | "HISTORY">("KAS_PLENO");

  // Record payment form states
  const [selectedMemberId, setSelectedMemberId] = useState<string>(members[0]?.id ?? "");
  const [feeType, setFeeType] = useState<CashRoutineFeeType>("KAS_PLENO");
  const [selectedPeriods, setSelectedPeriods] = useState<number[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("TRANSFER");
  const [cashAccountId, setCashAccountId] = useState<string>("");
  const [amountInput, setAmountInput] = useState<string>("");
  const [isHistorical, setIsHistorical] = useState<boolean>(false);
  const [historicalStatus, setHistoricalStatus] = useState<"VERIFIED_INTI" | "COLLECTED_DIVISI">(
    isInti ? "VERIFIED_INTI" : "COLLECTED_DIVISI"
  );
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofInfo, setProofInfo] = useState<string>("");
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmittingMulti, setIsSubmittingMulti] = useState(false);
  const [multiResult, setMultiResult] = useState<ActionResult | null>(null);

  const [voidTarget, setVoidTarget] = useState<MemberPaymentRow | null>(null);
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);
  const [receiptModalUrl, setReceiptModalUrl] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  const [seragamState, seragamAction, isRecordingSeragam] = useActionState(
    recordMemberPaymentAction,
    null
  );
  const [voidState, voidAction, isVoiding] = useActionState(voidMemberPaymentAction, null);

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) ?? null,
    [members, selectedMemberId]
  );

  const selectedDivisionKas = useMemo(() => {
    if (!selectedMember) return settings.kasDivisiNominal;
    return divisionKasMap.get(selectedMember.division_id) ?? settings.kasDivisiNominal;
  }, [selectedMember, divisionKasMap, settings.kasDivisiNominal]);

  // Period status list for selected member & KAS_PLENO / KAS_DIVISI
  const periodStatuses = useMemo(() => {
    if (!selectedMember || (feeType !== "KAS_PLENO" && feeType !== "KAS_DIVISI")) {
      return [];
    }
    return months.map((m) => {
      const expected = getEffectiveFeeNominal(
        waivers,
        selectedMember.id,
        feeType,
        m,
        settings,
        feeType === "KAS_DIVISI" ? selectedDivisionKas : undefined
      );
      const paid = getMemberPaidAmount(payments, selectedMember.id, feeType, m);
      const isPaid = expected === 0 || paid >= expected;
      const dueAmount = isPaid ? 0 : Math.max(0, expected - paid);
      return {
        month: m,
        expected,
        paid,
        isPaid,
        dueAmount,
      };
    });
  }, [selectedMember, feeType, months, waivers, payments, settings, selectedDivisionKas]);

  const unpaidPeriods = useMemo(
    () => periodStatuses.filter((p) => !p.isPaid && p.dueAmount > 0),
    [periodStatuses]
  );

  // Only keep checked periods that are still UNPAID
  const validSelectedPeriods = useMemo(() => {
    const unpaidSet = new Set(unpaidPeriods.map((p) => p.month));
    return selectedPeriods.filter((m) => unpaidSet.has(m)).sort((a, b) => a - b);
  }, [selectedPeriods, unpaidPeriods]);

  const lockedMultiTotal = useMemo(() => {
    const selectedSet = new Set(validSelectedPeriods);
    return unpaidPeriods
      .filter((p) => selectedSet.has(p.month))
      .reduce((sum, p) => sum + p.dueAmount, 0);
  }, [unpaidPeriods, validSelectedPeriods]);

  // Suggested remaining amount for SERAGAM
  const suggestedSeragamAmount = useMemo(() => {
    if (!selectedMember) return 0;
    const expected = getEffectiveFeeNominal(waivers, selectedMember.id, "SERAGAM", 1, settings);
    const paid = getMemberPaidAmount(payments, selectedMember.id, "SERAGAM");
    return Math.max(0, expected - paid);
  }, [selectedMember, waivers, payments, settings]);

  // Eligible cash accounts for the selected member
  const eligibleAccounts = useMemo(() => {
    if (!selectedMember) return [];
    return accounts.filter((acc) => {
      if (!acc.is_active) return false;
      if (acc.wallet_group === "DIVISI_WALLET") {
        return acc.division_id === selectedMember.division_id;
      }
      if (acc.wallet_group === "INTI_WALLET" && isInti) {
        return true;
      }
      return false;
    });
  }, [accounts, selectedMember, isInti]);

  const effectiveCashAccountId = eligibleAccounts.some((a) => a.id === cashAccountId)
    ? cashAccountId
    : eligibleAccounts[0]?.id ?? "";

  const deferredSearch = useDeferredValue(search);

  const filteredMembers = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return members.filter((m) => {
      if (divisionFilter !== "ALL" && m.division_id !== divisionFilter) return false;
      if (q) {
        return (
          m.full_name.toLowerCase().includes(q) ||
          m.nim.toLowerCase().includes(q) ||
          (m.division?.name ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [members, divisionFilter, deferredSearch]);

  const filteredPayments = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return payments.filter((p) => {
      if (divisionFilter !== "ALL" && p.member?.division_id !== divisionFilter) return false;
      if (q) {
        return (
          (p.member?.full_name ?? "").toLowerCase().includes(q) ||
          (p.member?.nim ?? "").toLowerCase().includes(q) ||
          p.fee_type.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [payments, divisionFilter, deferredSearch]);

  function togglePeriod(month: number) {
    setSelectedPeriods((prev) =>
      prev.includes(month) ? prev.filter((m) => m !== month) : [...prev, month]
    );
  }

  function handleSelectAllUnpaid() {
    if (validSelectedPeriods.length === unpaidPeriods.length) {
      setSelectedPeriods([]);
    } else {
      setSelectedPeriods(unpaidPeriods.map((p) => p.month));
    }
  }

  async function handleProofChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setMultiResult(null);
    if (!file) {
      setProofFile(null);
      setProofInfo("");
      return;
    }

    setIsCompressing(true);
    try {
      const compressed = await compressReceiptImage(file);
      if (compressed.size > 200 * 1024) {
        throw new Error("Ukuran foto bukti setelah kompresi masih di atas 200 KB.");
      }
      setProofFile(compressed);
      setProofInfo(
        `${compressed.name} (${Math.ceil(compressed.size / 1024)} KB — terkompresi siap unggah)`
      );
    } catch (err) {
      setProofFile(null);
      setProofInfo("");
      setMultiResult({
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengompres foto bukti.",
      });
    } finally {
      setIsCompressing(false);
    }
  }

  async function handleMultiPeriodSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMultiResult(null);

    if (!selectedMember) {
      setMultiResult({ success: false, error: "Pilih anggota terlebih dahulu." });
      return;
    }

    if (validSelectedPeriods.length === 0) {
      setMultiResult({
        success: false,
        error: "Centang minimal 1 periode UNPAID untuk dilunasi.",
      });
      return;
    }

    if (!isHistorical && !effectiveCashAccountId) {
      setMultiResult({
        success: false,
        error: "Pilih akun kas tujuan terlebih dahulu.",
      });
      return;
    }

    if (!isHistorical && paymentMethod !== "CASH" && !proofFile) {
      setMultiResult({
        success: false,
        error: "Unggah 1 foto bukti transfer/QRIS (< 200 KB) terlebih dahulu.",
      });
      return;
    }

    setIsSubmittingMulti(true);
    try {
      const fd = new FormData();
      fd.set("memberId", selectedMember.id);
      fd.set("feeType", feeType);
      for (const m of validSelectedPeriods) {
        fd.append("periodMonths", String(m));
      }
      fd.set("paymentMethod", paymentMethod);
      if (effectiveCashAccountId) {
        fd.set("cashAccountId", effectiveCashAccountId);
      }
      if (isHistorical) {
        fd.set("isHistorical", "true");
        fd.set("historicalStatus", historicalStatus);
      }
      if (proofFile) {
        fd.set("proofFile", proofFile);
      }

      const res = await recordMultiPeriodPaymentAction(fd);
      setMultiResult(res);
      if (res.success) {
        setSelectedPeriods([]);
        setProofFile(null);
        setProofInfo("");
      }
    } finally {
      setIsSubmittingMulti(false);
    }
  }

  async function handleViewPaymentReceipt(paymentId: string) {
    setReceiptError(null);
    setLoadingReceiptId(paymentId);
    try {
      const res = await getMemberPaymentReceiptUrlAction(paymentId);
      if (!res.success || !res.data?.signedUrl) {
        setReceiptError(res.error ?? "Gagal memuat bukti transfer.");
        return;
      }
      setReceiptModalUrl(res.data.signedUrl);
    } finally {
      setLoadingReceiptId(null);
    }
  }

  const isMultiPeriodFee = feeType === "KAS_PLENO" || feeType === "KAS_DIVISI";

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[multiResult, seragamState, voidState].map((st, idx) =>
        st ? (
          <div
            key={idx}
            className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
              st.success
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            {st.success ? (
              <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
            )}
            <span>{st.success ? st.message : st.error}</span>
          </div>
        ) : null
      )}

      {receiptError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
          <span>{receiptError}</span>
        </div>
      )}

      {/* Record Member Payment Form */}
      {isMultiPeriodFee ? (
        <form
          onSubmit={handleMultiPeriodSubmit}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2">
              <PlusCircle className="h-5 w-5 text-indigo-600" />
              <h2 className="text-base font-bold text-slate-900">
                Pelunasan Kas Multi-Periode (Tanpa Cicilan Parsial)
              </h2>
            </div>

            <div className="rounded-xl bg-slate-900 px-3.5 py-2 text-right text-white">
              <p className="text-[10px] uppercase tracking-wider text-slate-300">
                Total Terkunci ({validSelectedPeriods.length} periode)
              </p>
              <p className="font-mono text-base font-bold">{formatRupiah(lockedMultiTotal)}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Anggota Aktif *
              </label>
              <MemberSearchSelect
                members={members}
                value={selectedMemberId}
                required
                onChange={(memberId) => {
                  setSelectedMemberId(memberId);
                  setSelectedPeriods([]);
                  setMultiResult(null);
                }}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Jenis Kas *
              </label>
              <select
                required
                value={feeType}
                onChange={(e) => {
                  setFeeType(e.target.value as CashRoutineFeeType);
                  setSelectedPeriods([]);
                  setMultiResult(null);
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="KAS_PLENO">Kas Pleno ({formatRupiah(settings.kasPlenoNominal)}/bln)</option>
                <option value="KAS_DIVISI">
                  Kas Divisi ({selectedMember?.division?.name ?? "-"}:{" "}
                  {formatRupiah(selectedDivisionKas)}/bln)
                </option>
                <option value="SERAGAM">Seragam</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Metode Bayar *
              </label>
              <select
                required
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="TRANSFER">Transfer (TRANSFER)</option>
                <option value="QRIS">QRIS</option>
                <option value="CASH">Tunai (CASH)</option>
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Akun Kas Tujuan {!isHistorical ? "*" : "(Opsional untuk Historis)"}
              </label>
              <select
                required={!isHistorical}
                value={effectiveCashAccountId}
                onChange={(e) => setCashAccountId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {isHistorical && <option value="">— Tanpa Akun (Historis) —</option>}
                {eligibleAccounts.length === 0 && !isHistorical && (
                  <option value="">Belum ada akun kas aktif untuk divisi ini</option>
                )}
                {eligibleAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    [{acc.wallet_group === "INTI_WALLET" ? "INTI" : "DIVISI"}] {acc.name} (
                    {formatRupiah(acc.current_balance)})
                  </option>
                ))}
              </select>
              {!isHistorical && (
                <p className="mt-1 text-[11px] text-slate-500">
                  {isInti
                    ? "Memilih INTI_WALLET langsung mencatat status VERIFIED_INTI; memilih DIVISI_WALLET masuk antrean /settlements."
                    : "Pembayaran akan disimpan sebagai N baris COLLECTED_DIVISI (1 baris per bulan) dan masuk antrean setoran /settlements."}
                </p>
              )}
            </div>
          </div>

          {/* Period Multi-Select Checkboxes */}
          {selectedMember && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    Pilih Periode {FEE_TYPE_LABELS[feeType]} ({settings.periodMonths} Bulan)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Centang satu atau beberapa bulan <strong>UNPAID</strong>. Nominal otomatis
                    terkunci penuh tanpa cicilan parsial.
                  </p>
                </div>

                {unpaidPeriods.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSelectAllUnpaid}
                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition"
                  >
                    {validSelectedPeriods.length === unpaidPeriods.length
                      ? "Batalkan Semua"
                      : `Pilih Semua Sisa (${unpaidPeriods.length} bln)`}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {periodStatuses.map((p) => {
                  const checked = validSelectedPeriods.includes(p.month);
                  return (
                    <label
                      key={p.month}
                      className={`flex flex-col justify-between rounded-xl border p-2.5 text-xs transition ${
                        p.isPaid
                          ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 cursor-not-allowed opacity-85"
                          : checked
                            ? "border-indigo-500 bg-indigo-50 text-indigo-950 ring-1 ring-indigo-500 cursor-pointer"
                            : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 cursor-pointer"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold">Bln {p.month}</span>
                        {p.isPaid ? (
                          <span className="rounded bg-emerald-200/80 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                            PAID
                          </span>
                        ) : (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePeriod(p.month)}
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                        )}
                      </div>
                      <div className="mt-1.5">
                        <p className="font-mono text-[11px] font-semibold">
                          {p.isPaid ? (p.expected === 0 ? "Rp 0" : formatRupiah(p.paid)) : formatRupiah(p.dueAmount)}
                        </p>
                        {!p.isPaid && (
                          <span className="text-[10px] font-semibold text-rose-600">UNPAID</span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>

              {unpaidPeriods.length === 0 && (
                <p className="text-xs font-medium text-emerald-700">
                  Seluruh periode {FEE_TYPE_LABELS[feeType]} untuk {selectedMember.full_name} sudah
                  berstatus PAID.
                </p>
              )}
            </div>
          )}

          {/* Proof Image Upload (1x upload for all N period rows) */}
          {!isHistorical && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Foto Bukti Transfer / QRIS — Diunggah 1x untuk seluruh periode terpilih (&lt; 200 KB){" "}
                {paymentMethod !== "CASH" ? "*" : "(Opsional untuk Tunai)"}
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                  <Upload className="h-4 w-4" />
                  {isCompressing ? "Mengompres..." : "Pilih Gambar Bukti"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleProofChange}
                    className="hidden"
                  />
                </label>
                {proofInfo && (
                  <span className="text-xs text-emerald-700 font-medium">{proofInfo}</span>
                )}
              </div>
            </div>
          )}

          {/* Non-refundable Notice */}
          <div className="flex items-start gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-900">
            <Info className="h-4 w-4 mt-0.5 shrink-0 text-indigo-600" />
            <span>
              <strong>Aturan Non-Refundable:</strong> Pembayaran kas periode masa depan bersifat{" "}
              <em>non-refundable</em> apabila anggota keluar di tengah kepanitiaan. Kelebihan bayar
              periode masa depan otomatis diperhitungkan untuk memotong kewajiban{" "}
              <strong>Exit Settlement</strong> tanpa penarikan tunai dari akun kas.
            </span>
          </div>

          {/* Historical Toggle */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl bg-slate-50 border border-slate-200 p-3">
            <label className="inline-flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isHistorical}
                onChange={(e) => setIsHistorical(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span>
                <strong className="text-slate-900">Data Historis (Migrasi Awal)</strong> — Catat
                riwayat lunas sebelum sistem dipakai tanpa mengubah saldo akun kas saat ini.
              </span>
            </label>

            {isHistorical && isInti && (
              <select
                value={historicalStatus}
                onChange={(e) =>
                  setHistoricalStatus(e.target.value as "VERIFIED_INTI" | "COLLECTED_DIVISI")
                }
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="VERIFIED_INTI">Status: VERIFIED_INTI</option>
                <option value="COLLECTED_DIVISI">Status: COLLECTED_DIVISI</option>
              </select>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={
                isSubmittingMulti ||
                isCompressing ||
                members.length === 0 ||
                validSelectedPeriods.length === 0 ||
                lockedMultiTotal <= 0
              }
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
            >
              {isSubmittingMulti
                ? "Menyimpan..."
                : `Simpan Pelunasan (${validSelectedPeriods.length} Periode · ${formatRupiah(
                    lockedMultiTotal
                  )})`}
            </button>
          </div>
        </form>
      ) : (
        /* SERAGAM Form */
        <form
          action={seragamAction}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2">
              <PlusCircle className="h-5 w-5 text-indigo-600" />
              <h2 className="text-base font-bold text-slate-900">Catat Pembayaran Seragam</h2>
            </div>
            {selectedMember && (
              <span className="text-xs text-slate-500">
                Sisa tagihan seragam:{" "}
                <button
                  type="button"
                  onClick={() =>
                    setAmountInput(
                      suggestedSeragamAmount > 0 ? String(suggestedSeragamAmount) : ""
                    )
                  }
                  className="font-mono font-bold text-indigo-700 underline hover:text-indigo-900"
                >
                  {formatRupiah(suggestedSeragamAmount)}
                </button>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Anggota Aktif *
              </label>
              <MemberSearchSelect
                name="memberId"
                members={members}
                value={selectedMemberId}
                required
                onChange={(memberId) => {
                  setSelectedMemberId(memberId);
                  setAmountInput("");
                }}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Jenis Iuran *
              </label>
              <select
                name="feeType"
                required
                value={feeType}
                onChange={(e) => {
                  setFeeType(e.target.value as CashRoutineFeeType);
                  setAmountInput("");
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="KAS_PLENO">Kas Pleno</option>
                <option value="KAS_DIVISI">Kas Divisi</option>
                <option value="SERAGAM">Seragam</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nominal (Rp) *
              </label>
              <input
                name="amount"
                type="number"
                min={1}
                step={1}
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder={
                  suggestedSeragamAmount > 0 ? String(suggestedSeragamAmount) : "Contoh: 120000"
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Metode Bayar *
              </label>
              <select
                name="paymentMethod"
                required
                defaultValue="CASH"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="CASH">Tunai (CASH)</option>
                <option value="TRANSFER">Transfer (TRANSFER)</option>
                <option value="QRIS">QRIS</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Akun Kas Tujuan {!isHistorical ? "*" : "(Opsional untuk Historis)"}
              </label>
              <select
                name="cashAccountId"
                required={!isHistorical}
                defaultValue={eligibleAccounts[0]?.id ?? ""}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {isHistorical && <option value="">— Tanpa Akun (Historis) —</option>}
                {eligibleAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    [{acc.wallet_group === "INTI_WALLET" ? "INTI" : "DIVISI"}] {acc.name} (
                    {formatRupiah(acc.current_balance)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl bg-slate-50 border border-slate-200 p-3">
            <label className="inline-flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                name="isHistorical"
                checked={isHistorical}
                onChange={(e) => setIsHistorical(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span>
                <strong className="text-slate-900">Data Historis (Migrasi Awal)</strong> — Catat
                tanpa mengubah saldo akun kas saat ini.
              </span>
            </label>

            {isHistorical && isInti && (
              <select
                name="historicalStatus"
                defaultValue="VERIFIED_INTI"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="VERIFIED_INTI">Status: VERIFIED_INTI</option>
                <option value="COLLECTED_DIVISI">Status: COLLECTED_DIVISI</option>
              </select>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isRecordingSeragam || members.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
            >
              {isRecordingSeragam ? "Menyimpan..." : "Simpan Pembayaran Seragam"}
            </button>
          </div>
        </form>
      )}

      {/* Filter & View Tabs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 self-start">
          {(
            [
              { key: "KAS_PLENO", label: "Matriks Kas Pleno" },
              { key: "KAS_DIVISI", label: "Matriks Kas Divisi" },
              { key: "HISTORY", label: "Riwayat Transaksi" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setMatrixTab(tab.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                matrixTab === tab.key
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari anggota / NIM..."
              aria-label="Cari anggota di matriks atau riwayat kas"
              className="w-full sm:w-56 rounded-xl border border-slate-200 bg-white pl-9 pr-8 py-1.5 text-sm text-slate-900"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {isInti && (
            <select
              value={divisionFilter}
              onChange={(e) => setDivisionFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900"
            >
              <option value="ALL">Semua Divisi</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Matrix Table (Active Members Only) */}
      {matrixTab !== "HISTORY" ? (
        <>
          {/* Mobile Card View (< md) */}
          <div className="block md:hidden space-y-3">
            {filteredMembers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                Tidak ada anggota aktif yang sesuai filter.
              </div>
            ) : (
              filteredMembers.map((member) => {
                const memberDivKas =
                  divisionKasMap.get(member.division_id) ?? settings.kasDivisiNominal;
                const expectedSeragam = getEffectiveFeeNominal(
                  waivers,
                  member.id,
                  "SERAGAM",
                  1,
                  settings
                );
                const paidSeragam = getMemberPaidAmount(payments, member.id, "SERAGAM");
                const seragamDone = paidSeragam >= expectedSeragam && expectedSeragam > 0;

                return (
                  <div
                    key={member.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-slate-900 truncate">
                          {member.full_name}
                        </p>
                        <p className="text-xs text-slate-500">
                          <span className="font-mono">{member.nim}</span> ·{" "}
                          {member.division?.name ?? "-"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMemberId(member.id);
                          setFeeType(matrixTab);
                          setSelectedPeriods([]);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="shrink-0 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white active:scale-95 transition"
                      >
                        Bayar
                      </button>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {months.map((m) => {
                        const expected = getEffectiveFeeNominal(
                          waivers,
                          member.id,
                          matrixTab,
                          m,
                          settings,
                          matrixTab === "KAS_DIVISI" ? memberDivKas : undefined
                        );
                        const paid = getMemberPaidAmount(payments, member.id, matrixTab, m);
                        const isPaid = paid >= expected && expected > 0;
                        const isPartial = paid > 0 && paid < expected;
                        const isFree = expected === 0;

                        return (
                          <div
                            key={m}
                            className={`rounded-lg border px-2 py-1.5 text-center ${
                              isFree
                                ? "border-slate-200 bg-slate-50 text-slate-500"
                                : isPaid
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                  : isPartial
                                    ? "border-amber-200 bg-amber-50 text-amber-800"
                                    : "border-rose-200 bg-rose-50/70 text-rose-700"
                            }`}
                          >
                            <p className="text-[10px] font-semibold">Bln {m}</p>
                            <p className="text-[10px] font-bold">
                              {isFree
                                ? "Rp 0"
                                : isPaid
                                  ? "PAID"
                                  : isPartial
                                    ? `${Math.round((paid / expected) * 100)}%`
                                    : "UNPAID"}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
                      <span className="text-slate-500">Status Seragam</span>
                      {expectedSeragam === 0 ? (
                        <span className="text-slate-400 font-medium">Rp 0</span>
                      ) : seragamDone ? (
                        <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                          Lunas
                        </span>
                      ) : paidSeragam > 0 ? (
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 font-mono">
                          {formatRupiah(paidSeragam)}
                        </span>
                      ) : (
                        <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                          Belum
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="sticky left-0 z-10 bg-slate-50 px-3 py-3 text-left font-bold text-slate-700 min-w-[170px]">
                    Anggota Aktif
                  </th>
                  {months.map((m) => (
                    <th key={m} className="px-2.5 py-3 text-center font-bold text-slate-700">
                      Bln {m}
                    </th>
                  ))}
                  <th className="px-3 py-3 text-center font-bold text-slate-700">Seragam</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMembers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={months.length + 2}
                      className="px-4 py-8 text-center text-slate-500"
                    >
                      Tidak ada anggota aktif yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredMembers.map((member) => {
                    const memberDivKas =
                      divisionKasMap.get(member.division_id) ?? settings.kasDivisiNominal;
                    const expectedSeragam = getEffectiveFeeNominal(
                      waivers,
                      member.id,
                      "SERAGAM",
                      1,
                      settings
                    );
                    const paidSeragam = getMemberPaidAmount(payments, member.id, "SERAGAM");
                    const seragamDone = paidSeragam >= expectedSeragam && expectedSeragam > 0;

                    return (
                      <tr key={member.id} className="hover:bg-slate-50/70">
                        <td className="sticky left-0 z-10 bg-white px-3 py-2.5">
                          <p className="font-semibold text-slate-900 truncate max-w-[165px]">
                            {member.full_name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {member.division?.name ?? "-"}
                          </p>
                        </td>

                        {months.map((m) => {
                          const expected = getEffectiveFeeNominal(
                            waivers,
                            member.id,
                            matrixTab,
                            m,
                            settings,
                            matrixTab === "KAS_DIVISI" ? memberDivKas : undefined
                          );
                          const paid = getMemberPaidAmount(payments, member.id, matrixTab, m);
                          const isPaid = paid >= expected && expected > 0;
                          const isPartial = paid > 0 && paid < expected;
                          const isFree = expected === 0;

                          return (
                            <td key={m} className="px-2 py-2.5 text-center">
                              {isFree ? (
                                <span className="inline-block rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                  Rp 0
                                </span>
                              ) : isPaid ? (
                                <span
                                  title={`PAID: ${formatRupiah(paid)} / ${formatRupiah(expected)}`}
                                  className="inline-block rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800"
                                >
                                  PAID
                                </span>
                              ) : isPartial ? (
                                <span
                                  title={`Terbayar ${formatRupiah(paid)} / ${formatRupiah(expected)}`}
                                  className="inline-block rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 font-mono"
                                >
                                  {Math.round((paid / expected) * 100)}%
                                </span>
                              ) : (
                                <span
                                  title={`UNPAID (${formatRupiah(expected)})`}
                                  className="inline-block rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700"
                                >
                                  UNPAID
                                </span>
                              )}
                            </td>
                          );
                        })}

                        <td className="px-2.5 py-2.5 text-center">
                          {expectedSeragam === 0 ? (
                            <span className="text-[10px] text-slate-400">Rp 0</span>
                          ) : seragamDone ? (
                            <span className="inline-block rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              Lunas
                            </span>
                          ) : paidSeragam > 0 ? (
                            <span className="inline-block rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 font-mono">
                              {formatRupiah(paidSeragam)}
                            </span>
                          ) : (
                            <span className="inline-block rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-700">
                              Belum
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
        </>
      ) : (
        /* Payment History List */
        <div className="space-y-2.5">
          {filteredPayments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Belum ada riwayat pembayaran.
            </div>
          ) : (
            filteredPayments.map((p) => (
              <div
                key={p.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      {p.member?.full_name ?? "Anggota"}
                    </span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {FEE_TYPE_LABELS[p.fee_type]}
                      {p.period_month ? ` Bln ${p.period_month}` : ""}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${paymentStatusBadge(
                        p.status
                      )}`}
                    >
                      {p.status}
                    </span>
                    {p.is_historical && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-semibold text-purple-800">
                        <History className="h-3 w-3" />
                        Historis
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    {p.payment_method}
                    {p.cash_account ? ` · ${p.cash_account.name}` : ""}
                    {" · "}
                    {formatWibDateTime(p.created_at)}
                  </p>
                  {p.void_reason && (
                    <p className="text-xs text-rose-700">Alasan Void: {p.void_reason}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
                  <span
                    className={`font-mono text-sm font-bold ${
                      p.status === "VOIDED" ? "text-slate-400 line-through" : "text-slate-900"
                    }`}
                  >
                    {formatRupiah(p.amount)}
                  </span>

                  {p.proof_image_path && (
                    <button
                      type="button"
                      disabled={loadingReceiptId === p.id}
                      onClick={() => handleViewPaymentReceipt(p.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {loadingReceiptId === p.id ? "..." : "Bukti"}
                    </button>
                  )}

                  {isInti && p.status !== "VOIDED" && (
                    <button
                      type="button"
                      disabled={p.status === "SUBMITTED_TO_INTI"}
                      title={
                        p.status === "SUBMITTED_TO_INTI"
                          ? "Tolak batch setoran PENDING terlebih dahulu sebelum void"
                          : "Void pembayaran ini"
                      }
                      onClick={() => setVoidTarget(p)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Void
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Modal: Signed URL Receipt Viewer */}
      {receiptModalUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Bukti Pembayaran Kas (Signed URL)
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
                alt="Bukti pembayaran kas"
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

      {/* Modal: Void Payment (INTI only) */}
      {isInti && voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await voidAction(fd);
              setVoidTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-rose-800">Void Pembayaran</h3>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="paymentId" value={voidTarget.id} />

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
              <p className="font-bold text-slate-900">{voidTarget.member?.full_name}</p>
              <p className="text-slate-600">
                {FEE_TYPE_LABELS[voidTarget.fee_type]}
                {voidTarget.period_month ? ` Bulan ${voidTarget.period_month}` : ""} ·{" "}
                <strong className="font-mono">{formatRupiah(voidTarget.amount)}</strong>
              </p>
              <p className="text-slate-500">
                Status saat ini: <strong>{voidTarget.status}</strong>
                {voidTarget.is_historical
                  ? " (Historis — saldo akun kas tidak akan dikurangi)"
                  : " (Saldo akun kas terkait akan dikoreksi secara atomik)"}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Void (Wajib) *
              </label>
              <textarea
                name="voidReason"
                rows={3}
                required
                placeholder="Contoh: Salah input nominal atau duplikat pencatatan"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVoiding}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {isVoiding ? "Memproses..." : "Konfirmasi Void"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
