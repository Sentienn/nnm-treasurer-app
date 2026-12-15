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
  Plus,
  Trash2,
  ClipboardCheck,
  Filter,
  Loader2,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  approveExpenseOrTransferAction,
  auditExpenseBatchAction,
  checkExpenseReceiptAiAction,
  createExpenseBatchAction,
  createExpenseOrTransferAction,
  getBatchItemReceiptUrlAction,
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
  ExpenseBatchItemStatus,
  ExpenseBatchRow,
  ExpenseBatchStatus,
  ExpenseBatchType,
  ExpenseTxStatus,
  ExpenseTxType,
  ReceiptAiCheckPayload,
  ReceiptOcrDraft,
  UserRole,
} from "@/lib/types";

interface ExpensesManagerProps {
  userRole: UserRole;
  userDivisionId: string | null;
  rabSummaries: DivisionRabSummary[];
  expenseBatches: ExpenseBatchRow[];
  transactions: ExpenseAndTransferRow[];
  cashAccounts: CashAccountRow[];
}

interface DraftExpenseItem {
  localId: string;
  itemName: string;
  expenseDate: string;
  amount: string;
  description: string;
  file: File | null;
  fileSignature: string | null;
  fileInfo: string;
  isCompressing: boolean;
  isScanningAi: boolean;
  scannedSignature: string | null;
  aiNotice: { type: "success" | "fallback"; text: string } | null;
}

interface ItemAuditDecisionState {
  status: "APPROVED" | "REJECTED";
  rejectionReason: string;
}

function getTodayWibIso(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function createEmptyDraftItem(): DraftExpenseItem {
  return {
    localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    itemName: "",
    expenseDate: getTodayWibIso(),
    amount: "",
    description: "",
    file: null,
    fileSignature: null,
    fileInfo: "",
    isCompressing: false,
    isScanningAi: false,
    scannedSignature: null,
    aiNotice: null,
  };
}

function txTypeLabel(type: ExpenseTxType | ExpenseBatchType): string {
  switch (type) {
    case "RAB_EXPENSE":
      return "Pengeluaran RAB";
    case "REIMBURSE_REQUEST":
      return "Paket Reimburse";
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

function batchStatusBadge(status: ExpenseBatchStatus | ExpenseTxStatus | ExpenseBatchItemStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case "PENDING":
      return {
        label: "PENDING",
        className: "bg-amber-100 text-amber-800 border-amber-200",
      };
    case "PARTIAL_APPROVED":
      return {
        label: "DISETUJUI PARSIAL",
        className: "bg-sky-100 text-sky-800 border-sky-200",
      };
    case "APPROVED":
      return {
        label: "APPROVED",
        className: "bg-emerald-100 text-emerald-800 border-emerald-200",
      };
    case "REJECTED":
      return {
        label: "REJECTED",
        className: "bg-rose-100 text-rose-800 border-rose-200",
      };
    case "VOIDED":
      return {
        label: "VOIDED",
        className: "bg-slate-200 text-slate-700 border-slate-300",
      };
  }
}

function getRabProgressMeta(usedApproved: number, budget: number): {
  rawPct: number;
  barWidth: number;
  barColor: string;
  badgeClass: string;
  statusLabel: string;
} {
  if (budget <= 0) {
    if (usedApproved > 0) {
      return {
        rawPct: 100,
        barWidth: 100,
        barColor: "bg-rose-500",
        badgeClass: "bg-rose-100 text-rose-800 border-rose-200",
        statusLabel: "Kritis (> 90%)",
      };
    }
    return {
      rawPct: 0,
      barWidth: 0,
      barColor: "bg-emerald-500",
      badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
      statusLabel: "Pagu Belum Diatur",
    };
  }

  const rawPct = Math.round((usedApproved / budget) * 1000) / 10; // 1 decimal
  const barWidth = Math.min(100, Math.max(0, rawPct));

  // Progress Bar 3 Warna: Hijau (< 70%), Kuning (70% - 90%), Merah (> 90%)
  if (rawPct > 90) {
    return {
      rawPct,
      barWidth,
      barColor: "bg-rose-500",
      badgeClass: "bg-rose-100 text-rose-800 border-rose-200",
      statusLabel: rawPct > 100 ? "Melebihi Pagu" : "Kritis (> 90%)",
    };
  }
  if (rawPct >= 70) {
    return {
      rawPct,
      barWidth,
      barColor: "bg-amber-500",
      badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
      statusLabel: "Mendekati Batas",
    };
  }
  return {
    rawPct,
    barWidth,
    barColor: "bg-emerald-500",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
    statusLabel: "Aman (< 70%)",
  };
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
  expenseBatches,
  transactions,
  cashAccounts,
}: ExpensesManagerProps) {
  const isInti = userRole === "INTI";
  const isDanus = userRole === "DANUS";

  const [tab, setTab] = useState<"PENDING" | "SUBMIT_RAB" | "HISTORY" | "TRANSFER">(
    isInti ? "PENDING" : isDanus ? "HISTORY" : "SUBMIT_RAB"
  );

  // Filter per divisi untuk INTI
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");

  // Multi-item Batch Submission State
  const [batchType, setBatchType] = useState<ExpenseBatchType>("REIMBURSE_REQUEST");
  const [batchDivisionId, setBatchDivisionId] = useState<string>(
    userDivisionId ?? rabSummaries[0]?.id ?? ""
  );
  const [batchTitle, setBatchTitle] = useState<string>("");
  const [batchPayeeName, setBatchPayeeName] = useState<string>("");
  const [overrideBudgetNote, setOverrideBudgetNote] = useState<string>("");
  const [draftItems, setDraftItems] = useState<DraftExpenseItem[]>(() => [createEmptyDraftItem()]);

  // Internal transfer state (INTI only)
  const [transferSourceId, setTransferSourceId] = useState<string>(cashAccounts[0]?.id ?? "");
  const [transferTargetId, setTransferTargetId] = useState<string>(cashAccounts[1]?.id ?? "");
  const [transferAmount, setTransferAmount] = useState<string>("");
  const [transferDesc, setTransferDesc] = useState<string>("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<ActionResult<unknown> | null>(null);

  // Expand/collapse batch items in list
  const [expandedBatchIds, setExpandedBatchIds] = useState<Record<string, boolean>>({});

  // Partial Audit Modal State (INTI only)
  const [auditTarget, setAuditTarget] = useState<ExpenseBatchRow | null>(null);
  const [auditDecisions, setAuditDecisions] = useState<Record<string, ItemAuditDecisionState>>({});
  const [auditSourceAccountId, setAuditSourceAccountId] = useState<string>(
    cashAccounts.find((a) => a.wallet_group === "INTI_WALLET")?.id ?? cashAccounts[0]?.id ?? ""
  );
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditModalError, setAuditModalError] = useState<string | null>(null);

  // Legacy INTI review states (for INTERNAL_TRANSFER & legacy expenses_and_transfers)
  const [approveTarget, setApproveTarget] = useState<ExpenseAndTransferRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ExpenseAndTransferRow | null>(null);
  const [receiptModal, setReceiptModal] = useState<{ label: string; url: string } | null>(null);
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

  // Filtered batches & legacy transactions
  const filteredBatches = useMemo(() => {
    if (!isInti || divisionFilter === "ALL") return expenseBatches;
    return expenseBatches.filter((b) => b.division_id === divisionFilter);
  }, [expenseBatches, isInti, divisionFilter]);

  const pendingBatches = useMemo(
    () => filteredBatches.filter((b) => b.status === "PENDING"),
    [filteredBatches]
  );

  const historyBatches = useMemo(
    () => (isInti ? filteredBatches.filter((b) => b.status !== "PENDING") : filteredBatches),
    [filteredBatches, isInti]
  );

  const pendingLegacyTx = useMemo(
    () => transactions.filter((t) => t.status === "PENDING"),
    [transactions]
  );

  const historyLegacyTx = useMemo(
    () => (isInti ? transactions.filter((t) => t.status !== "PENDING") : transactions),
    [transactions, isInti]
  );

  const totalPendingCount = pendingBatches.length + pendingLegacyTx.length;

  const selectedDivisionSummary = useMemo(
    () => rabSummaries.find((d) => d.id === (userDivisionId ?? batchDivisionId)) ?? null,
    [rabSummaries, userDivisionId, batchDivisionId]
  );

  const draftPackageTotal = useMemo(() => {
    return draftItems.reduce((sum, item) => {
      const n = Number(item.amount);
      return sum + (Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
    }, 0);
  }, [draftItems]);

  const exceedsBudget = useMemo(() => {
    if (!selectedDivisionSummary) return false;
    return draftPackageTotal > selectedDivisionSummary.remaining_rab;
  }, [selectedDivisionSummary, draftPackageTotal]);

  const isDivisiBlockedByBudget = !isInti && exceedsBudget;

  // Helpers for multi-item form
  function updateDraftItem(localId: string, patch: Partial<DraftExpenseItem>) {
    setDraftItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
  }

  function addDraftItem() {
    setDraftItems((prev) => [...prev, createEmptyDraftItem()]);
  }

  function removeDraftItem(localId: string) {
    setDraftItems((prev) => (prev.length <= 1 ? prev : prev.filter((i) => i.localId !== localId)));
  }

  async function handleItemFileChange(localId: string, e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setActionFeedback(null);
    if (!file) {
      updateDraftItem(localId, {
        file: null,
        fileSignature: null,
        fileInfo: "",
        scannedSignature: null,
        aiNotice: null,
      });
      return;
    }

    const rawSig = `${file.name}:${file.size}:${file.lastModified}`;
    updateDraftItem(localId, { isCompressing: true, aiNotice: null });
    try {
      const compressed = await compressReceiptImage(file);
      updateDraftItem(localId, {
        file: compressed,
        fileSignature: rawSig,
        fileInfo: `${compressed.name} (${Math.ceil(compressed.size / 1024)} KB)`,
        scannedSignature: null,
        isCompressing: false,
      });
    } catch (err) {
      updateDraftItem(localId, {
        file: null,
        fileSignature: null,
        fileInfo: "",
        scannedSignature: null,
        isCompressing: false,
        aiNotice: {
          type: "fallback",
          text: err instanceof Error ? err.message : "Gagal mengompres gambar nota.",
        },
      });
    }
  }

  async function handleAiAutofillItem(item: DraftExpenseItem) {
    if (!item.file || !item.fileSignature) return;
    // Cegah klik ganda untuk file yang sama
    if (item.isScanningAi || item.scannedSignature === item.fileSignature) return;

    updateDraftItem(item.localId, { isScanningAi: true, aiNotice: null });
    try {
      const fd = new FormData();
      fd.set("file", item.file);

      const response = await fetch("/api/expenses/ocr-receipt", {
        method: "POST",
        body: fd,
      });

      const payload = (await response.json()) as {
        success?: boolean;
        fallback?: boolean;
        draft?: ReceiptOcrDraft;
        message?: string;
      };

      if (!payload.success || !payload.draft) {
        updateDraftItem(item.localId, {
          isScanningAi: false,
          scannedSignature: item.fileSignature,
          aiNotice: {
            type: "fallback",
            text:
              payload.message ??
              "AI Autofill tidak tersedia. Silakan lengkapi data nota secara manual.",
          },
        });
        return;
      }

      const draft = payload.draft;
      updateDraftItem(item.localId, {
        isScanningAi: false,
        scannedSignature: item.fileSignature,
        itemName: draft.item_name ? draft.item_name : item.itemName,
        expenseDate: draft.expense_date ? draft.expense_date : item.expenseDate,
        amount: draft.amount ? String(Math.trunc(draft.amount)) : item.amount,
        description: draft.notes && !item.description ? draft.notes : item.description,
        aiNotice: {
          type: "success",
          text:
            payload.message ??
            "Draf nota terisi otomatis oleh AI. Anda masih bisa mengedit seluruh kolom.",
        },
      });
    } catch {
      updateDraftItem(item.localId, {
        isScanningAi: false,
        scannedSignature: item.fileSignature,
        aiNotice: {
          type: "fallback",
          text: "Gagal menghubungi layanan AI Autofill. Silakan isi form secara manual.",
        },
      });
    }
  }

  async function handleSubmitBatch(e: React.FormEvent) {
    e.preventDefault();
    setActionFeedback(null);

    if (isDivisiBlockedByBudget) {
      setActionFeedback({
        success: false,
        error: "Pengajuan melebihi sisa pagu RAB divisi. Kurangi nominal atau hubungi Bendahara INTI.",
      });
      return;
    }

    if (exceedsBudget && isInti && overrideBudgetNote.trim().length < 5) {
      setActionFeedback({
        success: false,
        error: "Catatan otorisasi khusus (min. 5 karakter) wajib diisi untuk pengajuan melebihi pagu RAB.",
      });
      return;
    }

    for (let i = 0; i < draftItems.length; i += 1) {
      const it = draftItems[i];
      if (!it.file) {
        setActionFeedback({
          success: false,
          error: `Foto nota terkompresi (< 200 KB) wajib diunggah pada Item #${i + 1}.`,
        });
        return;
      }
      const amt = Number(it.amount);
      if (!Number.isInteger(amt) || amt <= 0) {
        setActionFeedback({
          success: false,
          error: `Nominal pada Item #${i + 1} harus bilangan bulat Rupiah > 0.`,
        });
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("title", batchTitle.trim());
      fd.set("expenseType", batchType);
      fd.set("divisionId", userDivisionId ?? batchDivisionId);
      if (batchPayeeName.trim()) {
        fd.set("payeeName", batchPayeeName.trim());
      }
      if (isInti && exceedsBudget && overrideBudgetNote.trim()) {
        fd.set("overrideBudgetNote", overrideBudgetNote.trim());
      }

      const itemsMeta = draftItems.map((it) => ({
        item_name: it.itemName.trim(),
        description: it.description.trim(),
        expense_date: it.expenseDate,
        amount: Math.trunc(Number(it.amount)),
      }));
      fd.set("itemsMeta", JSON.stringify(itemsMeta));

      draftItems.forEach((it, idx) => {
        if (it.file) {
          fd.set(`receiptFile_${idx}`, it.file);
        }
      });

      const res = await createExpenseBatchAction(fd);
      setActionFeedback(res);
      if (res.success) {
        setBatchTitle("");
        setBatchPayeeName("");
        setOverrideBudgetNote("");
        setDraftItems([createEmptyDraftItem()]);
        if (isInti) {
          setTab("PENDING");
        } else {
          setTab("HISTORY");
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  // Open Partial Audit Modal (INTI)
  function openAuditModal(batch: ExpenseBatchRow) {
    const initial: Record<string, ItemAuditDecisionState> = {};
    for (const item of batch.items) {
      initial[item.id] = {
        status: "APPROVED",
        rejectionReason: "",
      };
    }
    setAuditDecisions(initial);
    setAuditModalError(null);
    setAuditSourceAccountId(
      cashAccounts.find((a) => a.wallet_group === "INTI_WALLET")?.id ?? cashAccounts[0]?.id ?? ""
    );
    setAuditTarget(batch);
  }

  const auditSummary = useMemo(() => {
    if (!auditTarget) {
      return {
        approvedTotal: 0,
        approvedCount: 0,
        rejectedCount: 0,
        nextStatus: "REJECTED" as ExpenseBatchStatus,
      };
    }
    let approvedTotal = 0;
    let approvedCount = 0;
    let rejectedCount = 0;
    for (const item of auditTarget.items) {
      const dec = auditDecisions[item.id]?.status ?? "APPROVED";
      if (dec === "APPROVED") {
        approvedTotal += item.amount;
        approvedCount += 1;
      } else {
        rejectedCount += 1;
      }
    }
    const nextStatus: ExpenseBatchStatus =
      approvedCount === auditTarget.items.length
        ? "APPROVED"
        : approvedCount > 0
          ? "PARTIAL_APPROVED"
          : "REJECTED";
    return { approvedTotal, approvedCount, rejectedCount, nextStatus };
  }, [auditTarget, auditDecisions]);

  const selectedAuditAccount = useMemo(
    () => cashAccounts.find((a) => a.id === auditSourceAccountId) ?? null,
    [cashAccounts, auditSourceAccountId]
  );

  async function handleSavePartialAudit(e: React.FormEvent) {
    e.preventDefault();
    if (!auditTarget) return;
    setAuditModalError(null);

    const decisionsPayload = auditTarget.items.map((item) => {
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
        batchId: auditTarget.id,
        sourceAccountId: auditSummary.approvedTotal > 0 ? auditSourceAccountId : null,
        decisions: decisionsPayload,
      });

      if (!res.success) {
        setAuditModalError(res.error ?? "Gagal menyimpan hasil audit.");
        return;
      }

      setActionFeedback(res);
      setAuditTarget(null);
    } finally {
      setIsAuditing(false);
    }
  }

  async function handleViewBatchItemReceipt(itemId: string, itemLabel: string) {
    setReceiptError(null);
    setLoadingReceiptId(itemId);
    try {
      const res = await getBatchItemReceiptUrlAction(itemId);
      if (!res.success || !res.data?.signedUrl) {
        setReceiptError(res.error ?? "Gagal memuat foto nota.");
        return;
      }
      setReceiptModal({ label: itemLabel, url: res.data.signedUrl });
    } finally {
      setLoadingReceiptId(null);
    }
  }

  async function handleViewLegacyReceipt(txId: string, label: string) {
    setReceiptError(null);
    setLoadingReceiptId(txId);
    try {
      const res = await getExpenseReceiptUrlAction(txId);
      if (!res.success || !res.data?.signedUrl) {
        setReceiptError(res.error ?? "Gagal memuat foto struk.");
        return;
      }
      setReceiptModal({ label, url: res.data.signedUrl });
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

  async function handleSubmitTransfer(e: React.FormEvent) {
    e.preventDefault();
    setActionFeedback(null);

    if (!transferSourceId || !transferTargetId || transferSourceId === transferTargetId) {
      setActionFeedback({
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
      setActionFeedback(res);
      if (res.success) {
        setTransferAmount("");
        setTransferDesc("");
        setTab("PENDING");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  // Render Fase 6 Batch Card
  const renderBatchCard = (batch: ExpenseBatchRow) => {
    const badge = batchStatusBadge(batch.status);
    const isExpanded = expandedBatchIds[batch.id] ?? batch.status === "PENDING";
    const approvedItemCount = batch.items.filter((i) => i.status === "APPROVED").length;
    const rejectedItemCount = batch.items.filter((i) => i.status === "REJECTED").length;

    return (
      <div
        key={batch.id}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
              >
                {badge.label}
              </span>
              <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                {txTypeLabel(batch.expense_type)}
              </span>
              {batch.division?.name && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  Divisi {batch.division.name}
                </span>
              )}
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {batch.items.length} item nota
              </span>
            </div>

            <p className="text-sm font-bold text-slate-900">{batch.title}</p>

            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
              {batch.payee_name && (
                <span>
                  Penerima Pencairan: <strong>{batch.payee_name}</strong>
                </span>
              )}
              {batch.source_account ? (
                <span>
                  Sumber Dana: <strong>{batch.source_account.name}</strong>
                </span>
              ) : batch.status === "PENDING" ? (
                <span>Sumber Dana: Menunggu audit INTI</span>
              ) : null}
            </div>

            {batch.override_budget_note && (
              <p className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                <ShieldAlert className="h-3 w-3 shrink-0" />
                Otorisasi Khusus Pagu: {batch.override_budget_note}
              </p>
            )}

            <p className="text-[11px] text-slate-400">
              Diajukan {batch.submitter?.full_name ?? "-"} · {formatWibDateTime(batch.created_at)}
              {batch.approved_at && (
                <>
                  {" "}
                  · Diaudit {batch.approver?.full_name ?? "INTI"} (
                  {formatWibDateTime(batch.approved_at)})
                </>
              )}
            </p>
          </div>

          <div className="text-left sm:text-right space-y-0.5 shrink-0">
            <p className="text-[11px] text-slate-500">
              {batch.status === "PENDING" ? "Total Diajukan" : "Disetujui / Diajukan"}
            </p>
            {batch.status === "PENDING" ? (
              <p className="font-mono text-base font-bold text-slate-900">
                {formatRupiah(batch.requested_total)}
              </p>
            ) : (
              <div>
                <p className="font-mono text-base font-bold text-emerald-700">
                  {formatRupiah(batch.approved_total)}
                </p>
                <p className="font-mono text-[11px] text-slate-400">
                  dari {formatRupiah(batch.requested_total)} ({approvedItemCount} OK,{" "}
                  {rejectedItemCount} tolak)
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Toggle Items List */}
        <div className="border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setExpandedBatchIds((prev) => ({ ...prev, [batch.id]: !isExpanded }))
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              {isExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  Sembunyikan Rincian Item ({batch.items.length})
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  Lihat Rincian Item ({batch.items.length})
                </>
              )}
            </button>

            {isInti && batch.status === "PENDING" && (
              <button
                type="button"
                onClick={() => openAuditModal(batch)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                Audit Paket (Item-by-Item)
              </button>
            )}
          </div>

          {isExpanded && (
            <div className="mt-3 space-y-2">
              {batch.items.map((item, idx) => {
                const itBadge = batchStatusBadge(item.status);
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-400">#{idx + 1}</span>
                        <span className="text-xs font-semibold text-slate-900">
                          {item.item_name}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${itBadge.className}`}
                        >
                          {itBadge.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Tanggal Nota: <strong>{item.expense_date}</strong>
                        {item.description ? ` · ${item.description}` : ""}
                      </p>
                      {item.rejection_reason && (
                        <p className="text-[11px] font-medium text-rose-700">
                          Alasan Ditolak: {item.rejection_reason}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {formatRupiah(item.amount)}
                      </span>
                      {item.receipt_url && (
                        <button
                          type="button"
                          disabled={loadingReceiptId === item.id}
                          onClick={() => handleViewBatchItemReceipt(item.id, item.item_name)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          <Eye className="h-3 w-3" />
                          {loadingReceiptId === item.id ? "Memuat..." : "Nota"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  };

  // Render Legacy Transaction List (used for DANUS read-only, INTI INTERNAL_TRANSFER & legacy RAB)
  const renderLegacyTxList = (list: ExpenseAndTransferRow[], emptyText: string) => {
    if (list.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          {emptyText}
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {list.map((t) => {
          const badge = batchStatusBadge(t.status);
          return (
            <div
              key={t.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                    >
                      {badge.label}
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

              {isInti &&
                aiResultsByTx[t.id] &&
                (() => {
                  const aiResult = aiResultsByTx[t.id];
                  const aiBadge = aiStatusBadge(aiResult.status);
                  const detected = aiResult.analysis?.detected_amount ?? null;
                  const diff =
                    detected !== null
                      ? Math.trunc(detected) - Math.trunc(aiResult.expectedAmount)
                      : null;

                  return (
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${aiBadge.className}`}
                        >
                          <Sparkles className="h-3 w-3" />
                          {aiBadge.label}
                        </span>
                        <span className="text-[10px] text-slate-400">Asisten AI (Advisory)</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px]">
                        <span>
                          Pengajuan: <strong>{formatRupiah(aiResult.expectedAmount)}</strong>
                        </span>
                        <span>
                          Deteksi AI:{" "}
                          <strong>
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
                      onClick={() => handleViewLegacyReceipt(t.id, t.description)}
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
                      {checkingAiId === t.id ? "Menganalisis..." : "Cek Struk AI"}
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
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[actionFeedback, approveState, rejectState].map((st, idx) =>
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

      {/* OPSI 1: DANUS Read-only View (Catatan Selisih Modal Danus) */}
      {isDanus && (
        <div className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            Riwayat Kekurangan Modal Danus ({transactions.length})
          </h2>
          {renderLegacyTxList(
            transactions,
            "Tidak ada catatan selisih kurang modal Danus (DANUS_CAPITAL_SHORTFALL)."
          )}
        </div>
      )}

      {/* MONITORING PAGU RAB DIVISI DENGAN PROGRESS BAR 3 WARNA (INTI & DIVISI) */}
      {!isDanus && rabSummaries.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Monitoring Pagu RAB Divisi (Progress Bar 3 Warna)
              </h2>
              <p className="text-xs text-slate-500">
                Persentase serapan dihitung dari <strong>Terpakai (APPROVED) / Plafon Pagu RAB</strong>:
                Hijau (&lt;70%), Kuning (70%–90%), Merah (&gt;90%).
              </p>
            </div>

            {isInti && (
              <div className="flex items-center gap-2">
                <Filter className="h-3.5 w-3.5 text-slate-400" />
                <select
                  value={divisionFilter}
                  onChange={(e) => setDivisionFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="ALL">Semua Divisi ({rabSummaries.length})</option>
                  {rabSummaries.map((d) => (
                    <option key={d.id} value={d.id}>
                      Divisi {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div
            className={`grid grid-cols-1 gap-3 ${
              rabSummaries.length === 1 ? "max-w-xl" : "sm:grid-cols-2 lg:grid-cols-3"
            }`}
          >
            {rabSummaries
              .filter((d) => !isInti || divisionFilter === "ALL" || d.id === divisionFilter)
              .map((d) => {
                const progress = getRabProgressMeta(d.used_approved, d.rab_budget);
                const isSelectedFilter = isInti && divisionFilter === d.id;

                return (
                  <div
                    key={d.id}
                    onClick={() => {
                      if (!isInti) return;
                      setDivisionFilter((prev) => (prev === d.id ? "ALL" : d.id));
                    }}
                    className={`rounded-2xl border bg-white p-4 shadow-sm space-y-2.5 transition ${
                      isInti ? "cursor-pointer hover:border-slate-400" : ""
                    } ${isSelectedFilter ? "border-indigo-500 ring-2 ring-indigo-100" : "border-slate-200"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-slate-900 truncate">Divisi {d.name}</p>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${progress.badgeClass}`}
                      >
                        {progress.statusLabel}
                      </span>
                    </div>

                    {/* 3-color progress bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">Serapan Disetujui</span>
                        <span className="font-mono font-bold text-slate-800">
                          {progress.rawPct}%
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all ${progress.barColor}`}
                          style={{ width: `${progress.barWidth}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="text-[10px] text-slate-500">Plafon Pagu RAB</p>
                        <p className="font-mono font-bold text-slate-900">
                          {formatRupiah(d.rab_budget)}
                        </p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="text-[10px] text-slate-500">Terpakai (APPROVED)</p>
                        <p className="font-mono font-bold text-slate-900">
                          {formatRupiah(d.used_approved)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[11px]">
                      <span className="text-amber-700 font-medium">
                        Dalam Pengajuan: <strong className="font-mono">{formatRupiah(d.used_pending)}</strong>
                      </span>
                      <span className="text-emerald-700 font-semibold">
                        Sisa: <strong className="font-mono">{formatRupiah(d.remaining_rab)}</strong>
                      </span>
                    </div>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      {/* INTI & DIVISI TABS */}
      {!isDanus && (
        <>
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1">
            {isInti && (
              <button
                type="button"
                onClick={() => setTab("PENDING")}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  tab === "PENDING"
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Antrean Audit PENDING ({totalPendingCount})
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
              Ajukan Paket RAB / Reimburse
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
                tab === "HISTORY"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Riwayat Paket ({historyBatches.length + historyLegacyTx.length})
            </button>
          </div>

          {/* TAB: PENDING AUDIT (INTI) */}
          {isInti && tab === "PENDING" && (
            <div className="space-y-4">
              {pendingBatches.length > 0 ? (
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Paket Pengeluaran &amp; Reimburse Multi-Item ({pendingBatches.length})
                  </h3>
                  {pendingBatches.map((batch) => renderBatchCard(batch))}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  Tidak ada antrean paket pengeluaran/reimburse PENDING
                  {divisionFilter !== "ALL" ? " untuk divisi yang dipilih" : ""}.
                </div>
              )}

              {pendingLegacyTx.length > 0 && (
                <div className="space-y-3 pt-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Pindah Buku &amp; Transaksi Lama PENDING ({pendingLegacyTx.length})
                  </h3>
                  {renderLegacyTxList(pendingLegacyTx, "")}
                </div>
              )}
            </div>
          )}

          {/* TAB: SUBMIT MULTI-ITEM PACKAGE + AI AUTOFILL NOTA */}
          {tab === "SUBMIT_RAB" && (
            <form
              onSubmit={handleSubmitBatch}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5"
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Ajukan Paket Pengeluaran RAB / Reimburse Multi-Item
                  </h2>
                  <p className="text-xs text-slate-500">
                    Kumpulkan 1 atau banyak nota belanja dalam satu paket. Unggah foto nota (&lt; 200 KB)
                    lalu gunakan <strong>Autofill dari Nota (AI)</strong> untuk mengisi draf otomatis.
                  </p>
                </div>
                {selectedDivisionSummary && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs shrink-0">
                    <p className="text-[10px] text-slate-500">
                      Sisa Pagu Divisi {selectedDivisionSummary.name}
                    </p>
                    <p
                      className={`font-mono font-bold ${
                        exceedsBudget ? "text-rose-700" : "text-emerald-700"
                      }`}
                    >
                      {formatRupiah(selectedDivisionSummary.remaining_rab)}
                    </p>
                  </div>
                )}
              </div>

              {/* Header Paket */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jenis Pengajuan *
                  </label>
                  <select
                    value={batchType}
                    onChange={(e) => setBatchType(e.target.value as ExpenseBatchType)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="REIMBURSE_REQUEST">Paket Reimburse / Talangan (REIMBURSE_REQUEST)</option>
                    <option value="RAB_EXPENSE">Pengeluaran RAB Langsung (RAB_EXPENSE)</option>
                  </select>
                </div>

                {isInti ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Divisi *
                    </label>
                    <select
                      value={batchDivisionId}
                      onChange={(e) => setBatchDivisionId(e.target.value)}
                      required
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {rabSummaries.map((d) => (
                        <option key={d.id} value={d.id}>
                          Divisi {d.name} (Sisa Pagu: {formatRupiah(d.remaining_rab)})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Penerima Pencairan {batchType === "REIMBURSE_REQUEST" ? "*" : "(Opsional)"}
                    </label>
                    <input
                      type="text"
                      required={batchType === "REIMBURSE_REQUEST"}
                      minLength={batchType === "REIMBURSE_REQUEST" ? 2 : undefined}
                      maxLength={120}
                      value={batchPayeeName}
                      onChange={(e) => setBatchPayeeName(e.target.value)}
                      placeholder="Nama anggota yang menalangi / penerima transfer"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className={isInti ? "" : "sm:col-span-2"}>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Paket / Kegiatan Belanja *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={200}
                    value={batchTitle}
                    onChange={(e) => setBatchTitle(e.target.value)}
                    placeholder="Contoh: Belanja Perlengkapan Dekorasi Hari-H & Konsumsi Gladi"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                  />
                </div>

                {isInti && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Penerima Pencairan {batchType === "REIMBURSE_REQUEST" ? "*" : "(Opsional)"}
                    </label>
                    <input
                      type="text"
                      required={batchType === "REIMBURSE_REQUEST"}
                      minLength={batchType === "REIMBURSE_REQUEST" ? 2 : undefined}
                      maxLength={120}
                      value={batchPayeeName}
                      onChange={(e) => setBatchPayeeName(e.target.value)}
                      placeholder="Nama anggota yang menalangi / penerima transfer"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                    />
                  </div>
                )}
              </div>

              {/* Daftar Item Nota Dinamis */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">
                    Rincian Item Nota ({draftItems.length} item)
                  </h3>
                  <button
                    type="button"
                    onClick={addDraftItem}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Item Nota
                  </button>
                </div>

                {draftItems.map((item, idx) => {
                  const alreadyScanned =
                    Boolean(item.fileSignature) && item.scannedSignature === item.fileSignature;

                  return (
                    <div
                      key={item.localId}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          Item Nota #{idx + 1}
                        </span>
                        {draftItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeDraftItem(item.localId)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Hapus
                          </button>
                        )}
                      </div>

                      {/* Upload Foto Nota + Tombol AI Autofill */}
                      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                            <Upload className="h-3.5 w-3.5" />
                            {item.isCompressing
                              ? "Mengompres..."
                              : item.file
                                ? "Ganti Foto Nota"
                                : "Pilih Foto Nota (< 200 KB) *"}
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={(e) => handleItemFileChange(item.localId, e)}
                              className="hidden"
                            />
                          </label>

                          {item.file && (
                            <button
                              type="button"
                              disabled={item.isScanningAi || alreadyScanned || item.isCompressing}
                              onClick={() => handleAiAutofillItem(item)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {item.isScanningAi ? (
                                <>
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  Membaca Nota...
                                </>
                              ) : (
                                <>
                                  <Sparkles className="h-3.5 w-3.5" />
                                  {alreadyScanned
                                    ? "Nota Sudah Dipindai AI"
                                    : "Autofill dari Nota (AI)"}
                                </>
                              )}
                            </button>
                          )}

                          {item.fileInfo && (
                            <span className="text-[11px] font-medium text-emerald-700">
                              {item.fileInfo}
                            </span>
                          )}
                        </div>

                        {item.aiNotice && (
                          <p
                            className={`text-[11px] font-medium ${
                              item.aiNotice.type === "success"
                                ? "text-indigo-700"
                                : "text-amber-700"
                            }`}
                          >
                            {item.aiNotice.text}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="sm:col-span-1">
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Nama Item / Keperluan *
                          </label>
                          <input
                            type="text"
                            required
                            minLength={2}
                            maxLength={160}
                            value={item.itemName}
                            onChange={(e) =>
                              updateDraftItem(item.localId, { itemName: e.target.value })
                            }
                            placeholder="Contoh: Cetak Banner 3x2m"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Tanggal Nota *
                          </label>
                          <input
                            type="date"
                            required
                            value={item.expenseDate}
                            onChange={(e) =>
                              updateDraftItem(item.localId, { expenseDate: e.target.value })
                            }
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Nominal (Rp bulat) *
                          </label>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            step={1}
                            required
                            value={item.amount}
                            onChange={(e) =>
                              updateDraftItem(item.localId, { amount: e.target.value })
                            }
                            placeholder="Contoh: 85000"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Keterangan Tambahan (Opsional)
                        </label>
                        <input
                          type="text"
                          maxLength={300}
                          value={item.description}
                          onChange={(e) =>
                            updateDraftItem(item.localId, { description: e.target.value })
                          }
                          placeholder="Toko, rincian barang, atau catatan untuk auditor INTI"
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Ringkasan Total & Peringatan Pagu RAB */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">
                    Total Pengajuan Paket ({draftItems.length} item)
                  </span>
                  <span className="font-mono text-lg font-bold text-slate-900">
                    {formatRupiah(draftPackageTotal)}
                  </span>
                </div>

                {exceedsBudget && selectedDivisionSummary && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 space-y-2">
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
                      <div>
                        <p className="font-bold">
                          Melebihi Sisa Pagu RAB Divisi {selectedDivisionSummary.name}!
                        </p>
                        <p>
                          Total pengajuan{" "}
                          <strong className="font-mono">{formatRupiah(draftPackageTotal)}</strong>{" "}
                          melampaui sisa pagu tersedia{" "}
                          <strong className="font-mono">
                            {formatRupiah(selectedDivisionSummary.remaining_rab)}
                          </strong>{" "}
                          (selisih{" "}
                          <strong className="font-mono">
                            {formatRupiah(draftPackageTotal - selectedDivisionSummary.remaining_rab)}
                          </strong>
                          ).
                        </p>
                        {!isInti && (
                          <p className="mt-1 font-semibold">
                            Pengajuan otomatis diblokir untuk role DIVISI. Kurangi nominal item atau
                            hubungi Bendahara INTI untuk otorisasi khusus / penyesuaian pagu RAB.
                          </p>
                        )}
                      </div>
                    </div>

                    {isInti && (
                      <div className="pt-1">
                        <label className="block text-[11px] font-bold text-rose-900 mb-1">
                          Catatan Otorisasi Khusus INTI (Wajib — tercatat di Audit Log) *
                        </label>
                        <input
                          type="text"
                          required
                          minLength={5}
                          maxLength={300}
                          value={overrideBudgetNote}
                          onChange={(e) => setOverrideBudgetNote(e.target.value)}
                          placeholder="Contoh: Disetujui Ketua Pelaksana menggunakan dana cadangan operasional"
                          className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    isDivisiBlockedByBudget ||
                    draftItems.some((i) => i.isCompressing || i.isScanningAi)
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {isSubmitting ? "Mengunggah & Mengirim..." : "Kirim Paket Pengajuan"}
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
                  Khusus role INTI. Pengajuan pindah buku akan masuk antrean PENDING dan dieksekusi
                  atomik saat disetujui.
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
          {tab === "HISTORY" && (
            <div className="space-y-5">
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Riwayat Paket Pengeluaran &amp; Reimburse ({historyBatches.length})
                </h3>
                {historyBatches.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                    Belum ada riwayat paket pengeluaran/reimburse multi-item.
                  </div>
                ) : (
                  historyBatches.map((batch) => renderBatchCard(batch))
                )}
              </div>

              {historyLegacyTx.length > 0 && (
                <div className="space-y-3 pt-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Riwayat Pindah Buku &amp; Pengeluaran Sebelumnya ({historyLegacyTx.length})
                  </h3>
                  {renderLegacyTxList(historyLegacyTx, "")}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* MODAL: AUDIT PARSIAL ITEM-BY-ITEM (INTI ONLY) */}
      {isInti && auditTarget && (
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
                  {auditTarget.title} · Divisi {auditTarget.division?.name ?? "-"}
                  {auditTarget.payee_name ? ` · Penerima: ${auditTarget.payee_name}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuditTarget(null)}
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
                {auditTarget.items.map((item, idx) => {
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
                              onClick={() => handleViewBatchItemReceipt(item.id, item.item_name)}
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
                    Seluruh item ditolak: tidak ada pemotongan saldo dompet dan seluruh foto nota
                    paket ini akan dihapus otomatis dari Storage.
                  </p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setAuditTarget(null)}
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
      )}

      {/* Modal: Approve Legacy Expense/Transfer (INTI only) */}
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
                  defaultValue={
                    approveTarget.source_account_id ??
                    cashAccounts.find((a) => a.wallet_group === "INTI_WALLET")?.id ??
                    ""
                  }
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

      {/* Modal: Reject Legacy Expense/Transfer (INTI only) */}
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
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  Nota: {receiptModal.label}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Signed URL privat (berlaku 10 menit dari bucket receipts).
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
                alt={`Foto nota ${receiptModal.label}`}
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
