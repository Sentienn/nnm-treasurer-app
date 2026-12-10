"use client";

import { useActionState, useMemo, useState } from "react";
import {
  CheckCircle2,
  XCircle,
  AlertCircle,
  Upload,
  Eye,
  Send,
  ArrowRightLeft,
  Sparkles,
  X,
} from "lucide-react";
import {
  approveExpenseOrTransferAction,
  checkExpenseReceiptAiAction,
  createExpenseOrTransferAction,
  getExpenseReceiptUrlAction,
  rejectExpenseOrTransferAction,
} from "@/lib/actions/expenses";
import { compressReceiptImage } from "@/lib/image-compression";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  ActionResult,
  AiVerificationStatus,
  CashAccountRow,
  DivisionRabSummary,
  ExpenseAndTransferRow,
  ExpenseTxStatus,
  ExpenseTxType,
  ReceiptAiCheckPayload,
  UserRole,
} from "@/lib/types";

interface ExpensesManagerProps {
  userRole: UserRole;
  userDivisionId: string | null;
  rabSummaries: DivisionRabSummary[];
  transactions: ExpenseAndTransferRow[];
  cashAccounts: CashAccountRow[];
}

function txTypeLabel(type: ExpenseTxType): string {
  switch (type) {
    case "RAB_EXPENSE":
      return "Pengeluaran RAB";
    case "REIMBURSE_REQUEST":
      return "Reimburse";
    case "INTERNAL_TRANSFER":
      return "Pindah Buku";
    case "DANUS_CAPITAL_SHORTFALL":
      return "Selisih Modal Danus";
    case "BANK_ADMIN_FEE":
      return "Admin Bank";
    case "OPENING_BALANCE":
      return "Saldo Awal";
  }
}

function statusBadge(status: ExpenseTxStatus): string {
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
        label: "AI: NOMINAL COCOK",
        className: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "MISMATCH":
      return {
        label: "AI: NOMINAL BERBEDA",
        className: "bg-rose-50 text-rose-700 border-rose-200",
      };
    case "UNREADABLE":
      return {
        label: "AI: STRUK TIDAK TERBACA",
        className: "bg-amber-50 text-amber-700 border-amber-200",
      };
    case "FAILED":
      return {
        label: "AI: GAGAL ANALISIS",
        className: "bg-slate-100 text-slate-600 border-slate-200",
      };
  }
}

export function ExpensesManager({
  userRole,
  userDivisionId,
  rabSummaries,
  transactions,
  cashAccounts,
}: ExpensesManagerProps) {
  const isInti = userRole === "INTI";
  const isDanus = userRole === "DANUS";

  const [tab, setTab] = useState<"PENDING" | "HISTORY" | "SUBMIT_RAB" | "TRANSFER">(
    isInti ? "PENDING" : isDanus ? "HISTORY" : "SUBMIT_RAB"
  );

  // RAB/Reimburse submission state
  const [rabTxType, setRabTxType] = useState<"RAB_EXPENSE" | "REIMBURSE_REQUEST">("RAB_EXPENSE");
  const [divisionId, setDivisionId] = useState<string>(
    userDivisionId ?? rabSummaries[0]?.id ?? ""
  );
  const [rabSourceAccountId, setRabSourceAccountId] = useState<string>(
    cashAccounts.find((a) => a.wallet_group === "INTI_WALLET")?.id ?? ""
  );
  const [rabAmount, setRabAmount] = useState<string>("");
  const [rabDesc, setRabDesc] = useState<string>("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptInfo, setReceiptInfo] = useState<string>("");
  const [isCompressing, setIsCompressing] = useState(false);

  // Internal transfer state (INTI only)
  const [transferSourceId, setTransferSourceId] = useState<string>(cashAccounts[0]?.id ?? "");
  const [transferTargetId, setTransferTargetId] = useState<string>(cashAccounts[1]?.id ?? "");
  const [transferAmount, setTransferAmount] = useState<string>("");
  const [transferDesc, setTransferDesc] = useState<string>("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<ActionResult | null>(null);

  // INTI review states
  const [approveTarget, setApproveTarget] = useState<ExpenseAndTransferRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ExpenseAndTransferRow | null>(null);
  const [receiptModal, setReceiptModal] = useState<{ txId: string; url: string } | null>(null);
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [checkingAiId, setCheckingAiId] = useState<string | null>(null);
  const [aiResultsByTx, setAiResultsByTx] = useState<Record<string, ReceiptAiCheckPayload>>({});

  const [approveState, approveAction, isApproving] = useActionState(
    approveExpenseOrTransferAction,
    null
  );
  const [rejectState, rejectAction, isRejecting] = useActionState(
    rejectExpenseOrTransferAction,
    null
  );

  const pendingList = useMemo(
    () => transactions.filter((t) => t.status === "PENDING"),
    [transactions]
  );
  const historyList = useMemo(
    () => transactions.filter((t) => t.status !== "PENDING"),
    [transactions]
  );

  const intiAccounts = useMemo(
    () => cashAccounts.filter((a) => a.wallet_group === "INTI_WALLET"),
    [cashAccounts]
  );

  async function handleReceiptChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setSubmitResult(null);
    if (!file) {
      setReceiptFile(null);
      setReceiptInfo("");
      return;
    }

    setIsCompressing(true);
    try {
      const compressed = await compressReceiptImage(file);
      setReceiptFile(compressed);
      setReceiptInfo(
        `${compressed.name} (${Math.ceil(compressed.size / 1024)} KB — terkompresi siap unggah)`
      );
    } catch (err) {
      setReceiptFile(null);
      setReceiptInfo("");
      setSubmitResult({
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengompres gambar struk.",
      });
    } finally {
      setIsCompressing(false);
    }
  }

  async function handleSubmitRab(e: React.FormEvent) {
    e.preventDefault();
    setSubmitResult(null);

    if (!receiptFile) {
      setSubmitResult({
        success: false,
        error: "Unggah foto struk bukti terkompresi (< 200 KB) terlebih dahulu.",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("txType", rabTxType);
      fd.set("divisionId", userDivisionId ?? divisionId);
      if (isInti && rabSourceAccountId) {
        fd.set("sourceAccountId", rabSourceAccountId);
      }
      fd.set("amount", rabAmount);
      fd.set("description", rabDesc);
      fd.set("receiptFile", receiptFile);

      const res = await createExpenseOrTransferAction(fd);
      setSubmitResult(res);
      if (res.success) {
        setRabAmount("");
        setRabDesc("");
        setReceiptFile(null);
        setReceiptInfo("");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSubmitTransfer(e: React.FormEvent) {
    e.preventDefault();
    setSubmitResult(null);

    if (!transferSourceId || !transferTargetId || transferSourceId === transferTargetId) {
      setSubmitResult({
        success: false,
        error: "Pilih akun sumber dan akun tujuan yang berbeda.",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("txType", "INTERNAL_TRANSFER");
      fd.set("sourceAccountId", transferSourceId);
      fd.set("targetAccountId", transferTargetId);
      fd.set("amount", transferAmount);
      fd.set("description", transferDesc);

      const res = await createExpenseOrTransferAction(fd);
      setSubmitResult(res);
      if (res.success) {
        setTransferAmount("");
        setTransferDesc("");
        setTab("PENDING");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleViewReceipt(txId: string) {
    setReceiptError(null);
    setLoadingReceiptId(txId);
    try {
      const res = await getExpenseReceiptUrlAction(txId);
      if (!res.success || !res.data?.signedUrl) {
        setReceiptError(res.error ?? "Gagal memuat foto struk.");
        return;
      }
      setReceiptModal({ txId, url: res.data.signedUrl });
    } finally {
      setLoadingReceiptId(null);
    }
  }

  async function handleCheckReceiptAi(txId: string) {
    setReceiptError(null);
    setCheckingAiId(txId);
    try {
      const res = await checkExpenseReceiptAiAction(txId);
      if (!res.success || !res.data) {
        setReceiptError(res.error ?? "Gagal menganalisis struk dengan AI.");
        return;
      }
      setAiResultsByTx((prev) => ({ ...prev, [txId]: res.data! }));
    } finally {
      setCheckingAiId(null);
    }
  }

  const renderTxList = (list: ExpenseAndTransferRow[], emptyText: string) => {
    if (list.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          {emptyText}
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {list.map((t) => (
          <div
            key={t.id}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge(
                      t.status
                    )}`}
                  >
                    {t.status}
                  </span>
                  <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                    {txTypeLabel(t.tx_type)}
                  </span>
                  {t.division?.name && (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      Divisi {t.division.name}
                    </span>
                  )}
                </div>

                <p className="text-sm font-semibold text-slate-900">{t.description}</p>

                <p className="text-xs text-slate-600">
                  {t.tx_type === "INTERNAL_TRANSFER" ? (
                    <>
                      Dari <strong>{t.source_account?.name ?? "-"}</strong> &rarr;{" "}
                      <strong>{t.target_account?.name ?? "-"}</strong>
                    </>
                  ) : t.source_account ? (
                    <>
                      Sumber dana: <strong>{t.source_account.name}</strong>
                    </>
                  ) : (
                    <>Sumber dana: Menunggu penentuan INTI</>
                  )}
                </p>

                <p className="text-[11px] text-slate-400">
                  Diajukan {t.requester?.full_name ?? "-"} · {formatWibDateTime(t.created_at)}
                  {t.approved_at && <> · Diproses {formatWibDateTime(t.approved_at)}</>}
                </p>

                {t.void_reason && (
                  <p className="text-xs font-medium text-rose-700">
                    Alasan Ditolak: {t.void_reason}
                  </p>
                )}
              </div>

              <div className="text-left sm:text-right">
                <p className="text-[11px] text-slate-500">Nominal</p>
                <p className="font-mono text-base font-bold text-slate-900">
                  {formatRupiah(t.amount)}
                </p>
              </div>
            </div>

            {/* Advisory Gemini AI Receipt Check Panel (INTI only) */}
            {isInti && aiResultsByTx[t.id] && (() => {
              const aiResult = aiResultsByTx[t.id];
              const badge = aiStatusBadge(aiResult.status);
              const detected = aiResult.analysis?.detected_amount ?? null;
              const diff =
                detected !== null ? Math.trunc(detected) - Math.trunc(aiResult.expectedAmount) : null;

              return (
                <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                      >
                        <Sparkles className="h-3 w-3" />
                        {badge.label}
                      </span>
                      {aiResult.analysis?.confidence && (
                        <span className="text-[11px] text-slate-600">
                          Keyakinan: <strong>{aiResult.analysis.confidence}</strong>
                        </span>
                      )}
                      {aiResult.analysis?.detected_bank_or_merchant && (
                        <span className="text-[11px] text-slate-600">
                          Toko/Merchant: <strong>{aiResult.analysis.detected_bank_or_merchant}</strong>
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400">Asisten AI (Advisory)</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px]">
                    <span className="text-slate-600">
                      Pengajuan:{" "}
                      <strong className="text-slate-900">
                        {formatRupiah(aiResult.expectedAmount)}
                      </strong>
                    </span>
                    <span className="text-slate-600">
                      Deteksi AI:{" "}
                      <strong
                        className={
                          aiResult.status === "MATCH"
                            ? "text-emerald-700"
                            : aiResult.status === "MISMATCH"
                              ? "text-rose-700"
                              : "text-slate-700"
                        }
                      >
                        {detected !== null ? formatRupiah(detected) : "Tidak terdeteksi"}
                      </strong>
                    </span>
                    {aiResult.status === "MISMATCH" && diff !== null && (
                      <span className="font-semibold text-rose-700">
                        Selisih: {diff > 0 ? `+${formatRupiah(diff)}` : formatRupiah(diff)}
                      </span>
                    )}
                  </div>

                  {aiResult.analysis?.notes && (
                    <p className="text-[11px] text-slate-700">{aiResult.analysis.notes}</p>
                  )}
                  {aiResult.errorMessage && (
                    <p className="text-[11px] text-amber-700">{aiResult.errorMessage}</p>
                  )}
                </div>
              );
            })()}

            {!isDanus && (t.receipt_image_path || (isInti && t.status === "PENDING")) && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                {t.receipt_image_path && (
                  <button
                    type="button"
                    disabled={loadingReceiptId === t.id}
                    onClick={() => handleViewReceipt(t.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {loadingReceiptId === t.id ? "Memuat..." : "Lihat Struk"}
                  </button>
                )}

                {isInti && t.status === "PENDING" && t.receipt_image_path && (
                  <button
                    type="button"
                    disabled={checkingAiId === t.id}
                    onClick={() => handleCheckReceiptAi(t.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {checkingAiId === t.id ? "Menganalisis AI..." : "Cek Struk dengan AI"}
                  </button>
                )}

                {isInti && t.status === "PENDING" && (
                  <>
                    <button
                      type="button"
                      onClick={() => setRejectTarget(t)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Tolak
                    </button>
                    <button
                      type="button"
                      onClick={() => setApproveTarget(t)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Setujui
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[submitResult, approveState, rejectState].map((st, idx) =>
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

      {/* RAB Budget Summary Cards (INTI & DIVISI) */}
      {!isDanus && rabSummaries.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-sm font-bold text-slate-900">Ringkasan Sisa Pagu RAB per Divisi</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rabSummaries.map((d) => {
              const usedTotal = d.used_approved + d.used_pending;
              const pct = d.rab_budget > 0 ? Math.min(100, Math.round((usedTotal / d.rab_budget) * 100)) : 0;
              return (
                <div
                  key={d.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-slate-900 truncate">{d.name}</p>
                    <span className="font-mono text-xs font-semibold text-slate-500">{pct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        pct >= 90 ? "bg-rose-500" : pct >= 70 ? "bg-amber-500" : "bg-emerald-500"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500">Sisa Pagu:</span>
                    <span className="font-mono font-bold text-emerald-700">
                      {formatRupiah(d.remaining_rab)}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500">
                    Pagu {formatRupiah(d.rab_budget)} · Terpakai {formatRupiah(d.used_approved)}
                    {d.used_pending > 0 ? ` · Pending ${formatRupiah(d.used_pending)}` : ""}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* DANUS Read-only View */}
      {isDanus && (
        <div className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            Riwayat Kekurangan Modal Danus ({transactions.length})
          </h2>
          {renderTxList(
            transactions,
            "Tidak ada catatan selisih kurang modal Danus (DANUS_CAPITAL_SHORTFALL)."
          )}
        </div>
      )}

      {/* INTI & DIVISI Tabs */}
      {!isDanus && (
        <>
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1">
            {isInti && (
              <button
                type="button"
                onClick={() => setTab("PENDING")}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  tab === "PENDING" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Antrean PENDING ({pendingList.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab("SUBMIT_RAB")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === "SUBMIT_RAB"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Ajukan RAB / Reimburse
            </button>
            {isInti && (
              <button
                type="button"
                onClick={() => setTab("TRANSFER")}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  tab === "TRANSFER"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Pindah Buku (INTI)
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab("HISTORY")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === "HISTORY" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Riwayat ({isInti ? historyList.length : transactions.length})
            </button>
          </div>

          {/* TAB: PENDING (INTI) */}
          {isInti && tab === "PENDING" &&
            renderTxList(pendingList, "Tidak ada antrean persetujuan PENDING saat ini.")}

          {/* TAB: SUBMIT RAB / REIMBURSE */}
          {tab === "SUBMIT_RAB" && (
            <form
              onSubmit={handleSubmitRab}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Ajukan Pengeluaran RAB / Reimburse
                </h2>
                <p className="text-xs text-slate-500">
                  Wajib melampirkan foto struk bukti terkompresi (&lt; 200 KB) dan tidak melebihi sisa pagu RAB divisi.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jenis Pengajuan *
                  </label>
                  <select
                    value={rabTxType}
                    onChange={(e) =>
                      setRabTxType(e.target.value as "RAB_EXPENSE" | "REIMBURSE_REQUEST")
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="RAB_EXPENSE">Pengeluaran RAB (RAB_EXPENSE)</option>
                    <option value="REIMBURSE_REQUEST">Reimburse (REIMBURSE_REQUEST)</option>
                  </select>
                </div>

                {isInti ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Divisi *
                    </label>
                    <select
                      value={divisionId}
                      onChange={(e) => setDivisionId(e.target.value)}
                      required
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {rabSummaries.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} (Sisa RAB: {formatRupiah(d.remaining_rab)})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nominal Pengajuan (Rp bulat) *
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      required
                      value={rabAmount}
                      onChange={(e) => setRabAmount(e.target.value)}
                      placeholder="Contoh: 150000"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900"
                    />
                  </div>
                )}
              </div>

              {isInti && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nominal Pengajuan (Rp bulat) *
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      required
                      value={rabAmount}
                      onChange={(e) => setRabAmount(e.target.value)}
                      placeholder="Contoh: 150000"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Rencana Akun Pencairan (Opsional)
                    </label>
                    <select
                      value={rabSourceAccountId}
                      onChange={(e) => setRabSourceAccountId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="">Tentukan saat persetujuan...</option>
                      {intiAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({formatRupiah(a.current_balance)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Deskripsi Keperluan *
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  maxLength={300}
                  value={rabDesc}
                  onChange={(e) => setRabDesc(e.target.value)}
                  placeholder="Contoh: Pembelian konsumsi & cetak banner acara seminar"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Foto Struk / Nota (Otomatis dikompres &lt; 200 KB) *
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                    <Upload className="h-4 w-4" />
                    {isCompressing ? "Mengompres..." : "Pilih Foto Struk"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleReceiptChange}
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
                  disabled={isSubmitting || isCompressing}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {isSubmitting ? "Mengirim..." : "Kirim Pengajuan"}
                </button>
              </div>
            </form>
          )}

          {/* TAB: INTERNAL TRANSFER (INTI ONLY) */}
          {isInti && tab === "TRANSFER" && (
            <form
              onSubmit={handleSubmitTransfer}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Pindah Buku Antar-Akun Kas (INTERNAL_TRANSFER)
                </h2>
                <p className="text-xs text-slate-500">
                  Khusus role INTI. Pengajuan pindah buku akan masuk antrean PENDING dan dieksekusi atomik saat disetujui.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Akun Sumber *
                  </label>
                  <select
                    value={transferSourceId}
                    onChange={(e) => setTransferSourceId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {cashAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        [{a.wallet_group}] {a.name} ({formatRupiah(a.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Akun Tujuan *
                  </label>
                  <select
                    value={transferTargetId}
                    onChange={(e) => setTransferTargetId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {cashAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        [{a.wallet_group}] {a.name} ({formatRupiah(a.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Pindah Buku (Rp bulat) *
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    required
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    placeholder="Contoh: 500000"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Keterangan *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={300}
                    value={transferDesc}
                    onChange={(e) => setTransferDesc(e.target.value)}
                    placeholder="Contoh: Tarik tunai operasional dari Bank Jago"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  {isSubmitting ? "Memproses..." : "Buat Pindah Buku (PENDING)"}
                </button>
              </div>
            </form>
          )}

          {/* TAB: HISTORY */}
          {tab === "HISTORY" &&
            renderTxList(
              isInti ? historyList : transactions,
              "Belum ada riwayat transaksi pengeluaran / pindah buku."
            )}
        </>
      )}

      {/* Modal: Approve Expense/Transfer (INTI only) */}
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
              <h3 className="text-base font-bold text-emerald-800">Setujui Transaksi</h3>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="txId" value={approveTarget.id} />

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
              <p className="font-bold text-slate-900">
                {txTypeLabel(approveTarget.tx_type)}{" "}
                {approveTarget.division?.name ? `— Divisi ${approveTarget.division.name}` : ""}
              </p>
              <p className="text-slate-600">{approveTarget.description}</p>
              <p className="font-mono font-bold text-slate-900">
                Nominal: {formatRupiah(approveTarget.amount)}
              </p>
            </div>

            {approveTarget.tx_type !== "INTERNAL_TRANSFER" ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Akun Kas Sumber Pencairan *
                </label>
                <select
                  name="sourceAccountId"
                  required
                  defaultValue={approveTarget.source_account_id ?? intiAccounts[0]?.id ?? ""}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {cashAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      [{a.wallet_group}] {a.name} ({formatRupiah(a.current_balance)})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                Memindahkan saldo dari{" "}
                <strong>{approveTarget.source_account?.name ?? "-"}</strong> ke{" "}
                <strong>{approveTarget.target_account?.name ?? "-"}</strong> secara atomik.
              </p>
            )}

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
                {isApproving ? "Menyetujui..." : "Konfirmasi Setujui"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Reject Expense/Transfer (INTI only) */}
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
              <h3 className="text-base font-bold text-rose-800">Tolak Pengajuan</h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="txId" value={rejectTarget.id} />

            <p className="text-xs text-slate-600">
              Pengajuan sebesar{" "}
              <strong className="font-mono">{formatRupiah(rejectTarget.amount)}</strong> akan
              berstatus <strong>REJECTED</strong> dan foto struk (jika ada) akan dihapus otomatis
              dari Storage.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Penolakan (Wajib) *
              </label>
              <textarea
                name="voidReason"
                rows={3}
                required
                minLength={3}
                maxLength={250}
                placeholder="Contoh: Nota tidak terbaca atau nominal tidak sesuai"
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

      {/* Modal: Signed URL Receipt Viewer */}
      {receiptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Struk Pengeluaran (Signed URL 10 Menit)
                </h3>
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
                alt="Foto struk pengeluaran"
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
