"use client";

import { useActionState, useMemo, useState } from "react";
import {
  PlusCircle,
  Ban,
  CheckCircle2,
  AlertCircle,
  Search,
  History,
  X,
} from "lucide-react";
import { recordMemberPaymentAction, voidMemberPaymentAction } from "@/lib/actions/cash";
import { getEffectiveFeeNominal, getMemberPaidAmount } from "@/lib/fees";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  CashAccountRow,
  DivisionRow,
  FeeSettingsConfig,
  FineAndSettlementRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
  PaymentFeeType,
  PaymentStatus,
  UserRole,
} from "@/lib/types";

interface CashManagerProps {
  userRole: UserRole;
  members: MemberRow[];
  divisions: DivisionRow[];
  waivers: MemberWaiverRow[];
  payments: MemberPaymentRow[];
  fines: FineAndSettlementRow[];
  accounts: CashAccountRow[];
  settings: FeeSettingsConfig;
}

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
  fines,
  accounts,
  settings,
}: CashManagerProps) {
  const isInti = userRole === "INTI";
  const months = useMemo(
    () => Array.from({ length: settings.periodMonths }, (_, i) => i + 1),
    [settings.periodMonths]
  );

  // Filters
  const [search, setSearch] = useState("");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");
  const [matrixTab, setMatrixTab] = useState<"KAS_PLENO" | "KAS_DIVISI" | "HISTORY">("KAS_PLENO");

  // Record payment form states
  const [selectedMemberId, setSelectedMemberId] = useState<string>(members[0]?.id ?? "");
  const [feeType, setFeeType] = useState<PaymentFeeType>("KAS_PLENO");
  const [periodMonth, setPeriodMonth] = useState<number>(1);
  const [amountInput, setAmountInput] = useState<string>("");
  const [isHistorical, setIsHistorical] = useState<boolean>(false);
  const [voidTarget, setVoidTarget] = useState<MemberPaymentRow | null>(null);

  const [recordState, recordAction, isRecording] = useActionState(recordMemberPaymentAction, null);
  const [voidState, voidAction, isVoiding] = useActionState(voidMemberPaymentAction, null);

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) ?? null,
    [members, selectedMemberId]
  );

  // Determine allowed fee types for selected member (EXITED cannot get routine fees)
  const allowedFeeTypes = useMemo<PaymentFeeType[]>(() => {
    if (!selectedMember) return ["KAS_PLENO", "KAS_DIVISI", "SERAGAM"];
    if (selectedMember.status === "EXITED") {
      return ["EXIT_SETTLEMENT", "FINE"];
    }
    return ["KAS_PLENO", "KAS_DIVISI", "SERAGAM", "FINE"];
  }, [selectedMember]);

  const effectiveFeeType: PaymentFeeType = allowedFeeTypes.includes(feeType)
    ? feeType
    : allowedFeeTypes[0];

  // Open fines / exit settlements for selected member
  const openFinesForMember = useMemo(() => {
    if (!selectedMember) return [];
    return fines.filter((f) => {
      if (f.member_id !== selectedMember.id) return false;
      if (f.status !== "UNPAID" && f.status !== "PARTIAL") return false;
      if (effectiveFeeType === "EXIT_SETTLEMENT") return f.type === "EXIT_SETTLEMENT";
      if (effectiveFeeType === "FINE") return f.type !== "EXIT_SETTLEMENT";
      return false;
    });
  }, [fines, selectedMember, effectiveFeeType]);

  // Suggested remaining amount for the current selection
  const suggestedAmount = useMemo(() => {
    if (!selectedMember) return 0;
    if (effectiveFeeType === "KAS_PLENO" || effectiveFeeType === "KAS_DIVISI") {
      const expected = getEffectiveFeeNominal(
        waivers,
        selectedMember.id,
        effectiveFeeType,
        periodMonth,
        settings
      );
      const paid = getMemberPaidAmount(payments, selectedMember.id, effectiveFeeType, periodMonth);
      return Math.max(0, expected - paid);
    }
    if (effectiveFeeType === "SERAGAM") {
      const expected = getEffectiveFeeNominal(
        waivers,
        selectedMember.id,
        "SERAGAM",
        1,
        settings
      );
      const paid = getMemberPaidAmount(payments, selectedMember.id, "SERAGAM");
      return Math.max(0, expected - paid);
    }
    if (openFinesForMember.length > 0) {
      const target = openFinesForMember[0];
      return Math.max(0, target.adjusted_amount - target.paid_amount);
    }
    return 0;
  }, [selectedMember, effectiveFeeType, periodMonth, waivers, payments, settings, openFinesForMember]);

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

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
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
  }, [members, divisionFilter, search]);

  const exitSettlementMap = useMemo(() => {
    const map = new Map<string, FineAndSettlementRow>();
    for (const f of fines) {
      if (f.type === "EXIT_SETTLEMENT" && !map.has(f.member_id)) {
        map.set(f.member_id, f);
      }
    }
    return map;
  }, [fines]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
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
  }, [payments, divisionFilter, search]);

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[recordState, voidState].map((st, idx) =>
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

      {/* Record Member Payment Form */}
      <form
        action={recordAction}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <PlusCircle className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">Catat Pembayaran Anggota</h2>
          </div>
          {selectedMember && (
            <span className="text-xs text-slate-500">
              Sisa tagihan terpilih:{" "}
              <button
                type="button"
                onClick={() => setAmountInput(suggestedAmount > 0 ? String(suggestedAmount) : "")}
                className="font-mono font-bold text-indigo-700 underline hover:text-indigo-900"
              >
                {formatRupiah(suggestedAmount)}
              </button>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Anggota *</label>
            <select
              name="memberId"
              required
              value={selectedMemberId}
              onChange={(e) => {
                setSelectedMemberId(e.target.value);
                setAmountInput("");
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              {members.length === 0 && <option value="">Belum ada anggota</option>}
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name} ({m.nim}) — {m.division?.name ?? "-"}
                  {m.status === "EXITED" ? " [EXITED]" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Jenis Iuran / Tagihan *
            </label>
            <select
              name="feeType"
              required
              value={effectiveFeeType}
              onChange={(e) => {
                setFeeType(e.target.value as PaymentFeeType);
                setAmountInput("");
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              {allowedFeeTypes.map((ft) => (
                <option key={ft} value={ft}>
                  {FEE_TYPE_LABELS[ft]}
                </option>
              ))}
            </select>
            {selectedMember?.status === "EXITED" && (
              <p className="mt-1 text-[11px] text-amber-700">
                Anggota EXITED: hanya pelunasan EXIT_SETTLEMENT / Denda yang diizinkan.
              </p>
            )}
          </div>

          {(effectiveFeeType === "KAS_PLENO" || effectiveFeeType === "KAS_DIVISI") && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Bulan Periode *
              </label>
              <select
                name="periodMonth"
                required
                value={periodMonth}
                onChange={(e) => {
                  setPeriodMonth(Number(e.target.value));
                  setAmountInput("");
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    Bulan {m}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(effectiveFeeType === "EXIT_SETTLEMENT" || effectiveFeeType === "FINE") && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tagihan Terbuka
              </label>
              <select
                name="fineId"
                defaultValue={openFinesForMember[0]?.id ?? ""}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {openFinesForMember.length === 0 ? (
                  <option value="">Tidak ada tagihan UNPAID/PARTIAL</option>
                ) : (
                  openFinesForMember.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.type} — Sisa {formatRupiah(Math.max(0, f.adjusted_amount - f.paid_amount))}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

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
              placeholder={suggestedAmount > 0 ? String(suggestedAmount) : "Contoh: 20000"}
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
            </select>
          </div>

          <div>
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
            {isInti && !isHistorical && (
              <p className="mt-1 text-[11px] text-slate-500">
                Memilih akun INTI_WALLET langsung mencatat status VERIFIED_INTI &amp; menambah saldo
                Inti.
              </p>
            )}
          </div>
        </div>

        {/* Historical Toggle */}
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
              riwayat lunas sebelum sistem dipakai tanpa mengubah saldo akun kas saat ini.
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
            disabled={isRecording || members.length === 0}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
          >
            {isRecording ? "Menyimpan..." : "Simpan Pembayaran"}
          </button>
        </div>
      </form>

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
              className="w-full sm:w-52 rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-1.5 text-sm text-slate-900"
            />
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

      {/* Matrix Table (Kas Pleno / Kas Divisi + Seragam + Exit Settlement) */}
      {matrixTab !== "HISTORY" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="sticky left-0 z-10 bg-slate-50 px-3 py-3 text-left font-bold text-slate-700 min-w-[170px]">
                    Anggota
                  </th>
                  {months.map((m) => (
                    <th key={m} className="px-2.5 py-3 text-center font-bold text-slate-700">
                      Bln {m}
                    </th>
                  ))}
                  <th className="px-3 py-3 text-center font-bold text-slate-700">Seragam</th>
                  <th className="px-3 py-3 text-center font-bold text-slate-700">Exit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMembers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={months.length + 3}
                      className="px-4 py-8 text-center text-slate-500"
                    >
                      Tidak ada anggota yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredMembers.map((member) => {
                    const expectedSeragam = getEffectiveFeeNominal(
                      waivers,
                      member.id,
                      "SERAGAM",
                      1,
                      settings
                    );
                    const paidSeragam = getMemberPaidAmount(payments, member.id, "SERAGAM");
                    const seragamDone = paidSeragam >= expectedSeragam && expectedSeragam > 0;
                    const exitRow = exitSettlementMap.get(member.id);

                    return (
                      <tr key={member.id} className="hover:bg-slate-50/70">
                        <td className="sticky left-0 z-10 bg-white px-3 py-2.5">
                          <p className="font-semibold text-slate-900 truncate max-w-[165px]">
                            {member.full_name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {member.division?.name ?? "-"}
                            {member.status === "EXITED" && (
                              <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-800">
                                EXITED
                              </span>
                            )}
                          </p>
                        </td>

                        {months.map((m) => {
                          const expected = getEffectiveFeeNominal(
                            waivers,
                            member.id,
                            matrixTab,
                            m,
                            settings
                          );
                          const paid = getMemberPaidAmount(payments, member.id, matrixTab, m);
                          const isPaid = paid >= expected && expected > 0;
                          const isPartial = paid > 0 && paid < expected;
                          const isFree = expected === 0;

                          return (
                            <td key={m} className="px-2 py-2.5 text-center">
                              {member.status === "EXITED" && paid === 0 ? (
                                <span className="text-[10px] text-slate-400">—</span>
                              ) : isFree ? (
                                <span className="inline-block rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                  Rp 0
                                </span>
                              ) : isPaid ? (
                                <span
                                  title={`Terbayar ${formatRupiah(paid)} / ${formatRupiah(expected)}`}
                                  className="inline-block rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800"
                                >
                                  Lunas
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
                                  title={`Belum bayar (${formatRupiah(expected)})`}
                                  className="inline-block rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700"
                                >
                                  Belum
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

                        <td className="px-2.5 py-2.5 text-center">
                          {exitRow ? (
                            <span
                              title={exitRow.notes ?? undefined}
                              className={`inline-block rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                exitRow.status === "PAID" || exitRow.status === "WRITTEN_OFF"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-900 font-mono"
                              }`}
                            >
                              {exitRow.status === "PAID"
                                ? "Lunas"
                                : exitRow.status === "WRITTEN_OFF"
                                  ? "Write-off"
                                  : `Sisa ${formatRupiah(
                                      Math.max(0, exitRow.adjusted_amount - exitRow.paid_amount)
                                    )}`}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">—</span>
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

                <div className="flex items-center justify-between sm:justify-end gap-3">
                  <span
                    className={`font-mono text-sm font-bold ${
                      p.status === "VOIDED" ? "text-slate-400 line-through" : "text-slate-900"
                    }`}
                  >
                    {formatRupiah(p.amount)}
                  </span>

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
