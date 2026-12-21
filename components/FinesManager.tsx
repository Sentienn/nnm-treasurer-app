"use client";

import { useActionState, useMemo, useState } from "react";
import {
  AlertCircle,
  Banknote,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Info,
  Plus,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Upload,
  UserMinus,
  Users,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  adjustOrWriteoffFineAction,
  createFineAction,
  getFineEvidenceUrlAction,
  payFineAction,
  reviewDivisionFineAction,
} from "@/lib/actions/fines";
import { processMemberExitAction } from "@/lib/actions/members";
import { calculateExitPreview } from "@/lib/fees";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import { compressReceiptImage } from "@/lib/image-compression";
import { MemberSearchSelect } from "@/components/MemberSearchSelect";
import type {
  ActionResult,
  CashAccountRow,
  DivisionRow,
  FeeSettingsConfig,
  FineApprovalStatus,
  FineFundDestination,
  FineStatus,
  FineTargetType,
  FineWithMemberRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
  UserRole,
} from "@/lib/types";

interface FinesManagerProps {
  userRole: UserRole;
  userDivisionId: string | null;
  userDivisionName: string | null;
  fines: FineWithMemberRow[];
  interDivisionAuditFines: FineWithMemberRow[];
  members: MemberRow[];
  divisions: DivisionRow[];
  cashAccounts: CashAccountRow[];
  settings: FeeSettingsConfig;
  waivers: MemberWaiverRow[];
  payments: MemberPaymentRow[];
}

type FinesTab = "CENTRAL" | "DIVISION_INTERNAL" | "APPROVAL_QUEUE" | "INTER_DIV_AUDIT";

function fineTypeLabel(fine: FineWithMemberRow): string {
  if (fine.target_type === "DIVISION") {
    return "Denda Antar-Divisi";
  }
  switch (fine.type) {
    case "DANUS_LATE":
      return "Denda Telat Danus";
    case "DANUS_DEBT":
      return "Piutang Danus";
    case "MANUAL_FINE":
      return fine.fund_destination === "DIVISION_INTERNAL"
        ? "Denda Internal Divisi"
        : "Denda Manual";
    case "EXIT_SETTLEMENT":
      return "Exit Settlement";
  }
}

function fineStatusBadge(status: FineStatus): string {
  switch (status) {
    case "UNPAID":
      return "bg-rose-100 text-rose-800 border-rose-200";
    case "PARTIAL":
      return "bg-amber-100 text-amber-800 border-amber-200";
    case "PAID":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "WRITTEN_OFF":
      return "bg-slate-200 text-slate-700 border-slate-300";
    case "VOIDED":
      return "bg-slate-200 text-slate-600 border-slate-300";
  }
}

function approvalStatusBadge(status: FineApprovalStatus | undefined): string {
  switch (status ?? "APPROVED") {
    case "PENDING_APPROVAL":
      return "bg-amber-100 text-amber-900 border-amber-300";
    case "APPROVED":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "REJECTED":
      return "bg-rose-100 text-rose-800 border-rose-200";
  }
}

function getTargetLabel(fine: FineWithMemberRow): string {
  if (fine.target_type === "DIVISION") {
    return fine.target_division?.name ? `Divisi ${fine.target_division.name}` : "Inti (Pusat)";
  }
  return fine.member?.full_name ?? "Anggota";
}

function getIssuerLabel(fine: FineWithMemberRow): string {
  if (fine.issuer_division?.name) {
    return `Divisi ${fine.issuer_division.name}`;
  }
  return "Inti (Pusat)";
}

export function FinesManager({
  userRole,
  userDivisionId,
  userDivisionName,
  fines,
  interDivisionAuditFines,
  members,
  divisions,
  cashAccounts,
  settings,
  waivers,
  payments,
}: FinesManagerProps) {
  const isInti = userRole === "INTI";

  // Navigation Tabs
  const [activeTab, setActiveTab] = useState<FinesTab>("CENTRAL");

  // Create Fine Form State (Mode 1: MEMBER | Mode 2: DIVISION)
  const [createMode, setCreateMode] = useState<FineTargetType>("MEMBER");
  const [selectedMemberId, setSelectedMemberId] = useState<string>(members[0]?.id ?? "");
  const [targetDivisionId, setTargetDivisionId] = useState<string>("__INTI__");
  const [fundDestination, setFundDestination] = useState<FineFundDestination>("INTI");
  const [amountInput, setAmountInput] = useState<string>("");
  const [reasonInput, setReasonInput] = useState<string>("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceInfo, setEvidenceInfo] = useState<string>("");
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmittingCreate, setIsSubmittingCreate] = useState(false);
  const [createFeedback, setCreateFeedback] = useState<ActionResult | null>(null);

  // Filters for Central tab
  const [statusFilter, setStatusFilter] = useState<string>("ACTIVE");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");

  // Modals
  const [payTarget, setPayTarget] = useState<FineWithMemberRow | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<FineWithMemberRow | null>(null);
  const [adjustMode, setAdjustMode] = useState<"ADJUST" | "WRITTEN_OFF">("ADJUST");
  const [rejectReviewTarget, setRejectReviewTarget] = useState<FineWithMemberRow | null>(null);

  // Evidence Signed URL modal
  const [loadingEvidenceId, setLoadingEvidenceId] = useState<string | null>(null);
  const [evidenceModal, setEvidenceModal] = useState<{ label: string; url: string } | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);

  // Exit Settlement modal state (INTI only)
  const activeMembers = useMemo(
    () => members.filter((m) => m.status === "ACTIVE"),
    [members]
  );
  const [showExitModal, setShowExitModal] = useState(false);
  const [exitMemberId, setExitMemberId] = useState<string>(activeMembers[0]?.id ?? "");
  const [exitMonth, setExitMonth] = useState<number>(1);

  const [payState, payAction, isPaying] = useActionState(payFineAction, null);
  const [adjustState, adjustAction, isAdjusting] = useActionState(
    adjustOrWriteoffFineAction,
    null
  );
  const [reviewState, reviewAction, isReviewing] = useActionState(
    reviewDivisionFineAction,
    null
  );
  const [exitState, exitAction, isProcessingExit] = useActionState(
    processMemberExitAction,
    null
  );

  // Target division options for Mode 2 (exclude own division for DIVISI)
  const interDivisionTargetOptions = useMemo(() => {
    return divisions.filter((d) => (isInti ? true : d.id !== userDivisionId));
  }, [divisions, isInti, userDivisionId]);

  const divisionKasMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of divisions) {
      map.set(d.id, Number(d.kas_divisi_nominal ?? settings.kasDivisiNominal));
    }
    return map;
  }, [divisions, settings.kasDivisiNominal]);

  const effectiveExitMemberId = activeMembers.some((m) => m.id === exitMemberId)
    ? exitMemberId
    : activeMembers[0]?.id ?? "";

  const exitMember = useMemo(
    () => activeMembers.find((m) => m.id === effectiveExitMemberId) ?? null,
    [activeMembers, effectiveExitMemberId]
  );

  const exitPreview = useMemo(() => {
    if (!exitMember) return null;
    const divKas = divisionKasMap.get(exitMember.division_id) ?? settings.kasDivisiNominal;
    return calculateExitPreview({
      memberId: exitMember.id,
      exitMonth,
      settings,
      waivers,
      payments,
      fines,
      divisionKasNominal: divKas,
    });
  }, [exitMember, exitMonth, settings, waivers, payments, fines, divisionKasMap]);

  // Partition fines cleanly:
  // 1) Central Approved Fines (fund_destination = 'INTI' & approval_status = 'APPROVED')
  const centralFines = useMemo(
    () =>
      fines.filter(
        (f) =>
          (f.fund_destination ?? "INTI") === "INTI" &&
          (f.approval_status ?? "APPROVED") === "APPROVED"
      ),
    [fines]
  );

  // 2) Division Internal Fines (fund_destination = 'DIVISION_INTERNAL' & approval_status = 'APPROVED')
  const internalDivisionFines = useMemo(
    () =>
      fines.filter(
        (f) =>
          f.fund_destination === "DIVISION_INTERNAL" &&
          (f.approval_status ?? "APPROVED") === "APPROVED"
      ),
    [fines]
  );

  // 3) Pending Approval Inter-Division Queue (INTI only)
  const pendingApprovalFines = useMemo(
    () => interDivisionAuditFines.filter((f) => f.approval_status === "PENDING_APPROVAL"),
    [interDivisionAuditFines]
  );

  const filteredCentralFines = useMemo(() => {
    return centralFines.filter((f) => {
      if (statusFilter === "ACTIVE" && !["UNPAID", "PARTIAL"].includes(f.status)) return false;
      if (statusFilter !== "ALL" && statusFilter !== "ACTIVE" && f.status !== statusFilter) {
        return false;
      }
      if (typeFilter === "INTER_DIVISION") {
        if (f.target_type !== "DIVISION") return false;
      } else if (typeFilter !== "ALL" && f.type !== typeFilter) {
        return false;
      }
      if (divisionFilter !== "ALL") {
        const divId = f.target_type === "DIVISION" ? f.target_division_id : f.member?.division_id;
        if (divId !== divisionFilter) return false;
      }
      return true;
    });
  }, [centralFines, statusFilter, typeFilter, divisionFilter]);

  // Summary for Central Approved Fines (excludes PENDING_APPROVAL, REJECTED, and DIVISION_INTERNAL)
  const centralSummary = useMemo(() => {
    let outstanding = 0;
    let paid = 0;
    let openCount = 0;
    for (const f of centralFines) {
      if (f.status === "UNPAID" || f.status === "PARTIAL") {
        outstanding += Math.max(0, f.adjusted_amount - f.paid_amount);
        openCount += 1;
      }
      if (f.status !== "VOIDED") {
        paid += f.paid_amount;
      }
    }
    return { outstanding, paid, openCount };
  }, [centralFines]);

  // Separate Summary for Kas Internal Divisi
  const internalSummary = useMemo(() => {
    let collected = 0;
    let outstanding = 0;
    let openCount = 0;
    for (const f of internalDivisionFines) {
      if (f.status !== "VOIDED") {
        collected += f.paid_amount;
      }
      if (f.status === "UNPAID" || f.status === "PARTIAL") {
        outstanding += Math.max(0, f.adjusted_amount - f.paid_amount);
        openCount += 1;
      }
    }
    return { collected, outstanding, openCount, totalCount: internalDivisionFines.length };
  }, [internalDivisionFines]);

  const eligiblePayAccounts = useMemo(() => {
    if (!payTarget) return [];
    if (payTarget.fund_destination === "DIVISION_INTERNAL") return [];
    if (payTarget.target_type === "DIVISION") {
      return isInti ? cashAccounts.filter((a) => a.wallet_group === "INTI_WALLET") : [];
    }
    if (isInti) {
      return cashAccounts.filter(
        (a) =>
          a.wallet_group === "INTI_WALLET" ||
          (a.wallet_group === "DIVISI_WALLET" && a.division_id === payTarget.member?.division_id)
      );
    }
    return cashAccounts.filter(
      (a) => a.wallet_group === "DIVISI_WALLET" && a.division_id === payTarget.member?.division_id
    );
  }, [cashAccounts, payTarget, isInti]);

  async function handleEvidenceChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setCreateFeedback(null);
    if (!file) {
      setEvidenceFile(null);
      setEvidenceInfo("");
      return;
    }

    setIsCompressing(true);
    try {
      const compressed = await compressReceiptImage(file);
      if (compressed.size > 200 * 1024) {
        throw new Error("Ukuran foto bukti setelah kompresi masih di atas 200 KB.");
      }
      setEvidenceFile(compressed);
      setEvidenceInfo(`${compressed.name} (${Math.ceil(compressed.size / 1024)} KB — siap unggah)`);
    } catch (err) {
      setEvidenceFile(null);
      setEvidenceInfo("");
      setCreateFeedback({
        success: false,
        error: err instanceof Error ? err.message : "Gagal mengompres foto bukti.",
      });
    } finally {
      setIsCompressing(false);
    }
  }

  async function handleSubmitCreateFine(e: React.FormEvent) {
    e.preventDefault();
    setCreateFeedback(null);

    if (createMode === "MEMBER" && !selectedMemberId) {
      setCreateFeedback({ success: false, error: "Pilih anggota terlebih dahulu." });
      return;
    }

    if (createMode === "DIVISION" && reasonInput.trim().length < 10) {
      setCreateFeedback({
        success: false,
        error: "Alasan denda antar-divisi wajib diisi minimal 10 karakter.",
      });
      return;
    }

    setIsSubmittingCreate(true);
    try {
      const fd = new FormData();
      fd.set("targetType", createMode);
      if (createMode === "MEMBER") {
        fd.set("memberId", selectedMemberId);
        fd.set("fundDestination", fundDestination);
      } else {
        fd.set("targetDivisionId", targetDivisionId);
        fd.set("fundDestination", "INTI");
      }
      fd.set("amount", amountInput);
      fd.set("reason", reasonInput.trim());
      if (evidenceFile) {
        fd.set("evidenceFile", evidenceFile);
      }

      const res = await createFineAction(fd);
      setCreateFeedback(res);
      if (res.success) {
        setAmountInput("");
        setReasonInput("");
        setEvidenceFile(null);
        setEvidenceInfo("");
        if (createMode === "DIVISION") {
          setActiveTab(isInti ? "APPROVAL_QUEUE" : "INTER_DIV_AUDIT");
        } else if (fundDestination === "DIVISION_INTERNAL") {
          setActiveTab("DIVISION_INTERNAL");
        }
      }
    } finally {
      setIsSubmittingCreate(false);
    }
  }

  async function handleViewEvidence(fine: FineWithMemberRow) {
    setEvidenceError(null);
    setLoadingEvidenceId(fine.id);
    try {
      const res = await getFineEvidenceUrlAction(fine.id);
      if (!res.success || !res.data?.signedUrl) {
        setEvidenceError(res.error ?? "Gagal memuat foto bukti.");
        return;
      }
      setEvidenceModal({
        label: `Bukti Denda — ${getTargetLabel(fine)}`,
        url: res.data.signedUrl,
      });
    } finally {
      setLoadingEvidenceId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[createFeedback, payState, adjustState, reviewState, exitState].map((st, idx) =>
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

      {evidenceError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
          <span>{evidenceError}</span>
        </div>
      )}

      {/* Summary Cards (Separated Central Fines vs Kas Internal Divisi) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Piutang &amp; Denda Pusat Aktif</p>
          <p className="mt-1 font-mono text-lg font-bold text-rose-700">
            {formatRupiah(centralSummary.outstanding)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {centralSummary.openCount} tagihan APPROVED belum lunas
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Denda Pusat Terbayar</p>
          <p className="mt-1 font-mono text-lg font-bold text-emerald-700">
            {formatRupiah(centralSummary.paid)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">Tujuan dana INTI (Pusat)</p>
        </div>

        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 shadow-sm">
          <div className="flex items-center justify-between gap-1">
            <p className="text-xs font-semibold text-indigo-900">Kas Internal Divisi</p>
            <Wallet className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-1 font-mono text-lg font-bold text-indigo-900">
            {formatRupiah(internalSummary.collected)}
          </p>
          <p className="mt-0.5 text-[11px] text-indigo-700">
            Terkumpul · Belum lunas: {formatRupiah(internalSummary.outstanding)}
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm">
          <div className="flex items-center justify-between gap-1">
            <p className="text-xs font-semibold text-amber-900">Antrean Antar-Divisi</p>
            <ClipboardCheck className="h-4 w-4 text-amber-700" />
          </div>
          <p className="mt-1 font-mono text-lg font-bold text-amber-900">
            {pendingApprovalFines.length} pending
          </p>
          <p className="mt-0.5 text-[11px] text-amber-800">
            Total audit antar-divisi: {interDivisionAuditFines.length} pengajuan
          </p>
        </div>
      </div>

      {/* Create Fine Form (2 Modes: MEMBER vs DIVISION) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => {
                  setCreateMode("MEMBER");
                  setCreateFeedback(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  createMode === "MEMBER"
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Mode 1: Denda Anggota
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateMode("DIVISION");
                  setFundDestination("INTI");
                  setCreateFeedback(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  createMode === "DIVISION"
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Building2 className="h-3.5 w-3.5" />
                Mode 2: Denda Antar-Divisi
              </button>
            </div>
          </div>

          {isInti && (
            <button
              type="button"
              disabled={activeMembers.length === 0}
              onClick={() => setShowExitModal(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 transition cursor-pointer"
            >
              <UserMinus className="h-4 w-4" />
              Proses Anggota Keluar (Exit Settlement)
            </button>
          )}
        </div>

        <form onSubmit={handleSubmitCreateFine} className="space-y-4">
          {createMode === "MEMBER" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Anggota {!isInti && userDivisionName ? `(Divisi ${userDivisionName})` : ""} *
                </label>
                <MemberSearchSelect
                  members={members}
                  value={selectedMemberId}
                  onChange={setSelectedMemberId}
                  required
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tujuan Dana *
                </label>
                <select
                  value={fundDestination}
                  onChange={(e) => setFundDestination(e.target.value as FineFundDestination)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="INTI">Setor ke Pusat (INTI)</option>
                  <option value="DIVISION_INTERNAL">Kas Internal Divisi</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nominal (Rp) *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="25000"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Keterangan / Alasan *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={500}
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder="Contoh: Telat rapat divisi"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="sm:col-span-12 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-500">
                  {fundDestination === "DIVISION_INTERNAL" ? (
                    <>
                      <strong>Kas Internal Divisi:</strong> Dicatat di ledger terpisah divisi, tidak
                      dicampur ke saldo pusat atau antrean <code>/settlements</code>.
                    </>
                  ) : (
                    <>
                      <strong>Setor ke Pusat (INTI):</strong> Wajib untuk denda Kas Pleno, piutang
                      Danus, atau denda organisasi. Langsung aktif (<code>APPROVED</code> /{" "}
                      <code>UNPAID</code>).
                    </>
                  )}
                </p>
                <button
                  type="submit"
                  disabled={isSubmittingCreate || members.length === 0}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  {isSubmittingCreate ? "Menyimpan..." : "Simpan Denda Anggota"}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-950">
                <Info className="h-4 w-4 mt-0.5 shrink-0 text-indigo-600" />
                <span>
                  <strong>Aturan Denda Antar-Divisi:</strong> Tujuan dana otomatis terkunci ke{" "}
                  <strong>Pusat (INTI)</strong> (dilarang ke kas internal divisi &amp; tidak
                  memotong Pagu RAB). Status awal adalah <code>PENDING_APPROVAL</code> sampai
                  ditinjau Bendahara Inti, dan tercatat transparan di tab Audit.
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Divisi Target (termasuk Inti) *
                  </label>
                  <select
                    required
                    value={targetDivisionId}
                    onChange={(e) => setTargetDivisionId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="__INTI__">Inti (Pusat)</option>
                    {interDivisionTargetOptions.map((d) => (
                      <option key={d.id} value={d.id}>
                        Divisi {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Denda (Rp bulat) *
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    required
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="Contoh: 50000"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                  />
                </div>

                <div className="sm:col-span-5">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Foto Bukti Opsional (&lt; 200 KB)
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                      <Upload className="h-3.5 w-3.5" />
                      {isCompressing ? "Mengompres..." : "Pilih Foto Bukti"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleEvidenceChange}
                        className="hidden"
                      />
                    </label>
                    {evidenceInfo && (
                      <span className="truncate text-[11px] font-medium text-emerald-700">
                        {evidenceInfo}
                      </span>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-12">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Alasan Pengajuan Denda Antar-Divisi (Wajib, minimal 10 karakter) *
                  </label>
                  <textarea
                    rows={2}
                    required
                    minLength={10}
                    maxLength={500}
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                    placeholder="Jelaskan kronologi pelanggaran, tanggal kejadian, dan dasar pengenaan denda..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSubmittingCreate || isCompressing}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  {isSubmittingCreate ? "Mengirim Pengajuan..." : "Ajukan Denda Antar-Divisi"}
                </button>
              </div>
            </div>
          )}
        </form>
      </section>

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("CENTRAL")}
          className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
            activeTab === "CENTRAL"
              ? "bg-slate-900 text-white"
              : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
          }`}
        >
          Tagihan Pusat &amp; Anggota ({centralFines.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("DIVISION_INTERNAL")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
            activeTab === "DIVISION_INTERNAL"
              ? "bg-indigo-700 text-white"
              : "bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-50"
          }`}
        >
          <Wallet className="h-3.5 w-3.5" />
          Kas Internal Divisi ({internalDivisionFines.length})
        </button>

        {isInti && (
          <button
            type="button"
            onClick={() => setActiveTab("APPROVAL_QUEUE")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
              activeTab === "APPROVAL_QUEUE"
                ? "bg-amber-600 text-white"
                : "bg-white border border-amber-300 text-amber-900 hover:bg-amber-50"
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            Antrean Approval
            {pendingApprovalFines.length > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  activeTab === "APPROVAL_QUEUE"
                    ? "bg-white text-amber-800"
                    : "bg-amber-500 text-white"
                }`}
              >
                {pendingApprovalFines.length}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab("INTER_DIV_AUDIT")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
            activeTab === "INTER_DIV_AUDIT"
              ? "bg-slate-900 text-white"
              : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          Riwayat Audit Antar-Divisi ({interDivisionAuditFines.length})
        </button>
      </div>

      {/* TAB 1: CENTRAL APPROVED FINES */}
      {activeTab === "CENTRAL" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700"
            >
              <option value="ACTIVE">Belum Lunas (UNPAID &amp; PARTIAL)</option>
              <option value="ALL">Semua Status</option>
              <option value="UNPAID">UNPAID</option>
              <option value="PARTIAL">PARTIAL</option>
              <option value="PAID">PAID</option>
              <option value="WRITTEN_OFF">WRITTEN_OFF</option>
            </select>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700"
            >
              <option value="ALL">Semua Jenis Tagihan</option>
              <option value="INTER_DIVISION">Denda Antar-Divisi</option>
              <option value="DANUS_LATE">Denda Telat Danus</option>
              <option value="DANUS_DEBT">Piutang Danus</option>
              <option value="MANUAL_FINE">Denda Manual Anggota</option>
              <option value="EXIT_SETTLEMENT">Exit Settlement</option>
            </select>

            {isInti && (
              <select
                value={divisionFilter}
                onChange={(e) => setDivisionFilter(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700"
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

          {filteredCentralFines.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Tidak ada tagihan denda/piutang pusat yang sesuai filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCentralFines.map((f) => {
                const remaining = Math.max(0, f.adjusted_amount - f.paid_amount);
                const isOpen = f.status === "UNPAID" || f.status === "PARTIAL";
                const isDivisionTarget = f.target_type === "DIVISION";
                const canPay = isOpen && remaining > 0 && (!isDivisionTarget || isInti);

                return (
                  <div
                    key={f.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {getTargetLabel(f)}
                        </span>
                        {!isDivisionTarget && f.member?.nim && (
                          <span className="font-mono text-xs text-slate-500">{f.member.nim}</span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isDivisionTarget
                              ? "bg-rose-100 text-rose-800"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {fineTypeLabel(f)}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${fineStatusBadge(
                            f.status
                          )}`}
                        >
                          {f.status}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600">
                        {isDivisionTarget ? (
                          <>
                            Diajukan oleh: <strong>{getIssuerLabel(f)}</strong> ·{" "}
                          </>
                        ) : (
                          <>
                            Divisi: <strong>{f.member?.division?.name ?? "-"}</strong> ·{" "}
                          </>
                        )}
                        {f.reason || f.notes || "-"}
                      </p>

                      {f.danus_session && (
                        <p className="inline-flex items-center gap-1 text-[11px] text-amber-800">
                          <ShoppingBag className="h-3 w-3" />
                          Sesi Danus: {f.danus_session.title} ({f.danus_session.session_date})
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span>Dibuat: {formatWibDateTime(f.created_at)}</span>
                        {f.evidence_url && (
                          <button
                            type="button"
                            disabled={loadingEvidenceId === f.id}
                            onClick={() => handleViewEvidence(f)}
                            className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline cursor-pointer"
                          >
                            <Eye className="h-3 w-3" />
                            {loadingEvidenceId === f.id ? "Memuat..." : "Lihat Bukti"}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:items-end gap-2 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="font-mono text-base font-bold text-slate-900">
                          Sisa: {formatRupiah(remaining)}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Tagihan: {formatRupiah(f.adjusted_amount)} · Terbayar:{" "}
                          {formatRupiah(f.paid_amount)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canPay && (
                          <button
                            type="button"
                            onClick={() => setPayTarget(f)}
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            Bayar
                          </button>
                        )}
                        {isInti && isOpen && (
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustMode("ADJUST");
                              setAdjustTarget(f);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            Ubah / Hapus
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SEPARATE LEDGER — KAS INTERNAL DIVISI */}
      {activeTab === "DIVISION_INTERNAL" && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-indigo-950">
                Ledger Terpisah: Kas Internal Divisi
                {!isInti && userDivisionName ? ` (${userDivisionName})` : ""}
              </h2>
              <p className="text-xs text-indigo-800">
                Seluruh denda dengan tujuan <code>DIVISION_INTERNAL</code> tercatat terpisah di
                sini dan <strong>tidak dicampur</strong> ke Saldo Likuid Pusat maupun antrean{" "}
                <code>/settlements</code>.
              </p>
            </div>
            <div className="flex gap-4 shrink-0 text-right">
              <div>
                <p className="text-[11px] text-indigo-700">Terkumpul</p>
                <p className="font-mono text-base font-bold text-emerald-700">
                  {formatRupiah(internalSummary.collected)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-indigo-700">Belum Lunas</p>
                <p className="font-mono text-base font-bold text-rose-700">
                  {formatRupiah(internalSummary.outstanding)}
                </p>
              </div>
            </div>
          </div>

          {internalDivisionFines.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-indigo-200 bg-white p-8 text-center text-sm text-slate-500">
              Belum ada catatan denda Kas Internal Divisi.
            </div>
          ) : (
            <div className="space-y-3">
              {internalDivisionFines.map((f) => {
                const remaining = Math.max(0, f.adjusted_amount - f.paid_amount);
                const isOpen = f.status === "UNPAID" || f.status === "PARTIAL";

                return (
                  <div
                    key={f.id}
                    className="rounded-2xl border border-indigo-100 bg-white p-4 shadow-sm flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {getTargetLabel(f)}
                        </span>
                        {f.member?.nim && (
                          <span className="font-mono text-xs text-slate-500">{f.member.nim}</span>
                        )}
                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                          DIVISION_INTERNAL
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${fineStatusBadge(
                            f.status
                          )}`}
                        >
                          {f.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">
                        Divisi: <strong>{f.member?.division?.name ?? "-"}</strong> ·{" "}
                        {f.reason || f.notes || "-"}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Dibuat: {formatWibDateTime(f.created_at)}
                      </p>
                    </div>

                    <div className="flex flex-col sm:items-end gap-2 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="font-mono text-base font-bold text-slate-900">
                          Sisa: {formatRupiah(remaining)}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Tagihan: {formatRupiah(f.adjusted_amount)} · Terbayar:{" "}
                          {formatRupiah(f.paid_amount)}
                        </p>
                      </div>
                      {isOpen && remaining > 0 && (
                        <button
                          type="button"
                          onClick={() => setPayTarget(f)}
                          className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                        >
                          <Banknote className="h-3.5 w-3.5" />
                          Catat Lunas Internal
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: APPROVAL QUEUE (INTI ONLY) */}
      {isInti && activeTab === "APPROVAL_QUEUE" && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
            <h2 className="text-sm font-bold text-amber-950">
              Antrean Persetujuan Denda Antar-Divisi (Khusus INTI)
            </h2>
            <p className="text-xs text-amber-900 mt-0.5">
              Tinjau pengajuan denda antar-divisi. Keputusan <strong>Approve</strong> mengaktifkan
              tagihan ke Pusat (<code>INTI</code>); keputusan <strong>Reject</strong> wajib disertai
              catatan alasan (<code>review_note</code>) yang tampil transparan di tab Audit.
            </p>
          </div>

          {pendingApprovalFines.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Tidak ada pengajuan denda antar-divisi yang menunggu persetujuan.
            </div>
          ) : (
            <div className="space-y-3">
              {pendingApprovalFines.map((f) => (
                <div
                  key={f.id}
                  className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
                          PENDING_APPROVAL
                        </span>
                        <span className="text-sm font-bold text-slate-900">
                          {getIssuerLabel(f)} &rarr; {getTargetLabel(f)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">{f.reason || f.notes || "-"}</p>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span>Diajukan: {formatWibDateTime(f.created_at)}</span>
                        {f.creator?.full_name && <span>Oleh: {f.creator.full_name}</span>}
                        {f.evidence_url && (
                          <button
                            type="button"
                            disabled={loadingEvidenceId === f.id}
                            onClick={() => handleViewEvidence(f)}
                            className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            {loadingEvidenceId === f.id ? "Memuat..." : "Lihat Foto Bukti"}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="text-left sm:text-right shrink-0">
                      <p className="text-[11px] text-slate-500">Nominal Diajukan</p>
                      <p className="font-mono text-lg font-bold text-slate-900">
                        {formatRupiah(f.original_amount)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => setRejectReviewTarget(f)}
                      disabled={isReviewing}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject (Wajib Catatan)
                    </button>

                    <form action={reviewAction}>
                      <input type="hidden" name="fineId" value={f.id} />
                      <input type="hidden" name="decision" value="APPROVED" />
                      <input
                        type="hidden"
                        name="reviewNote"
                        value="Disetujui oleh Bendahara Inti."
                      />
                      <button
                        type="submit"
                        disabled={isReviewing}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {isReviewing ? "Memproses..." : "Approve (Aktifkan Tagihan)"}
                      </button>
                    </form>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: TRANSPARENT INTER-DIVISION AUDIT LOG (READ-ONLY FOR ALL DIVISI & INTI) */}
      {activeTab === "INTER_DIV_AUDIT" && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <h2 className="text-sm font-bold text-slate-900">
              Riwayat Audit Denda Antar-Divisi (Transparan · Read-Only)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Seluruh Bendahara Divisi dapat memantau riwayat pengajuan denda antar-divisi beserta
              keputusan dan catatan review dari Bendahara Inti sebagai mekanisme kontrol sosial
              terbuka (termasuk apabila <strong>Inti</strong> menjadi pihak terdenda).
            </p>
          </div>

          {/* Mobile Card View (< md) */}
          <div className="block md:hidden space-y-3">
            {interDivisionAuditFines.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                Belum ada pengajuan denda antar-divisi.
              </div>
            ) : (
              interDivisionAuditFines.map((f) => (
                <div
                  key={f.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-500">
                        {getIssuerLabel(f)} &rarr;{" "}
                        <span className="font-bold text-rose-700">{getTargetLabel(f)}</span>
                      </p>
                      <p className="font-mono text-base font-bold text-slate-900 mt-0.5">
                        {formatRupiah(f.adjusted_amount)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${approvalStatusBadge(
                        f.approval_status
                      )}`}
                    >
                      {f.approval_status ?? "APPROVED"}
                    </span>
                  </div>

                  <p className="text-xs text-slate-700">{f.reason || f.notes || "-"}</p>

                  <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5 text-xs">
                    <p className="text-[10px] font-semibold uppercase text-slate-500">
                      Catatan Review INTI
                    </p>
                    <p className="mt-0.5 text-slate-700">
                      {f.review_note || "Menunggu review Bendahara Inti"}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                    <span>{formatWibDateTime(f.created_at)}</span>
                    {f.evidence_url && (
                      <button
                        type="button"
                        disabled={loadingEvidenceId === f.id}
                        onClick={() => handleViewEvidence(f)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {loadingEvidenceId === f.id ? "Memuat..." : "Lihat Bukti"}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">Waktu</th>
                    <th className="px-3 py-2.5">Pengaju &rarr; Target</th>
                    <th className="px-3 py-2.5">Alasan</th>
                    <th className="px-3 py-2.5 text-right">Nominal</th>
                    <th className="px-3 py-2.5">Status Review</th>
                    <th className="px-3 py-2.5">Catatan Review INTI</th>
                    <th className="px-3 py-2.5">Bukti</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {interDivisionAuditFines.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                        Belum ada pengajuan denda antar-divisi.
                      </td>
                    </tr>
                  ) : (
                    interDivisionAuditFines.map((f) => (
                      <tr key={f.id} className="hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">
                          {formatWibDateTime(f.created_at)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span className="font-semibold text-slate-800">{getIssuerLabel(f)}</span>
                          <span className="mx-1.5 text-slate-400">&rarr;</span>
                          <span className="font-bold text-rose-700">{getTargetLabel(f)}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 max-w-xs">
                          {f.reason || f.notes || "-"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-bold text-slate-900">
                          {formatRupiah(f.adjusted_amount)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${approvalStatusBadge(
                              f.approval_status
                            )}`}
                          >
                            {f.approval_status ?? "APPROVED"}
                          </span>
                          {f.approval_status === "APPROVED" && (
                            <span className="ml-1.5 text-[10px] font-semibold text-slate-500">
                              ({f.status})
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 max-w-xs">
                          {f.review_note ? (
                            <div>
                              <p>{f.review_note}</p>
                              {f.reviewed_at && (
                                <p className="text-[10px] text-slate-400 mt-0.5">
                                  {f.reviewer?.full_name ? `${f.reviewer.full_name} · ` : ""}
                                  {formatWibDateTime(f.reviewed_at)}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">Menunggu review</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {f.evidence_url ? (
                            <button
                              type="button"
                              disabled={loadingEvidenceId === f.id}
                              onClick={() => handleViewEvidence(f)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                            >
                              <Eye className="h-3 w-3" />
                              {loadingEvidenceId === f.id ? "..." : "Lihat"}
                            </button>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* MODAL: PAY FINE */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await payAction(fd);
              setPayTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Catat Pelunasan Denda</h3>
                <p className="text-xs text-slate-500">
                  {getTargetLabel(payTarget)} · {fineTypeLabel(payTarget)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="fineId" value={payTarget.id} />
            <input type="hidden" name="memberId" value={payTarget.member_id ?? ""} />
            <input type="hidden" name="fineType" value={payTarget.type} />

            {payTarget.fund_destination === "DIVISION_INTERNAL" && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-900">
                Pelunasan ini masuk ke <strong>Kas Internal Divisi</strong> (ledger terpisah) dan
                tidak dicampur ke saldo pusat atau antrean <code>/settlements</code>.
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nominal Bayar (Maks.{" "}
                {formatRupiah(Math.max(0, payTarget.adjusted_amount - payTarget.paid_amount))}) *
              </label>
              <input
                name="amount"
                type="number"
                min={1}
                max={Math.max(1, payTarget.adjusted_amount - payTarget.paid_amount)}
                step={1}
                defaultValue={Math.max(0, payTarget.adjusted_amount - payTarget.paid_amount)}
                required
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Metode Pembayaran *
              </label>
              <select
                name="paymentMethod"
                defaultValue="CASH"
                required
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="CASH">Tunai (CASH)</option>
                <option value="QRIS">QRIS</option>
                {(payTarget.fund_destination === "DIVISION_INTERNAL" ||
                  payTarget.target_type === "DIVISION") && (
                  <option value="TRANSFER">Transfer Bank</option>
                )}
              </select>
            </div>

            {payTarget.fund_destination !== "DIVISION_INTERNAL" && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Akun Dompet Tujuan *
                </label>
                <select
                  name="cashAccountId"
                  required
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {eligiblePayAccounts.length === 0 && (
                    <option value="">Tidak ada akun kas tujuan yang tersedia</option>
                  )}
                  {eligiblePayAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      [{acc.wallet_group}] {acc.name} ({formatRupiah(acc.current_balance)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={
                  isPaying ||
                  (payTarget.fund_destination !== "DIVISION_INTERNAL" &&
                    eligiblePayAccounts.length === 0)
                }
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {isPaying ? "Menyimpan..." : "Simpan Pelunasan"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: REJECT INTER-DIVISION FINE (INTI ONLY, MANDATORY REVIEW NOTE) */}
      {isInti && rejectReviewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await reviewAction(fd);
              setRejectReviewTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-rose-900">Tolak Pengajuan Antar-Divisi</h3>
                <p className="text-xs text-slate-500">
                  {getIssuerLabel(rejectReviewTarget)} &rarr; {getTargetLabel(rejectReviewTarget)} (
                  {formatRupiah(rejectReviewTarget.original_amount)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectReviewTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="fineId" value={rejectReviewTarget.id} />
            <input type="hidden" name="decision" value="REJECTED" />

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Alasan Penolakan (review_note, wajib min. 3 karakter) *
              </label>
              <textarea
                name="reviewNote"
                rows={3}
                required
                minLength={3}
                maxLength={500}
                placeholder="Catatan ini akan ditampilkan secara transparan di Riwayat Audit Denda Antar-Divisi..."
                className="w-full rounded-xl border border-rose-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectReviewTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isReviewing}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {isReviewing ? "Menyimpan..." : "Tolak Pengajuan"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ADJUST / WRITE-OFF (INTI ONLY) */}
      {isInti && adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await adjustAction(fd);
              setAdjustTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Penyesuaian / Penghapusan Tagihan
                </h3>
                <p className="text-xs text-slate-500">
                  {getTargetLabel(adjustTarget)} · {fineTypeLabel(adjustTarget)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="fineId" value={adjustTarget.id} />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAdjustMode("ADJUST")}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  adjustMode === "ADJUST"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                Ubah Nominal
              </button>
              <button
                type="button"
                onClick={() => setAdjustMode("WRITTEN_OFF")}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  adjustMode === "WRITTEN_OFF"
                    ? "border-rose-600 bg-rose-600 text-white"
                    : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                Hapus Buku (WRITTEN_OFF)
              </button>
            </div>

            <input type="hidden" name="action" value={adjustMode} />

            {adjustMode === "ADJUST" && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nominal Final Baru (Rp) *
                </label>
                <input
                  name="adjustedAmount"
                  type="number"
                  min={adjustTarget.paid_amount}
                  step={1}
                  defaultValue={adjustTarget.adjusted_amount}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Penyesuaian / Penghapusan *
              </label>
              <input
                name="notes"
                type="text"
                required
                minLength={3}
                maxLength={250}
                placeholder="Contoh: Keringanan rapat BPH"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isAdjusting}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {isAdjusting ? "Menyimpan..." : "Simpan"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: EXIT SETTLEMENT (INTI ONLY) */}
      {isInti && showExitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await exitAction(fd);
              setShowExitModal(false);
            }}
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Proses Anggota Keluar (Exit Settlement)
                </h3>
                <p className="text-xs text-slate-500">
                  Menghentikan tagihan rutin baru dan menggabungkan tunggakan + percepatan Kas Pleno
                  + denda lama menjadi 1 tagihan tunggal.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowExitModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Anggota Aktif *
              </label>
              <MemberSearchSelect
                name="memberId"
                members={activeMembers}
                value={effectiveExitMemberId}
                onChange={setExitMemberId}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Bulan Keluar (1 s/d {settings.periodMonths}) *
              </label>
              <input
                name="exitMonth"
                type="number"
                min={1}
                max={settings.periodMonths}
                value={exitMonth}
                onChange={(e) => setExitMonth(Math.max(1, Number(e.target.value) || 1))}
                required
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            {exitPreview && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-600">Tunggakan Kas Pleno &amp; Divisi:</span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.kasPlenoArrears + exitPreview.kasDivisiArrears)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Percepatan Kas Pleno s/d akhir:</span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.kasPlenoAccelerated)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    Denda &amp; Piutang Lama ({exitPreview.mergedFinesCount} item):
                  </span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.unpaidFinesTotal)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-amber-200 pt-1.5 font-bold text-slate-900">
                  <span>Total Tagihan Exit Settlement:</span>
                  <span className="font-mono">{formatRupiah(exitPreview.grandTotal)}</span>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Keluar (Opsional)
              </label>
              <input
                name="notes"
                type="text"
                maxLength={250}
                placeholder="Contoh: Mengundurkan diri karena alasan akademik"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowExitModal(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isProcessingExit || !exitMember}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {isProcessingExit ? "Memproses..." : "Proses Exit Settlement"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: SIGNED URL EVIDENCE VIEWER */}
      {evidenceModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/75 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 truncate">{evidenceModal.label}</h3>
              <button
                type="button"
                onClick={() => setEvidenceModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={evidenceModal.url}
                alt={evidenceModal.label}
                className="max-h-[70vh] w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
