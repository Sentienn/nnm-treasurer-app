"use client";

import { useActionState, useMemo, useState } from "react";
import {
  Plus,
  CheckCircle2,
  AlertCircle,
  Banknote,
  SlidersHorizontal,
  UserMinus,
  ShoppingBag,
  X,
} from "lucide-react";
import {
  adjustOrWriteoffFineAction,
  createManualFineAction,
  payFineAction,
} from "@/lib/actions/fines";
import { processMemberExitAction } from "@/lib/actions/members";
import { calculateExitPreview } from "@/lib/fees";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  CashAccountRow,
  DivisionRow,
  FeeSettingsConfig,
  FineStatus,
  FineType,
  FineWithMemberRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
  UserRole,
} from "@/lib/types";

interface FinesManagerProps {
  userRole: UserRole;
  fines: FineWithMemberRow[];
  members: MemberRow[];
  divisions: DivisionRow[];
  cashAccounts: CashAccountRow[];
  settings: FeeSettingsConfig;
  waivers: MemberWaiverRow[];
  payments: MemberPaymentRow[];
}

function fineTypeLabel(type: FineType): string {
  switch (type) {
    case "DANUS_LATE":
      return "Denda Telat Danus";
    case "DANUS_DEBT":
      return "Piutang Danus";
    case "MANUAL_FINE":
      return "Denda Manual";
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

export function FinesManager({
  userRole,
  fines,
  members,
  divisions,
  cashAccounts,
  settings,
  waivers,
  payments,
}: FinesManagerProps) {
  const isInti = userRole === "INTI";

  const [statusFilter, setStatusFilter] = useState<string>("ACTIVE");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");

  const [payTarget, setPayTarget] = useState<FineWithMemberRow | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<FineWithMemberRow | null>(null);
  const [adjustMode, setAdjustMode] = useState<"ADJUST" | "WRITTEN_OFF">("ADJUST");

  // Exit Settlement modal state (INTI only)
  const activeMembers = useMemo(
    () => members.filter((m) => m.status === "ACTIVE"),
    [members]
  );
  const [showExitModal, setShowExitModal] = useState(false);
  const [exitMemberId, setExitMemberId] = useState<string>(activeMembers[0]?.id ?? "");
  const [exitMonth, setExitMonth] = useState<number>(1);

  const [manualState, manualAction, isCreatingManual] = useActionState(
    createManualFineAction,
    null
  );
  const [payState, payAction, isPaying] = useActionState(payFineAction, null);
  const [adjustState, adjustAction, isAdjusting] = useActionState(
    adjustOrWriteoffFineAction,
    null
  );
  const [exitState, exitAction, isProcessingExit] = useActionState(
    processMemberExitAction,
    null
  );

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

  const filteredFines = useMemo(() => {
    return fines.filter((f) => {
      if (statusFilter === "ACTIVE" && !["UNPAID", "PARTIAL"].includes(f.status)) return false;
      if (statusFilter !== "ALL" && statusFilter !== "ACTIVE" && f.status !== statusFilter) {
        return false;
      }
      if (typeFilter !== "ALL" && f.type !== typeFilter) return false;
      if (divisionFilter !== "ALL" && f.member?.division_id !== divisionFilter) return false;
      return true;
    });
  }, [fines, statusFilter, typeFilter, divisionFilter]);

  const summary = useMemo(() => {
    let outstanding = 0;
    let paid = 0;
    let openCount = 0;
    for (const f of fines) {
      if (f.status === "UNPAID" || f.status === "PARTIAL") {
        outstanding += Math.max(0, f.adjusted_amount - f.paid_amount);
        openCount += 1;
      }
      if (f.status !== "VOIDED") {
        paid += f.paid_amount;
      }
    }
    return { outstanding, paid, openCount };
  }, [fines]);

  const eligiblePayAccounts = useMemo(() => {
    if (!payTarget) return [];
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

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[manualState, payState, adjustState, exitState].map((st, idx) =>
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

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Total Piutang &amp; Denda Belum Lunas</p>
          <p className="mt-1 font-mono text-lg font-bold text-rose-700">
            {formatRupiah(summary.outstanding)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Total Sudah Terbayar</p>
          <p className="mt-1 font-mono text-lg font-bold text-emerald-700">
            {formatRupiah(summary.paid)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Tagihan Aktif (UNPAID / PARTIAL)</p>
          <p className="mt-1 font-mono text-lg font-bold text-slate-900">
            {summary.openCount} item
          </p>
        </div>
      </div>

      {/* INTI Quick Actions: Manual Fine + Process Member Exit */}
      {isInti && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              Tambah Denda Manual / Proses Anggota Keluar (Khusus INTI)
            </h2>
            <button
              type="button"
              disabled={activeMembers.length === 0}
              onClick={() => setShowExitModal(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 transition"
            >
              <UserMinus className="h-4 w-4" />
              Proses Anggota Keluar (Exit Settlement)
            </button>
          </div>

          <form action={manualAction} className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-600 mb-1">Anggota *</label>
              <select
                name="memberId"
                required
                disabled={isCreatingManual}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="">Pilih anggota...</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name} ({m.division?.name ?? "-"})
                    {m.status === "EXITED" ? " [EXITED]" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Nominal (Rp bulat) *
              </label>
              <input
                name="amount"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                required
                disabled={isCreatingManual}
                placeholder="Contoh: 25000"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-600 mb-1">Keterangan *</label>
              <input
                name="notes"
                type="text"
                required
                minLength={3}
                maxLength={250}
                disabled={isCreatingManual}
                placeholder="Contoh: Telat rapat pleno"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div className="sm:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={isCreatingManual}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                {isCreatingManual ? "..." : "Tambah"}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filters */}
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
          <option value="DANUS_LATE">Denda Telat Danus</option>
          <option value="DANUS_DEBT">Piutang Danus</option>
          <option value="MANUAL_FINE">Denda Manual</option>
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

      {/* Fines List */}
      {filteredFines.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          Tidak ada tagihan denda/piutang sesuai filter saat ini.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredFines.map((f) => {
            const remaining = Math.max(0, f.adjusted_amount - f.paid_amount);
            const isPayable = f.status === "UNPAID" || f.status === "PARTIAL";

            return (
              <div
                key={f.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${fineStatusBadge(
                          f.status
                        )}`}
                      >
                        {f.status}
                      </span>
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                        {fineTypeLabel(f.type)}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {f.member?.division?.name ?? "-"}
                      </span>
                      {f.danus_session && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          <ShoppingBag className="h-3 w-3" />
                          Sesi Danus: {f.danus_session.title} ({f.danus_session.session_date})
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-900">
                      {f.member?.full_name ?? "Anggota"}{" "}
                      <span className="font-mono text-xs font-normal text-slate-400">
                        {f.member?.nim}
                      </span>
                    </p>
                    {f.notes && <p className="text-xs text-slate-600">{f.notes}</p>}
                    <p className="text-[11px] text-slate-400">
                      Dibuat {formatWibDateTime(f.created_at)}
                      {f.creator?.full_name ? ` oleh ${f.creator.full_name}` : ""}
                      {f.payment_method && (
                        <>
                          {" "}
                          · Metode: <strong className="text-slate-600">{f.payment_method}</strong>
                        </>
                      )}
                      {f.cash_account?.name && (
                        <>
                          {" "}
                          · Dompet:{" "}
                          <strong className="text-slate-600">{f.cash_account.name}</strong>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="text-left sm:text-right space-y-0.5">
                    <p className="text-[11px] text-slate-500">Sisa Tagihan</p>
                    <p className="font-mono text-base font-bold text-slate-900">
                      {formatRupiah(remaining)}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Tagihan: {formatRupiah(f.adjusted_amount)}
                      {f.adjusted_amount !== f.original_amount && (
                        <> (awal {formatRupiah(f.original_amount)})</>
                      )}{" "}
                      · Dibayar: {formatRupiah(f.paid_amount)}
                    </p>
                  </div>
                </div>

                {isPayable && (
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                    {isInti && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode("ADJUST");
                          setAdjustTarget(f);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Keringanan / Hapus Buku
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPayTarget(f)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Banknote className="h-3.5 w-3.5" />
                      Catat Pelunasan
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Pay Fine (CASH or QRIS + target cash_accounts) */}
      {payTarget && (() => {
        const remaining = Math.max(0, payTarget.adjusted_amount - payTarget.paid_amount);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <form
              action={async (fd) => {
                await payAction(fd);
                setPayTarget(null);
              }}
              className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  Catat Pelunasan Denda / Piutang
                </h3>
                <button
                  type="button"
                  onClick={() => setPayTarget(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <input type="hidden" name="fineId" value={payTarget.id} />
              <input type="hidden" name="memberId" value={payTarget.member_id} />
              <input type="hidden" name="fineType" value={payTarget.type} />

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                <p className="font-bold text-slate-900">
                  {payTarget.member?.full_name} ({fineTypeLabel(payTarget.type)})
                </p>
                <p className="text-slate-600">
                  Sisa tagihan:{" "}
                  <strong className="font-mono text-rose-700">{formatRupiah(remaining)}</strong>
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Bayar (Rp bulat, boleh cicil/PARTIAL) *
                  </label>
                  <input
                    name="amount"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={remaining}
                    step={1}
                    defaultValue={remaining}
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
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="CASH">CASH (Tunai)</option>
                    <option value="QRIS">QRIS</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Akun Dompet Tujuan (cash_accounts) *
                  </label>
                  <select
                    name="cashAccountId"
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {eligiblePayAccounts.length === 0 && (
                      <option value="">Belum ada akun kas aktif</option>
                    )}
                    {eligiblePayAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        [{acc.wallet_group === "INTI_WALLET" ? "INTI" : "DIVISI"}] {acc.name} (
                        {formatRupiah(acc.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isPaying || eligiblePayAccounts.length === 0}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {isPaying ? "Menyimpan..." : "Simpan Pelunasan"}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Modal: Adjust / Write-off Fine (INTI only) */}
      {isInti && adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await adjustAction(fd);
              setAdjustTarget(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Keringanan / Hapus Buku Tagihan (INTI)
              </h3>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="fineId" value={adjustTarget.id} />

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
              <p className="font-bold text-slate-900">
                {adjustTarget.member?.full_name} ({fineTypeLabel(adjustTarget.type)})
              </p>
              <p className="text-slate-600">
                Tagihan saat ini:{" "}
                <strong className="font-mono">{formatRupiah(adjustTarget.adjusted_amount)}</strong>{" "}
                · Sudah dibayar:{" "}
                <strong className="font-mono">{formatRupiah(adjustTarget.paid_amount)}</strong>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustMode("ADJUST")}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                  adjustMode === "ADJUST"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700"
                }`}
              >
                Ubah Nominal (Keringanan)
              </button>
              <button
                type="button"
                onClick={() => setAdjustMode("WRITTEN_OFF")}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                  adjustMode === "WRITTEN_OFF"
                    ? "border-rose-600 bg-rose-600 text-white"
                    : "border-slate-200 bg-white text-slate-700"
                }`}
              >
                Hapus Buku (WRITTEN_OFF)
              </button>
            </div>
            <input type="hidden" name="action" value={adjustMode} />

            {adjustMode === "ADJUST" && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nominal Tagihan Baru (min {formatRupiah(adjustTarget.paid_amount)}) *
                </label>
                <input
                  name="adjustedAmount"
                  type="number"
                  inputMode="numeric"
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
                Alasan Penyesuaian / Penghapusan (Wajib untuk Audit Log) *
              </label>
              <textarea
                name="notes"
                rows={3}
                required
                minLength={3}
                maxLength={250}
                placeholder="Contoh: Keringanan disetujui Ketua & Bendahara Inti"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isAdjusting}
                className={`rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
                  adjustMode === "WRITTEN_OFF"
                    ? "bg-rose-600 hover:bg-rose-700"
                    : "bg-slate-900 hover:bg-slate-800"
                }`}
              >
                {isAdjusting ? "Menyimpan..." : "Konfirmasi"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Process Member Exit / Exit Settlement (INTI only) */}
      {isInti && showExitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await exitAction(fd);
              setShowExitModal(false);
            }}
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-amber-900">
                Proses Anggota Keluar (Exit Settlement)
              </h3>
              <button
                type="button"
                onClick={() => setShowExitModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Anggota Aktif *
                </label>
                <select
                  name="memberId"
                  required
                  value={effectiveExitMemberId}
                  onChange={(e) => setExitMemberId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {activeMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.full_name} ({m.division?.name ?? "-"})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bulan Keluar (1..{settings.periodMonths}) *
                </label>
                <select
                  name="exitMonth"
                  required
                  value={exitMonth}
                  onChange={(e) => setExitMonth(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {Array.from({ length: settings.periodMonths }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      Bulan {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {exitPreview && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs space-y-1.5">
                <p className="font-bold text-amber-950 mb-2">
                  Pratinjau Tagihan Tunggal Exit Settlement
                </p>
                <div className="flex justify-between">
                  <span className="text-slate-700">Tunggakan Kas Pleno (Bln 1..{exitMonth})</span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.kasPlenoArrears)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-700">Tunggakan Kas Divisi (Bln 1..{exitMonth})</span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.kasDivisiArrears)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-700">
                    Percepatan Kas Pleno (Bln {Math.min(exitMonth + 1, settings.periodMonths)}..
                    {settings.periodMonths})
                  </span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.kasPlenoAccelerated)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-700">Sisa Iuran Seragam</span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.seragamRemaining)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-700">
                    Denda &amp; Piutang Danus Lama ({exitPreview.mergedFinesCount} item digabung)
                  </span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(exitPreview.unpaidFinesTotal)}
                  </span>
                </div>
                {exitPreview.creditApplied > 0 && (
                  <div className="flex justify-between text-emerald-800">
                    <span>Potongan Kredit Bayar Muka (non-refundable)</span>
                    <span className="font-mono font-semibold">
                      -{formatRupiah(exitPreview.creditApplied)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between border-t border-amber-300 pt-2 text-sm font-bold text-amber-950">
                  <span>Total Exit Settlement</span>
                  <span className="font-mono">{formatRupiah(exitPreview.grandTotal)}</span>
                </div>
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              Tindakan ini akan mengubah status anggota menjadi <strong>EXITED</strong>, membebaskan
              kewajiban kas periode setelah keluar via <code>member_waivers</code>, mengecualikan
              anggota dari daftar penagihan <code>/cash</code>, dan menerbitkan 1 tagihan tunggal{" "}
              <code>EXIT_SETTLEMENT</code> di halaman ini.
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowExitModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isProcessingExit || !exitMember}
                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {isProcessingExit ? "Memproses..." : "Konfirmasi Anggota Keluar"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
