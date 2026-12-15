"use client";

import { useActionState, useMemo, useState } from "react";
import {
  Send,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Eye,
  Upload,
  Banknote,
  Building2,
  Sparkles,
  RefreshCw,
  X,
} from "lucide-react";
import {
  approveSettlementBatchAction,
  createDanusSettlementBatchAction,
  createSettlementBatchAction,
  getSettlementReceiptUrlAction,
  rejectSettlementBatchAction,
  rescanSettlementAiAction,
} from "@/lib/actions/settlements";
import {
  approveExternalIncomeAction,
  getExternalIncomeReceiptUrlAction,
  rejectExternalIncomeAction,
} from "@/lib/actions/external-income";
import { compressReceiptImage } from "@/lib/image-compression";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  ActionResult,
  AiVerificationStatus,
  CashAccountRow,
  DivisionRow,
  ExternalIncomeRow,
  MemberPaymentRow,
  ReceiptAiCheckPayload,
  SettlementBatchRow,
  SettlementBatchStatus,
  SettlementMethod,
  UserRole,
} from "@/lib/types";

interface SettlementsManagerProps {
  userRole: UserRole;
  userDivisionId: string | null;
  jagoAccountInfo: string;
  collectedPayments: MemberPaymentRow[];
  batches: SettlementBatchRow[];
  externalIncomes?: ExternalIncomeRow[];
  divisiAccounts: CashAccountRow[];
  danusAccounts: CashAccountRow[];
  intiAccounts: CashAccountRow[];
  divisions: DivisionRow[];
}

function batchStatusBadge(status: SettlementBatchStatus): string {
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

function aiStatusBadge(status: AiVerificationStatus): { label: string; className: string } {
  switch (status) {
    case "MATCH":
      return {
        label: "AI: COCOK",
        className: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "MISMATCH":
      return {
        label: "AI: SELISIH",
        className: "bg-rose-50 text-rose-700 border-rose-200",
      };
    case "UNREADABLE":
      return {
        label: "AI: TIDAK TERBACA",
        className: "bg-amber-50 text-amber-700 border-amber-200",
      };
    case "FAILED":
      return {
        label: "AI: GAGAL",
        className: "bg-slate-100 text-slate-600 border-slate-200",
      };
  }
}

export function SettlementsManager({
  userRole,
  userDivisionId,
  jagoAccountInfo,
  collectedPayments,
  batches,
  externalIncomes = [],
  divisiAccounts,
  danusAccounts,
  intiAccounts,
  divisions,
}: SettlementsManagerProps) {
  const isInti = userRole === "INTI";
  const isDanus = userRole === "DANUS";

  // DANUS profit settlement state
  const [danusSourceAccountId, setDanusSourceAccountId] = useState<string>(
    danusAccounts[0]?.id ?? ""
  );
  const [danusAmount, setDanusAmount] = useState<string>("");

  // Submission state (used by DIVISI for TRANSFER_JAGO, or INTI for CASH_EMERGENCY_INTI)
  const [selectedDivisionId, setSelectedDivisionId] = useState<string>(
    userDivisionId ?? divisions[0]?.id ?? ""
  );
  const [selectedPaymentIds, setSelectedPaymentIds] = useState<string[]>([]);
  const [sourceAccountId, setSourceAccountId] = useState<string>("");
  const [targetAccountId, setTargetAccountId] = useState<string>("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofInfo, setProofInfo] = useState<string>("");
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);
  const [submitResult, setSubmitResult] = useState<ActionResult | null>(null);

  // INTI review states
  const [batchTab, setBatchTab] = useState<"PENDING" | "EXTERNAL" | "HISTORY" | "EMERGENCY">("PENDING");
  const [approveTarget, setApproveTarget] = useState<SettlementBatchRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<SettlementBatchRow | null>(null);
  const [approveExtTarget, setApproveExtTarget] = useState<ExternalIncomeRow | null>(null);
  const [rejectExtTarget, setRejectExtTarget] = useState<ExternalIncomeRow | null>(null);
  const [receiptModal, setReceiptModal] = useState<{
    batchId: string;
    url: string;
  } | null>(null);
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [rescanningId, setRescanningId] = useState<string | null>(null);
  const [aiDetailsByBatch, setAiDetailsByBatch] = useState<Record<string, ReceiptAiCheckPayload>>(
    {}
  );

  const [approveState, approveAction, isApproving] = useActionState(
    approveSettlementBatchAction,
    null
  );
  const [rejectState, rejectAction, isRejecting] = useActionState(
    rejectSettlementBatchAction,
    null
  );
  const [approveExtState, approveExtAction, isApprovingExt] = useActionState(
    approveExternalIncomeAction,
    null
  );
  const [rejectExtState, rejectExtAction, isRejectingExt] = useActionState(
    rejectExternalIncomeAction,
    null
  );

  const pendingExternalIncomes = useMemo(
    () => externalIncomes.filter((i) => i.status === "PENDING"),
    [externalIncomes]
  );

  // Scoped payments for submission
  const activeDivisionId = isInti ? selectedDivisionId : userDivisionId;
  const eligiblePayments = useMemo(
    () =>
      collectedPayments.filter(
        (p) => !activeDivisionId || p.member?.division_id === activeDivisionId
      ),
    [collectedPayments, activeDivisionId]
  );

  const eligibleSourceAccounts = useMemo(
    () =>
      divisiAccounts.filter(
        (a) => a.is_active && (!activeDivisionId || a.division_id === activeDivisionId)
      ),
    [divisiAccounts, activeDivisionId]
  );

  const intiCashAccounts = useMemo(
    () => intiAccounts.filter((a) => a.is_active && a.account_type === "CASH"),
    [intiAccounts]
  );

  const activeIntiAccounts = useMemo(
    () => intiAccounts.filter((a) => a.is_active),
    [intiAccounts]
  );

  // Effective selected IDs restricted to current division
  const validSelectedIds = useMemo(() => {
    const eligibleSet = new Set(eligiblePayments.map((p) => p.id));
    return selectedPaymentIds.filter((id) => eligibleSet.has(id));
  }, [selectedPaymentIds, eligiblePayments]);

  const selectedTotal = useMemo(() => {
    const selectedSet = new Set(validSelectedIds);
    return eligiblePayments
      .filter((p) => selectedSet.has(p.id))
      .reduce((sum, p) => sum + Math.trunc(p.amount), 0);
  }, [eligiblePayments, validSelectedIds]);

  const effectiveSourceAccountId = eligibleSourceAccounts.some((a) => a.id === sourceAccountId)
    ? sourceAccountId
    : eligibleSourceAccounts[0]?.id ?? "";

  const effectiveDanusSourceAccountId = danusAccounts.some((a) => a.id === danusSourceAccountId)
    ? danusSourceAccountId
    : danusAccounts[0]?.id ?? "";

  const selectedDanusAccount = useMemo(
    () => danusAccounts.find((a) => a.id === effectiveDanusSourceAccountId) ?? null,
    [danusAccounts, effectiveDanusSourceAccountId]
  );

  const targetAccountPool = isInti ? intiCashAccounts : activeIntiAccounts;
  const effectiveTargetAccountId = targetAccountPool.some((a) => a.id === targetAccountId)
    ? targetAccountId
    : targetAccountPool[0]?.id ?? "";

  const pendingBatches = useMemo(
    () => batches.filter((b) => b.status === "PENDING"),
    [batches]
  );
  const historyBatches = useMemo(
    () => batches.filter((b) => b.status !== "PENDING"),
    [batches]
  );

  function togglePayment(id: string) {
    setSelectedPaymentIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleAllEligible() {
    if (validSelectedIds.length === eligiblePayments.length) {
      setSelectedPaymentIds([]);
    } else {
      setSelectedPaymentIds(eligiblePayments.map((p) => p.id));
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setSubmitResult(null);
    if (!file) {
      setProofFile(null);
      setProofInfo("");
      return;
    }

    setIsCompressing(true);
    try {
      const compressed = await compressReceiptImage(file);
      setProofFile(compressed);
      setProofInfo(
        `${compressed.name} (${Math.ceil(compressed.size / 1024)} KB — terkompresi siap unggah)`
      );
    } catch (err) {
      setProofFile(null);
      setProofInfo("");
      setSubmitResult({
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengompres gambar.",
      });
    } finally {
      setIsCompressing(false);
    }
  }

  async function handleSubmitBatch(e: React.FormEvent, method: SettlementMethod) {
    e.preventDefault();
    setSubmitResult(null);

    if (validSelectedIds.length === 0) {
      setSubmitResult({
        success: false,
        error: "Pilih minimal 1 item pembayaran untuk disetorkan.",
      });
      return;
    }

    if (!effectiveSourceAccountId || !effectiveTargetAccountId) {
      setSubmitResult({
        success: false,
        error:
          method === "CASH_EMERGENCY_INTI"
            ? "Akun sumber divisi dan akun tujuan INTI_WALLET bertipe CASH wajib tersedia."
            : "Akun sumber divisi dan akun tujuan Inti wajib dipilih.",
      });
      return;
    }

    if (method === "TRANSFER_JAGO" && !proofFile) {
      setSubmitResult({
        success: false,
        error: "Unggah 1 foto bukti transfer Bank Jago terlebih dahulu.",
      });
      return;
    }

    setIsSubmittingBatch(true);
    try {
      const fd = new FormData();
      for (const id of validSelectedIds) {
        fd.append("paymentIds", id);
      }
      fd.set("sourceAccountId", effectiveSourceAccountId);
      fd.set("targetAccountId", effectiveTargetAccountId);
      fd.set("method", method);
      if (proofFile && method === "TRANSFER_JAGO") {
        fd.set("proofFile", proofFile);
      }

      const res = await createSettlementBatchAction(fd);
      setSubmitResult(res);
      if (res.success) {
        setSelectedPaymentIds([]);
        setProofFile(null);
        setProofInfo("");
      }
    } finally {
      setIsSubmittingBatch(false);
    }
  }

  async function handleSubmitDanusBatch(e: React.FormEvent) {
    e.preventDefault();
    setSubmitResult(null);

    if (!effectiveDanusSourceAccountId || !effectiveTargetAccountId) {
      setSubmitResult({
        success: false,
        error: "Akun sumber DANUS_WALLET dan akun tujuan INTI_WALLET wajib dipilih.",
      });
      return;
    }

    const parsedAmount = Number(danusAmount);
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
      setSubmitResult({
        success: false,
        error: "Nominal setoran profit Danus harus berupa bilangan bulat lebih dari Rp 0.",
      });
      return;
    }

    if (!proofFile) {
      setSubmitResult({
        success: false,
        error: "Unggah 1 foto bukti transfer Bank Jago terlebih dahulu.",
      });
      return;
    }

    setIsSubmittingBatch(true);
    try {
      const fd = new FormData();
      fd.set("sourceAccountId", effectiveDanusSourceAccountId);
      fd.set("targetAccountId", effectiveTargetAccountId);
      fd.set("amount", String(parsedAmount));
      fd.set("method", "TRANSFER_JAGO");
      fd.set("proofFile", proofFile);

      const res = await createDanusSettlementBatchAction(fd);
      setSubmitResult(res);
      if (res.success) {
        setDanusAmount("");
        setProofFile(null);
        setProofInfo("");
      }
    } finally {
      setIsSubmittingBatch(false);
    }
  }

  async function handleViewReceipt(batchId: string) {
    setReceiptError(null);
    setLoadingReceiptId(batchId);
    try {
      const res = await getSettlementReceiptUrlAction(batchId);
      if (!res.success || !res.data?.signedUrl) {
        setReceiptError(res.error ?? "Gagal memuat foto bukti transfer.");
        return;
      }
      setReceiptModal({ batchId, url: res.data.signedUrl });
    } finally {
      setLoadingReceiptId(null);
    }
  }

  async function handleViewExternalReceipt(incomeId: string) {
    setReceiptError(null);
    setLoadingReceiptId(incomeId);
    try {
      const res = await getExternalIncomeReceiptUrlAction(incomeId);
      if (!res.success || !res.data?.signedUrl) {
        setReceiptError(res.error ?? "Gagal memuat foto bukti pemasukan eksternal.");
        return;
      }
      setReceiptModal({ batchId: incomeId, url: res.data.signedUrl });
    } finally {
      setLoadingReceiptId(null);
    }
  }

  async function handleRescanAi(batchId: string) {
    setReceiptError(null);
    setRescanningId(batchId);
    try {
      const res = await rescanSettlementAiAction(batchId);
      if (!res.success) {
        setReceiptError(res.error ?? "Gagal memindai ulang bukti dengan AI.");
        return;
      }
      if (res.data) {
        setAiDetailsByBatch((prev) => ({ ...prev, [batchId]: res.data! }));
      }
    } finally {
      setRescanningId(null);
    }
  }

  const renderBatchSubmissionForm = (method: SettlementMethod) => (
    <form
      onSubmit={(e) => handleSubmitBatch(e, method)}
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {method === "CASH_EMERGENCY_INTI"
              ? "Mode Darurat INTI: Terima Tunai Langsung"
              : "Ajukan Setoran Tahap 2 (Transfer Bank Jago)"}
          </h2>
          <p className="text-xs text-slate-500">
            {method === "CASH_EMERGENCY_INTI"
              ? "Khusus role INTI: kumpulkan item COLLECTED_DIVISI tanpa bukti transfer, wajib masuk ke akun INTI_WALLET bertipe CASH."
              : `Rekening tujuan: ${jagoAccountInfo}`}
          </p>
        </div>

        <div className="rounded-xl bg-slate-900 px-3.5 py-2 text-right text-white">
          <p className="text-[10px] uppercase tracking-wider text-slate-300">
            Total Dipilih ({validSelectedIds.length} item)
          </p>
          <p className="font-mono text-base font-bold">{formatRupiah(selectedTotal)}</p>
        </div>
      </div>

      {isInti && (
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Pilih Divisi Sumber *
          </label>
          <select
            value={selectedDivisionId}
            onChange={(e) => {
              setSelectedDivisionId(e.target.value);
              setSelectedPaymentIds([]);
            }}
            className="w-full sm:w-72 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Selectable COLLECTED_DIVISI items */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">
            Item Pembayaran Belum Disetor ({eligiblePayments.length})
          </p>
          {eligiblePayments.length > 0 && (
            <button
              type="button"
              onClick={toggleAllEligible}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
            >
              {validSelectedIds.length === eligiblePayments.length
                ? "Batalkan Semua"
                : "Pilih Semua"}
            </button>
          )}
        </div>

        {eligiblePayments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-500">
            Tidak ada pembayaran berstatus COLLECTED_DIVISI yang menunggu disetor pada divisi ini.
          </div>
        ) : (
          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
            {eligiblePayments.map((p) => {
              const checked = validSelectedIds.includes(p.id);
              return (
                <label
                  key={p.id}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer transition ${
                    checked ? "bg-indigo-50/60" : "bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePayment(p.id)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">
                        {p.member?.full_name ?? "Anggota"}{" "}
                        <span className="font-normal text-slate-500">
                          ({p.fee_type}
                          {p.period_month ? ` Bln ${p.period_month}` : ""})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {p.payment_method} · {formatWibDateTime(p.created_at)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono font-bold text-slate-900">
                    {formatRupiah(p.amount)}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Account selectors */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Akun Sumber (DIVISI_WALLET) *
          </label>
          <select
            value={effectiveSourceAccountId}
            onChange={(e) => setSourceAccountId(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            {eligibleSourceAccounts.length === 0 && (
              <option value="">Tidak ada akun DIVISI_WALLET aktif</option>
            )}
            {eligibleSourceAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} (Saldo: {formatRupiah(a.current_balance)})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            {method === "CASH_EMERGENCY_INTI"
              ? "Akun Tujuan INTI (Wajib Tipe CASH) *"
              : "Akun Tujuan (INTI_WALLET) *"}
          </label>
          <select
            value={effectiveTargetAccountId}
            onChange={(e) => setTargetAccountId(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            {targetAccountPool.length === 0 && (
              <option value="">
                {method === "CASH_EMERGENCY_INTI"
                  ? "Belum ada akun INTI_WALLET bertipe CASH"
                  : "Belum ada akun INTI_WALLET aktif"}
              </option>
            )}
            {targetAccountPool.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} [{a.account_type}]
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Proof upload (mandatory for TRANSFER_JAGO) */}
      {method === "TRANSFER_JAGO" && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            Foto Bukti Transfer Bank Jago (Otomatis dikompres &lt; 200 KB) *
          </label>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
              <Upload className="h-4 w-4" />
              {isCompressing ? "Mengompres..." : "Pilih Gambar Bukti"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
            {proofInfo && <span className="text-xs text-emerald-700 font-medium">{proofInfo}</span>}
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={
            isSubmittingBatch ||
            isCompressing ||
            validSelectedIds.length === 0 ||
            !effectiveSourceAccountId ||
            !effectiveTargetAccountId
          }
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
        >
          {method === "CASH_EMERGENCY_INTI" ? (
            <Banknote className="h-4 w-4" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          {isSubmittingBatch
            ? "Mengirim Batch..."
            : method === "CASH_EMERGENCY_INTI"
              ? "Buat Batch Tunai Darurat (PENDING)"
              : "Kirim Batch Setoran"}
        </button>
      </div>
    </form>
  );

  const renderBatchList = (list: SettlementBatchRow[], emptyText: string) => {
    if (list.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          {emptyText}
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {list.map((b) => (
          <div
            key={b.id}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${batchStatusBadge(
                      b.status
                    )}`}
                  >
                    {b.status}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      b.source_wallet === "DANUS_WALLET"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    <Building2 className="h-3 w-3" />
                    {b.source_wallet === "DANUS_WALLET"
                      ? "Profit Danus"
                      : b.division?.name ?? "-"}
                  </span>
                  <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                    {b.method === "CASH_EMERGENCY_INTI"
                      ? "Tunai Darurat INTI"
                      : "Transfer Bank Jago"}
                  </span>
                </div>

                <p className="text-xs text-slate-600">
                  Dari <strong>{b.source_account?.name ?? "-"}</strong> &rarr;{" "}
                  <strong>{b.target_account?.name ?? "-"}</strong>
                  {typeof b.payment_count === "number" ? ` · ${b.payment_count} item` : ""}
                </p>
                <p className="text-[11px] text-slate-500">
                  Diajukan oleh {b.submitter?.full_name ?? "-"} · {formatWibDateTime(b.created_at)}
                  {b.verified_at && (
                    <> · Diverifikasi {formatWibDateTime(b.verified_at)}</>
                  )}
                </p>
                {b.rejection_reason && (
                  <p className="text-xs font-medium text-rose-700">
                    Alasan Ditolak: {b.rejection_reason}
                  </p>
                )}
              </div>

              <div className="text-left sm:text-right">
                <p className="text-[11px] text-slate-500">Total Setoran</p>
                <p className="font-mono text-base font-bold text-slate-900">
                  {formatRupiah(b.total_amount)}
                </p>
                {b.admin_fee_deduction > 0 && (
                  <p className="text-[11px] text-slate-500 font-mono">
                    Admin: -{formatRupiah(b.admin_fee_deduction)} · Bersih:{" "}
                    <strong>{formatRupiah(b.net_received)}</strong>
                  </p>
                )}
              </div>
            </div>

            {/* Advisory Gemini AI Verification Indicator */}
            {b.method === "TRANSFER_JAGO" && (b.ai_verification_status || aiDetailsByBatch[b.id]) && (() => {
              const live = aiDetailsByBatch[b.id];
              const aiStatus = live?.status ?? b.ai_verification_status;
              const detectedAmount = live
                ? live.analysis?.detected_amount ?? null
                : b.ai_detected_amount;
              if (!aiStatus) return null;
              const badge = aiStatusBadge(aiStatus);
              const diff =
                detectedAmount !== null ? Math.trunc(detectedAmount) - Math.trunc(b.total_amount) : null;

              return (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                      >
                        <Sparkles className="h-3 w-3" />
                        {badge.label}
                      </span>
                      {live?.analysis?.confidence && (
                        <span className="text-[11px] text-slate-500">
                          Keyakinan: <strong>{live.analysis.confidence}</strong>
                        </span>
                      )}
                      {live?.analysis?.detected_bank_or_merchant && (
                        <span className="text-[11px] text-slate-600">
                          Bank/Sumber: <strong>{live.analysis.detected_bank_or_merchant}</strong>
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400">Asisten AI (Advisory)</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px]">
                    <span className="text-slate-600">
                      Input: <strong className="text-slate-900">{formatRupiah(b.total_amount)}</strong>
                    </span>
                    <span className="text-slate-600">
                      Deteksi AI:{" "}
                      <strong
                        className={
                          aiStatus === "MATCH"
                            ? "text-emerald-700"
                            : aiStatus === "MISMATCH"
                              ? "text-rose-700"
                              : "text-slate-700"
                        }
                      >
                        {detectedAmount !== null ? formatRupiah(detectedAmount) : "Tidak terdeteksi"}
                      </strong>
                    </span>
                    {aiStatus === "MISMATCH" && diff !== null && (
                      <span className="font-semibold text-rose-700">
                        Selisih: {diff > 0 ? `+${formatRupiah(diff)}` : formatRupiah(diff)}
                      </span>
                    )}
                  </div>

                  {live?.analysis?.notes && (
                    <p className="text-[11px] text-slate-600">{live.analysis.notes}</p>
                  )}
                  {live?.errorMessage && (
                    <p className="text-[11px] text-amber-700">{live.errorMessage}</p>
                  )}
                </div>
              );
            })()}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
              {b.proof_image_path && (
                <button
                  type="button"
                  disabled={loadingReceiptId === b.id}
                  onClick={() => handleViewReceipt(b.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Eye className="h-3.5 w-3.5" />
                  {loadingReceiptId === b.id ? "Memuat..." : "Lihat Bukti Transfer"}
                </button>
              )}

              {isInti && b.status === "PENDING" && b.proof_image_path && (
                <button
                  type="button"
                  disabled={rescanningId === b.id}
                  onClick={() => handleRescanAi(b.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${rescanningId === b.id ? "animate-spin" : ""}`}
                  />
                  {rescanningId === b.id ? "Memindai AI..." : "Pindai Ulang AI"}
                </button>
              )}

              {isInti && b.status === "PENDING" && (
                <>
                  <button
                    type="button"
                    onClick={() => setRejectTarget(b)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Tolak Setoran
                  </button>
                  <button
                    type="button"
                    onClick={() => setApproveTarget(b)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Setujui Setoran
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderExternalIncomeList = (list: ExternalIncomeRow[], emptyText: string) => {
    if (list.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          {emptyText}
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {list.map((inc) => (
          <div
            key={inc.id}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${batchStatusBadge(
                      inc.status
                    )}`}
                  >
                    {inc.status}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Pemasukan Eksternal ({inc.category})
                  </span>
                  {inc.division?.name && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      <Building2 className="h-3 w-3" />
                      {inc.division.name}
                    </span>
                  )}
                </div>
                <p className="text-sm font-bold text-slate-900">{inc.source_name}</p>
                {inc.notes && <p className="text-xs text-slate-600">{inc.notes}</p>}
                <p className="text-[11px] text-slate-500">
                  Tanggal: {inc.income_date} · Diajukan oleh {inc.submitter?.full_name ?? "-"} ·{" "}
                  {formatWibDateTime(inc.created_at)}
                  {inc.target_account?.name && (
                    <> · Tujuan: <strong>{inc.target_account.name}</strong></>
                  )}
                </p>
                {inc.rejection_reason && (
                  <p className="text-xs font-medium text-rose-700">
                    Alasan Ditolak: {inc.rejection_reason}
                  </p>
                )}
              </div>

              <div className="text-left sm:text-right">
                <p className="text-[11px] text-slate-500">Nominal Eksternal</p>
                <p className="font-mono text-base font-bold text-emerald-700">
                  +{formatRupiah(inc.amount)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
              {inc.receipt_image_path && (
                <button
                  type="button"
                  disabled={loadingReceiptId === inc.id}
                  onClick={() => handleViewExternalReceipt(inc.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Eye className="h-3.5 w-3.5" />
                  {loadingReceiptId === inc.id ? "Memuat..." : "Lihat Bukti"}
                </button>
              )}

              {isInti && inc.status === "PENDING" && (
                <>
                  <button
                    type="button"
                    onClick={() => setRejectExtTarget(inc)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Tolak
                  </button>
                  <button
                    type="button"
                    onClick={() => setApproveExtTarget(inc)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Setujui &amp; Tambah Saldo Pusat
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[submitResult, approveState, rejectState, approveExtState, rejectExtState].map((st, idx) =>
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

      {/* DANUS View: Net Profit Settlement Form + Danus Batch History */}
      {isDanus && (
        <>
          <form
            onSubmit={handleSubmitDanusBatch}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
          >
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Ajukan Setoran Profit Bersih Danus (Transfer Bank Jago)
              </h2>
              <p className="text-xs text-slate-500">
                Rekening tujuan Inti: {jagoAccountInfo}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Akun Sumber (DANUS_WALLET) *
                </label>
                <select
                  value={effectiveDanusSourceAccountId}
                  onChange={(e) => setDanusSourceAccountId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {danusAccounts.length === 0 && (
                    <option value="">Belum ada akun DANUS_WALLET aktif</option>
                  )}
                  {danusAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} (Saldo: {formatRupiah(a.current_balance)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Akun Tujuan (INTI_WALLET) *
                </label>
                <select
                  value={effectiveTargetAccountId}
                  onChange={(e) => setTargetAccountId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {activeIntiAccounts.length === 0 && (
                    <option value="">Belum ada akun INTI_WALLET aktif</option>
                  )}
                  {activeIntiAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} [{a.account_type}]
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Nominal Profit Bersih Disetor (Rp bulat) *
                </label>
                {selectedDanusAccount && selectedDanusAccount.current_balance > 0 && (
                  <button
                    type="button"
                    onClick={() => setDanusAmount(String(selectedDanusAccount.current_balance))}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                  >
                    Isi Penuh ({formatRupiah(selectedDanusAccount.current_balance)})
                  </button>
                )}
              </div>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                required
                value={danusAmount}
                onChange={(e) => setDanusAmount(e.target.value)}
                placeholder="Contoh: 250000"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Foto Bukti Transfer Bank Jago (Otomatis dikompres &lt; 200 KB) *
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                  <Upload className="h-4 w-4" />
                  {isCompressing ? "Mengompres..." : "Pilih Gambar Bukti"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                {proofInfo && <span className="text-xs text-emerald-700 font-medium">{proofInfo}</span>}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={
                  isSubmittingBatch ||
                  isCompressing ||
                  !effectiveDanusSourceAccountId ||
                  !effectiveTargetAccountId ||
                  !danusAmount
                }
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
              >
                <Send className="h-4 w-4" />
                {isSubmittingBatch ? "Mengirim Batch..." : "Kirim Setoran Profit Danus"}
              </button>
            </div>
          </form>

          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">Riwayat Setoran Profit Danus</h2>
            {renderBatchList(batches, "Belum ada riwayat setoran profit Danus.")}
          </div>
        </>
      )}

      {/* DIVISI View: Submission Form + Own Batch History + External Income Queue */}
      {!isInti && !isDanus && (
        <>
          {renderBatchSubmissionForm("TRANSFER_JAGO")}
          {externalIncomes.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">
                Antrean &amp; Riwayat Pemasukan Eksternal Divisi
              </h2>
              {renderExternalIncomeList(
                externalIncomes,
                "Belum ada pengajuan pemasukan eksternal divisi."
              )}
            </div>
          )}
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">Riwayat Setoran Divisi Anda</h2>
            {renderBatchList(batches, "Belum ada riwayat batch setoran untuk divisi Anda.")}
          </div>
        </>
      )}

      {/* INTI View: Pending Queue / External Incomes / History / Emergency Cash Tab */}
      {isInti && (
        <>
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setBatchTab("PENDING")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                batchTab === "PENDING"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Antrean Setoran ({pendingBatches.length})
            </button>
            <button
              type="button"
              onClick={() => setBatchTab("EXTERNAL")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                batchTab === "EXTERNAL"
                  ? "bg-emerald-700 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Pemasukan Eksternal ({pendingExternalIncomes.length} PENDING)
            </button>
            <button
              type="button"
              onClick={() => setBatchTab("HISTORY")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                batchTab === "HISTORY"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Riwayat ({historyBatches.length})
            </button>
            <button
              type="button"
              onClick={() => setBatchTab("EMERGENCY")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                batchTab === "EMERGENCY"
                  ? "bg-amber-600 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Terima Tunai Langsung (Darurat)
            </button>
          </div>

          {batchTab === "PENDING" && (
            <div className="space-y-5">
              {pendingExternalIncomes.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-emerald-900">
                    Pemasukan Eksternal Divisi Menunggu Verifikasi ({pendingExternalIncomes.length})
                  </h3>
                  {renderExternalIncomeList(
                    pendingExternalIncomes,
                    "Tidak ada pemasukan eksternal PENDING."
                  )}
                </div>
              )}
              {renderBatchList(pendingBatches, "Tidak ada antrean setoran PENDING saat ini.")}
            </div>
          )}

          {batchTab === "EXTERNAL" &&
            renderExternalIncomeList(
              externalIncomes,
              "Belum ada pengajuan pemasukan eksternal divisi."
            )}

          {batchTab === "HISTORY" &&
            renderBatchList(historyBatches, "Belum ada riwayat setoran yang diproses.")}

          {batchTab === "EMERGENCY" && renderBatchSubmissionForm("CASH_EMERGENCY_INTI")}
        </>
      )}

      {/* Modal: Approve Batch (INTI only) */}
      {isInti && approveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await approveAction(fd);
              setApproveTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-emerald-800">Setujui Batch Setoran</h3>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="batchId" value={approveTarget.id} />

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
              <p className="font-bold text-slate-900">
                {approveTarget.source_wallet === "DANUS_WALLET"
                  ? "Setoran Profit Danus"
                  : `Divisi ${approveTarget.division?.name ?? "-"}`}
              </p>
              <p className="text-slate-600">
                Akun Sumber: <strong>{approveTarget.source_account?.name ?? "-"}</strong>
              </p>
              <p className="text-slate-600">
                Total Setoran:{" "}
                <strong className="font-mono text-slate-900">
                  {formatRupiah(approveTarget.total_amount)}
                </strong>
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Akun Tujuan INTI_WALLET{" "}
                  {approveTarget.method === "CASH_EMERGENCY_INTI" ? "(Wajib CASH)" : ""} *
                </label>
                <select
                  name="targetAccountId"
                  required
                  defaultValue={approveTarget.target_account_id ?? ""}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {(approveTarget.method === "CASH_EMERGENCY_INTI"
                    ? intiCashAccounts
                    : activeIntiAccounts
                  ).map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} [{acc.account_type}] ({formatRupiah(acc.current_balance)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Potongan Biaya Admin Bank (Rp)
                </label>
                <input
                  name="adminFeeDeduction"
                  type="number"
                  min={0}
                  max={Math.max(0, approveTarget.total_amount - 1)}
                  step={1}
                  defaultValue={0}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Jika &gt; Rp 0, otomatis dicatat ke jurnal BANK_ADMIN_FEE dan saldo Inti ditambah
                  nominal bersih.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isApproving}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {isApproving ? "Memproses..." : "Konfirmasi Setujui"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Reject Batch (INTI only) */}
      {isInti && rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await rejectAction(fd);
              setRejectTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-rose-800">Tolak Batch Setoran</h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="batchId" value={rejectTarget.id} />

            <p className="text-xs text-slate-600">
              Seluruh item pembayaran pada batch ini (
              <strong className="font-mono">{formatRupiah(rejectTarget.total_amount)}</strong>) akan
              dikembalikan ke status <strong>COLLECTED_DIVISI</strong> dan foto bukti transfer akan
              dihapus otomatis dari Storage.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Penolakan (Wajib) *
              </label>
              <textarea
                name="rejectionReason"
                rows={3}
                required
                placeholder="Contoh: Nominal transfer tidak sesuai atau foto bukti buram"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isRejecting}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {isRejecting ? "Menolak..." : "Konfirmasi Tolak"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Approve External Income (INTI only) */}
      {isInti && approveExtTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await approveExtAction(fd);
              setApproveExtTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-emerald-800">
                Setujui Pemasukan Eksternal Divisi
              </h3>
              <button
                type="button"
                onClick={() => setApproveExtTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="incomeId" value={approveExtTarget.id} />

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
              <p className="font-bold text-slate-900">{approveExtTarget.source_name}</p>
              <p className="text-slate-600">
                Divisi: <strong>{approveExtTarget.division?.name ?? "-"}</strong> · Nominal:{" "}
                <strong className="font-mono text-emerald-700">
                  +{formatRupiah(approveExtTarget.amount)}
                </strong>
              </p>
              {approveExtTarget.notes && (
                <p className="text-slate-500">{approveExtTarget.notes}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Akun Dompet Pusat Tujuan (INTI_WALLET) *
              </label>
              <select
                name="targetAccountId"
                required
                defaultValue={approveExtTarget.target_account_id ?? activeIntiAccounts[0]?.id ?? ""}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {activeIntiAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} [{acc.account_type}] ({formatRupiah(acc.current_balance)})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setApproveExtTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isApprovingExt || activeIntiAccounts.length === 0}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {isApprovingExt ? "Memproses..." : "Setujui & Tambah Saldo"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Reject External Income (INTI only) */}
      {isInti && rejectExtTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await rejectExtAction(fd);
              setRejectExtTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-rose-800">
                Tolak Pemasukan Eksternal Divisi
              </h3>
              <button
                type="button"
                onClick={() => setRejectExtTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="incomeId" value={rejectExtTarget.id} />

            <p className="text-xs text-slate-600">
              Pengajuan <strong>{rejectExtTarget.source_name}</strong> (
              <strong className="font-mono">{formatRupiah(rejectExtTarget.amount)}</strong>) akan
              ditolak dan bukti transaksi akan dihapus otomatis dari Storage.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Penolakan (Wajib) *
              </label>
              <textarea
                name="rejectionReason"
                rows={3}
                required
                minLength={3}
                maxLength={250}
                placeholder="Contoh: Dana belum masuk mutasi rekening atau bukti buram"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectExtTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isRejectingExt}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {isRejectingExt ? "Menolak..." : "Konfirmasi Tolak"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Signed URL Receipt Viewer */}
      {receiptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Bukti Transfer (Signed URL 10 Menit)</h3>
                <p className="text-[11px] text-slate-500">
                  Akses privat sementara langsung dari bucket receipts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 flex items-center justify-center max-h-[70vh]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={receiptModal.url}
                alt="Bukti transfer setoran"
                className="max-h-[68vh] w-auto object-contain"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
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
