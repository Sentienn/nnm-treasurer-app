"use client";

import { useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, ClipboardCheck, Eye, X, XCircle } from "lucide-react";
import { auditExpenseBatchAction } from "@/lib/actions/expenses";
import { formatRupiah } from "@/lib/format";
import type {
  ActionResult,
  CashAccountRow,
  ExpenseBatchRow,
  ExpenseBatchStatus,
} from "@/lib/types";

interface ItemAuditDecisionState {
  status: "APPROVED" | "REJECTED";
  rejectionReason: string;
}

interface PartialAuditModalProps {
  batch: ExpenseBatchRow;
  cashAccounts: CashAccountRow[];
  loadingReceiptId: string | null;
  onViewReceipt: (itemId: string, itemLabel: string) => void;
  onClose: () => void;
  onSuccess: (result: ActionResult<unknown>) => void;
}

export function PartialAuditModal({
  batch,
  cashAccounts,
  loadingReceiptId,
  onViewReceipt,
  onClose,
  onSuccess,
}: PartialAuditModalProps) {
  const [auditDecisions, setAuditDecisions] = useState<Record<string, ItemAuditDecisionState>>(
    () => {
      const initial: Record<string, ItemAuditDecisionState> = {};
      for (const item of batch.items) {
        initial[item.id] = {
          status: "APPROVED",
          rejectionReason: "",
        };
      }
      return initial;
    }
  );
  const [auditSourceAccountId, setAuditSourceAccountId] = useState<string>(
    () =>
      cashAccounts.find((a) => a.wallet_group === "INTI_WALLET")?.id ?? cashAccounts[0]?.id ?? ""
  );
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditModalError, setAuditModalError] = useState<string | null>(null);

  const auditSummary = useMemo(() => {
    let approvedTotal = 0;
    let approvedCount = 0;
    let rejectedCount = 0;
    for (const item of batch.items) {
      const dec = auditDecisions[item.id]?.status ?? "APPROVED";
      if (dec === "APPROVED") {
        approvedTotal += item.amount;
        approvedCount += 1;
      } else {
        rejectedCount += 1;
      }
    }
    const nextStatus: ExpenseBatchStatus =
      approvedCount === batch.items.length
        ? "APPROVED"
        : approvedCount > 0
          ? "PARTIAL_APPROVED"
          : "REJECTED";
    return { approvedTotal, approvedCount, rejectedCount, nextStatus };
  }, [batch.items, auditDecisions]);

  const selectedAuditAccount = useMemo(
    () => cashAccounts.find((a) => a.id === auditSourceAccountId) ?? null,
    [cashAccounts, auditSourceAccountId]
  );

  async function handleSavePartialAudit(e: React.FormEvent) {
    e.preventDefault();
    setAuditModalError(null);

    const decisionsPayload = batch.items.map((item) => {
      const dec = auditDecisions[item.id] ?? { status: "APPROVED", rejectionReason: "" };
      return {
        item_id: item.id,
        status: dec.status,
        rejection_reason: dec.status === "REJECTED" ? dec.rejectionReason.trim() : undefined,
      };
    });

    for (const d of decisionsPayload) {
      if (d.status === "REJECTED" && (!d.rejection_reason || d.rejection_reason.length < 3)) {
        setAuditModalError(
          "Setiap item yang ditolak wajib diisi alasan penolakan minimal 3 karakter."
        );
        return;
      }
    }

    if (auditSummary.approvedTotal > 0) {
      if (!auditSourceAccountId) {
        setAuditModalError("Pilih akun dompet sumber dana untuk mencairkan nominal disetujui.");
        return;
      }
      if (selectedAuditAccount && selectedAuditAccount.current_balance < auditSummary.approvedTotal) {
        setAuditModalError(
          `Saldo akun "${selectedAuditAccount.name}" (${formatRupiah(
            selectedAuditAccount.current_balance
          )}) tidak mencukupi untuk pencairan ${formatRupiah(auditSummary.approvedTotal)}.`
        );
        return;
      }
    }

    setIsAuditing(true);
    try {
      const res = await auditExpenseBatchAction({
        batchId: batch.id,
        sourceAccountId: auditSummary.approvedTotal > 0 ? auditSourceAccountId : null,
        decisions: decisionsPayload,
      });

      if (!res.success) {
        setAuditModalError(res.error ?? "Gagal menyimpan hasil audit.");
        return;
      }

      onSuccess(res);
      onClose();
    } finally {
      setIsAuditing(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <form
        onSubmit={handleSavePartialAudit}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Audit Parsial Item-by-Item (INTI)
            </h3>
            <p className="text-xs text-slate-500">
              {batch.title} · Divisi {batch.division?.name ?? "-"}
              {batch.payee_name ? ` · Penerima: ${batch.payee_name}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body (Scrollable items) */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {auditModalError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
              <span>{auditModalError}</span>
            </div>
          )}

          <div className="space-y-3">
            {batch.items.map((item, idx) => {
              const dec = auditDecisions[item.id] ?? {
                status: "APPROVED",
                rejectionReason: "",
              };
              const isApproved = dec.status === "APPROVED";

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 transition ${
                    isApproved
                      ? "border-emerald-200 bg-emerald-50/30"
                      : "border-rose-200 bg-rose-50/40"
                  }`}
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-slate-900">
                        #{idx + 1} · {item.item_name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Tanggal Nota: <strong>{item.expense_date}</strong>
                        {item.description ? ` · ${item.description}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {formatRupiah(item.amount)}
                      </span>
                      {item.receipt_url && (
                        <button
                          type="button"
                          disabled={loadingReceiptId === item.id}
                          onClick={() => onViewReceipt(item.id, item.item_name)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {loadingReceiptId === item.id ? "Memuat..." : "Lihat Nota"}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Independent Decision Toggle */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setAuditDecisions((prev) => ({
                          ...prev,
                          [item.id]: { ...dec, status: "APPROVED" },
                        }))
                      }
                      className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                        isApproved
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Setujui (APPROVED)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAuditDecisions((prev) => ({
                          ...prev,
                          [item.id]: { ...dec, status: "REJECTED" },
                        }))
                      }
                      className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                        !isApproved
                          ? "border-rose-600 bg-rose-600 text-white"
                          : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Tolak (REJECTED)
                    </button>
                  </div>

                  {!isApproved && (
                    <div>
                      <label className="block text-[11px] font-semibold text-rose-800 mb-1">
                        Alasan Penolakan Item (Wajib, min. 3 karakter) *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={3}
                        maxLength={250}
                        value={dec.rejectionReason}
                        onChange={(e) =>
                          setAuditDecisions((prev) => ({
                            ...prev,
                            [item.id]: { ...dec, rejectionReason: e.target.value },
                          }))
                        }
                        placeholder="Contoh: Nota buram / item di luar kesepakatan RAB"
                        className="w-full rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Source Account Selector (required if approvedTotal > 0) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="text-slate-500">Ringkasan Hasil Audit</p>
                <p className="font-semibold text-slate-800">
                  {auditSummary.approvedCount} disetujui · {auditSummary.rejectedCount} ditolak
                  {" → "}Status Akhir:{" "}
                  <span className="font-bold text-indigo-700">{auditSummary.nextStatus}</span>
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-slate-500">Total Pencairan (approved_total)</p>
                <p className="font-mono text-lg font-bold text-emerald-700">
                  {formatRupiah(auditSummary.approvedTotal)}
                </p>
              </div>
            </div>

            {auditSummary.approvedTotal > 0 ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Akun Dompet Sumber Dana Pencairan *
                </label>
                <select
                  value={auditSourceAccountId}
                  onChange={(e) => setAuditSourceAccountId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {cashAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      [{a.wallet_group}] {a.name} — Saldo: {formatRupiah(a.current_balance)}
                    </option>
                  ))}
                </select>
                {selectedAuditAccount &&
                  selectedAuditAccount.current_balance < auditSummary.approvedTotal && (
                    <p className="mt-1 text-[11px] font-semibold text-rose-700">
                      Saldo akun terpilih ({formatRupiah(selectedAuditAccount.current_balance)})
                      kurang dari total pencairan ({formatRupiah(auditSummary.approvedTotal)}).
                    </p>
                  )}
              </div>
            ) : (
              <p className="text-xs text-rose-700 font-medium">
                Seluruh item ditolak: tidak ada pemotongan saldo dompet dan seluruh foto nota paket
                ini akan dihapus otomatis dari Storage.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={isAuditing}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <ClipboardCheck className="h-4 w-4" />
            {isAuditing ? "Menyimpan Audit..." : "Simpan Hasil Audit"}
          </button>
        </div>
      </form>
    </div>
  );
}
