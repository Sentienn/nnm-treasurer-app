"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import {
  Plus,
  CheckCircle2,
  AlertCircle,
  Clock,
  Lock,
  PackageCheck,
  PackageX,
  Wallet,
  X,
  Users,
} from "lucide-react";
import {
  closeDanusSessionAction,
  createDanusSessionAction,
  recordDanusPaymentAction,
  updateDanusPickupAction,
} from "@/lib/actions/danus";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  ActionResult,
  CashAccountRow,
  DanusCapitalSource,
  DanusPickupStatus,
  DanusSessionRow,
  DanusSettingsConfig,
  DivisionRow,
  MemberRow,
  UserRole,
} from "@/lib/types";

interface DanusManagerProps {
  userRole: UserRole;
  todayWib: string;
  serverNowIso: string;
  danusSettings: DanusSettingsConfig;
  sessions: DanusSessionRow[];
  activeMembers: MemberRow[];
  divisions: DivisionRow[];
  intiAccounts: CashAccountRow[];
  danusAccounts: CashAccountRow[];
}

function pickupBadge(status: DanusPickupStatus): string {
  switch (status) {
    case "TAKEN":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "FORFEITED":
      return "bg-rose-100 text-rose-800 border-rose-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

function paymentBadge(status: string): string {
  switch (status) {
    case "PAID_ON_TIME":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "PAID_LATE":
      return "bg-amber-100 text-amber-800 border-amber-200";
    case "DEBT":
      return "bg-rose-100 text-rose-800 border-rose-200";
    default:
      return "bg-slate-100 text-slate-600 border-slate-200";
  }
}

export function DanusManager({
  todayWib,
  serverNowIso,
  danusSettings,
  sessions,
  activeMembers,
  divisions,
  intiAccounts,
  danusAccounts,
}: DanusManagerProps) {
  const [nowMs, setNowMs] = useState<number>(() => new Date(serverNowIso).getTime());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => window.clearInterval(id);
  }, []);
  const [tab, setTab] = useState<"OPEN" | "CLOSED" | "NEW">("OPEN");
  const [selectedDanusAccountId, setSelectedDanusAccountId] = useState<string>(
    danusAccounts[0]?.id ?? ""
  );
  const [feedback, setFeedback] = useState<ActionResult | null>(null);
  const [busyParticipantId, setBusyParticipantId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // New session form states
  const [title, setTitle] = useState("");
  const [sessionDate, setSessionDate] = useState(todayWib);
  const [unitPrice, setUnitPrice] = useState(String(danusSettings.danusUnitPrice));
  const [lateFineAmount, setLateFineAmount] = useState(String(danusSettings.danusLateFine));
  const [capitalSource, setCapitalSource] = useState<DanusCapitalSource>("INTI_CASH");
  const [capitalAccountId, setCapitalAccountId] = useState(intiAccounts[0]?.id ?? "");
  const [capitalAmount, setCapitalAmount] = useState("0");
  const [capitalOwnerName, setCapitalOwnerName] = useState("");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(
    activeMembers.map((m) => m.id)
  );
  const [isCreating, setIsCreating] = useState(false);

  // Close session modal state
  const [closeTarget, setCloseTarget] = useState<DanusSessionRow | null>(null);
  const [closeState, closeAction, isClosing] = useActionState(closeDanusSessionAction, null);

  const openSessions = useMemo(
    () => sessions.filter((s) => s.status === "OPEN"),
    [sessions]
  );
  const closedSessions = useMemo(
    () => sessions.filter((s) => s.status === "CLOSED"),
    [sessions]
  );

  const filteredMembersForNew = useMemo(
    () =>
      activeMembers.filter(
        (m) => divisionFilter === "ALL" || m.division_id === divisionFilter
      ),
    [activeMembers, divisionFilter]
  );

  const effectiveDanusAccountId = danusAccounts.some((a) => a.id === selectedDanusAccountId)
    ? selectedDanusAccountId
    : danusAccounts[0]?.id ?? "";

  function toggleMember(id: string) {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function selectAllFilteredMembers() {
    const filteredIds = filteredMembersForNew.map((m) => m.id);
    const allSelected = filteredIds.every((id) => selectedMemberIds.includes(id));
    if (allSelected) {
      setSelectedMemberIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedMemberIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  }

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    if (selectedMemberIds.length === 0) {
      setFeedback({ success: false, error: "Pilih minimal 1 anggota aktif sebagai peserta." });
      return;
    }

    setIsCreating(true);
    try {
      const fd = new FormData();
      fd.set("title", title);
      fd.set("sessionDate", sessionDate);
      fd.set("unitPrice", unitPrice);
      fd.set("lateFineAmount", lateFineAmount);
      fd.set("capitalSource", capitalSource);
      fd.set("capitalAmount", capitalAmount);
      if (capitalSource === "INTI_CASH") {
        fd.set("capitalAccountId", capitalAccountId);
      } else {
        fd.set("capitalOwnerName", capitalOwnerName);
      }
      for (const id of selectedMemberIds) {
        fd.append("memberIds", id);
      }

      const res = await createDanusSessionAction(fd);
      setFeedback(res);
      if (res.success) {
        setTitle("");
        setCapitalAmount("0");
        setCapitalOwnerName("");
        setTab("OPEN");
      }
    } finally {
      setIsCreating(false);
    }
  }

  function handlePickupChange(participantId: string, nextStatus: DanusPickupStatus) {
    setFeedback(null);
    setBusyParticipantId(participantId);
    startTransition(async () => {
      try {
        const res = await updateDanusPickupAction(participantId, nextStatus);
        setFeedback(res);
      } finally {
        setBusyParticipantId(null);
      }
    });
  }

  function handleRecordPayment(participantId: string) {
    if (!effectiveDanusAccountId) {
      setFeedback({
        success: false,
        error: "Belum ada akun DANUS_WALLET aktif. Minta Bendahara Inti membuatnya di menu Akun Kas.",
      });
      return;
    }
    setFeedback(null);
    setBusyParticipantId(participantId);
    startTransition(async () => {
      try {
        const res = await recordDanusPaymentAction(participantId, effectiveDanusAccountId);
        setFeedback(res);
      } finally {
        setBusyParticipantId(null);
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {[feedback, closeState].map((st, idx) =>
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

      {/* DANUS_WALLET Selector + Tabs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setTab("OPEN")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === "OPEN" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Sesi Aktif ({openSessions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("CLOSED")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === "CLOSED" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Riwayat Tutup ({closedSessions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("NEW")}
            className={`inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === "NEW"
                ? "bg-amber-600 text-white"
                : "text-amber-700 hover:bg-amber-50"
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            Buka Sesi Baru
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5">
          <Wallet className="h-4 w-4 text-amber-600 shrink-0" />
          <select
            value={effectiveDanusAccountId}
            onChange={(e) => setSelectedDanusAccountId(e.target.value)}
            aria-label="Akun DANUS_WALLET aktif"
            className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none"
          >
            {danusAccounts.length === 0 && (
              <option value="">Belum ada akun DANUS_WALLET</option>
            )}
            {danusAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({formatRupiah(a.current_balance)})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* TAB: NEW SESSION */}
      {tab === "NEW" && (
        <form
          onSubmit={handleCreateSession}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900">Buka Sesi Danus Baru</h2>
            <p className="text-xs text-slate-500">
              Cutoff pembayaran dihitung otomatis pada pukul{" "}
              <strong>{danusSettings.danusCutoffTime} WIB</strong> di tanggal sesi.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Judul Sesi Danus *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Danus Risol Mayo Minggu 3"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tanggal Sesi (WIB) *
              </label>
              <input
                type="date"
                required
                value={sessionDate}
                onChange={(e) => setSessionDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Harga Paket / Anggota (Rp bulat) *
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Denda Telat Lewat Cutoff (Rp bulat) *
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                required
                value={lateFineAmount}
                onChange={(e) => setLateFineAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900"
              />
            </div>
          </div>

          {/* Capital Source */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <p className="text-xs font-bold text-slate-800">Sumber Modal Danus</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label
                className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer ${
                  capitalSource === "INTI_CASH"
                    ? "border-slate-900 bg-white"
                    : "border-slate-200 bg-white/60"
                }`}
              >
                <input
                  type="radio"
                  name="capitalSource"
                  checked={capitalSource === "INTI_CASH"}
                  onChange={() => setCapitalSource("INTI_CASH")}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <p className="font-bold text-slate-900">Kas Inti (INTI_CASH)</p>
                  <p className="text-slate-500">
                    Langsung memotong saldo akun INTI_WALLET secara atomik saat sesi dibuka.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer ${
                  capitalSource === "PERSONAL_ADVANCE"
                    ? "border-slate-900 bg-white"
                    : "border-slate-200 bg-white/60"
                }`}
              >
                <input
                  type="radio"
                  name="capitalSource"
                  checked={capitalSource === "PERSONAL_ADVANCE"}
                  onChange={() => setCapitalSource("PERSONAL_ADVANCE")}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <p className="font-bold text-slate-900">Talangan Pribadi (PERSONAL_ADVANCE)</p>
                  <p className="text-slate-500">
                    Tidak memotong kas awal; reimburse dipotong dari Omzet Pokok saat tutup sesi.
                  </p>
                </div>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nominal Modal (Rp bulat) *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  required
                  value={capitalAmount}
                  onChange={(e) => setCapitalAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900"
                />
              </div>

              {capitalSource === "INTI_CASH" ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Akun Modal (INTI_WALLET) *
                  </label>
                  <select
                    value={capitalAccountId}
                    onChange={(e) => setCapitalAccountId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {intiAccounts.length === 0 && (
                      <option value="">Belum ada akun INTI_WALLET aktif</option>
                    )}
                    {intiAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} (Saldo: {formatRupiah(a.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Pemilik Modal Talangan *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={capitalOwnerName}
                    onChange={(e) => setCapitalOwnerName(e.target.value)}
                    placeholder="Contoh: Budi Santoso (Koord. Danus)"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Member Selection */}
          <div className="space-y-2.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-slate-500" />
                <p className="text-xs font-bold text-slate-800">
                  Peserta Anggota Aktif ({selectedMemberIds.length} terpilih)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={divisionFilter}
                  onChange={(e) => setDivisionFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700"
                >
                  <option value="ALL">Semua Divisi</option>
                  {divisions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={selectAllFilteredMembers}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                >
                  Toggle Semua Tampil
                </button>
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
              {filteredMembersForNew.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Tidak ada anggota aktif pada filter divisi ini.
                </div>
              ) : (
                filteredMembersForNew.map((m) => {
                  const checked = selectedMemberIds.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2 text-xs cursor-pointer ${
                        checked ? "bg-amber-50/50" : "bg-white hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMember(m.id)}
                          className="h-4 w-4 rounded border-slate-300 text-amber-600"
                        />
                        <span className="font-semibold text-slate-900 truncate">{m.full_name}</span>
                        <span className="font-mono text-[11px] text-slate-400">{m.nim}</span>
                      </div>
                      <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                        {m.division?.name ?? "-"}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isCreating || selectedMemberIds.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {isCreating ? "Membuka Sesi..." : "Buka Sesi Danus"}
            </button>
          </div>
        </form>
      )}

      {/* TAB: OPEN SESSIONS */}
      {tab === "OPEN" && (
        <div className="space-y-5">
          {openSessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Tidak ada sesi Danus berstatus OPEN. Klik <strong>Buka Sesi Baru</strong> untuk memulai.
            </div>
          ) : (
            openSessions.map((session) => {
              const isPastCutoff = nowMs > new Date(session.cutoff_at).getTime();
              const paidRevenue = session.participants.reduce(
                (sum, p) => sum + p.amount_paid,
                0
              );
              const paidCount = session.participants.filter(
                (p) => p.payment_status === "PAID_ON_TIME" || p.payment_status === "PAID_LATE"
              ).length;

              return (
                <section
                  key={session.id}
                  className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
                >
                  {/* Session Header */}
                  <div className="border-b border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                            OPEN
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              isPastCutoff
                                ? "bg-rose-100 text-rose-800 border-rose-200"
                                : "bg-indigo-100 text-indigo-800 border-indigo-200"
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            Cutoff: {formatWibDateTime(session.cutoff_at)}
                            {isPastCutoff ? " (Lewat — Kena Denda Telat)" : " (Tepat Waktu)"}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900">{session.title}</h3>
                        <p className="text-xs text-slate-600">
                          Paket:{" "}
                          <strong className="font-mono">{formatRupiah(session.unit_price)}</strong> ·
                          Denda Telat:{" "}
                          <strong className="font-mono">
                            {formatRupiah(session.late_fine_amount)}
                          </strong>{" "}
                          · Modal:{" "}
                          <strong className="font-mono">
                            {formatRupiah(session.capital_amount)}
                          </strong>{" "}
                          (
                          {session.capital_source === "INTI_CASH"
                            ? `Kas Inti: ${session.capital_account?.name ?? "-"}`
                            : `Talangan: ${session.capital_owner_name ?? "-"}`}
                          )
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setCloseTarget(session)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 shrink-0"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        Tutup Sesi &amp; Rekonsiliasi Modal
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                        <p className="text-[11px] text-slate-500">Sudah Bayar</p>
                        <p className="font-mono text-sm font-bold text-slate-900">
                          {paidCount} / {session.participants.length}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                        <p className="text-[11px] text-slate-500">Omzet Terkumpul</p>
                        <p className="font-mono text-sm font-bold text-emerald-700">
                          {formatRupiah(paidRevenue)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                        <p className="text-[11px] text-slate-500">Estimasi Sisa/Profit</p>
                        <p
                          className={`font-mono text-sm font-bold ${
                            paidRevenue >= session.capital_amount
                              ? "text-indigo-700"
                              : "text-rose-700"
                          }`}
                        >
                          {formatRupiah(paidRevenue - session.capital_amount)}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Participant Checklist */}
                  <div className="divide-y divide-slate-100">
                    {session.participants.map((p) => {
                      const isRowBusy = isPending && busyParticipantId === p.id;
                      return (
                        <div
                          key={p.id}
                          className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {p.member?.full_name ?? "Anggota"}
                              </p>
                              <span className="text-[11px] text-slate-400 font-mono">
                                {p.member?.division?.name ?? "-"}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${pickupBadge(
                                  p.pickup_status
                                )}`}
                              >
                                Ambil: {p.pickup_status}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${paymentBadge(
                                  p.payment_status
                                )}`}
                              >
                                Bayar: {p.payment_status}
                              </span>
                              {p.fine_generated && (
                                <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                                  Denda Telat Terbuat
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isRowBusy || p.pickup_status === "TAKEN"}
                              onClick={() => handlePickupChange(p.id, "TAKEN")}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
                            >
                              <PackageCheck className="h-3.5 w-3.5" />
                              Diambil
                            </button>
                            <button
                              type="button"
                              disabled={isRowBusy || p.pickup_status === "FORFEITED"}
                              onClick={() => handlePickupChange(p.id, "FORFEITED")}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-40"
                            >
                              <PackageX className="h-3.5 w-3.5" />
                              Hangus
                            </button>

                            {p.payment_status === "UNPAID" ? (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => handleRecordPayment(p.id)}
                                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50 ${
                                  isPastCutoff
                                    ? "bg-amber-600 hover:bg-amber-700"
                                    : "bg-slate-900 hover:bg-slate-800"
                                }`}
                              >
                                {isRowBusy
                                  ? "Memproses..."
                                  : isPastCutoff
                                    ? `Bayar Telat (${formatRupiah(session.unit_price)})`
                                    : `Catat Lunas (${formatRupiah(session.unit_price)})`}
                              </button>
                            ) : (
                              <span className="px-2 py-1 font-mono text-xs font-bold text-emerald-700">
                                {formatRupiah(p.amount_paid)}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {/* TAB: CLOSED SESSIONS */}
      {tab === "CLOSED" && (
        <div className="space-y-4">
          {closedSessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Belum ada sesi Danus yang ditutup.
            </div>
          ) : (
            closedSessions.map((s) => {
              const netProfit = Math.max(0, s.total_gross_revenue - s.capital_amount);
              const debtCount = s.participants.filter((p) => p.payment_status === "DEBT").length;
              return (
                <div
                  key={s.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-3"
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                          CLOSED
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">{s.title}</h3>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Ditutup: {formatWibDateTime(s.closed_at)} · {s.participants.length} peserta ·{" "}
                        {debtCount} piutang
                      </p>
                    </div>
                    <span className="text-xs text-slate-600">
                      Modal:{" "}
                      <strong>
                        {s.capital_source === "INTI_CASH"
                          ? `Kas Inti (${s.capital_account?.name ?? "-"})`
                          : `Talangan (${s.capital_owner_name ?? "-"})`}
                      </strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                    <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200/70">
                      <p className="text-slate-500">Omzet Kotor</p>
                      <p className="font-mono font-bold text-slate-900">
                        {formatRupiah(s.total_gross_revenue)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200/70">
                      <p className="text-slate-500">Modal Kembali</p>
                      <p className="font-mono font-bold text-emerald-700">
                        {formatRupiah(s.capital_reimbursed)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200/70">
                      <p className="text-slate-500">Selisih Kurang</p>
                      <p
                        className={`font-mono font-bold ${
                          s.capital_shortfall > 0 ? "text-rose-700" : "text-slate-600"
                        }`}
                      >
                        {formatRupiah(s.capital_shortfall)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-200/70">
                      <p className="text-slate-500">Profit Bersih</p>
                      <p className="font-mono font-bold text-indigo-700">
                        {formatRupiah(netProfit)}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Modal: Close Session & Capital Reconciliation */}
      {closeTarget && (() => {
        const grossRev = closeTarget.participants.reduce((sum, p) => sum + p.amount_paid, 0);
        const unpaidCount = closeTarget.participants.filter(
          (p) => p.payment_status === "UNPAID"
        ).length;
        const reimbursed = Math.min(grossRev, closeTarget.capital_amount);
        const shortfall = Math.max(closeTarget.capital_amount - grossRev, 0);
        const netProfit = Math.max(grossRev - closeTarget.capital_amount, 0);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <form
              action={async (fd) => {
                await closeAction(fd);
                setCloseTarget(null);
              }}
              className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  Tutup Sesi &amp; Rekonsiliasi Modal
                </h3>
                <button
                  type="button"
                  onClick={() => setCloseTarget(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <input type="hidden" name="sessionId" value={closeTarget.id} />

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
                <p className="font-bold text-slate-900">{closeTarget.title}</p>
                <div className="flex justify-between">
                  <span className="text-slate-600">Modal Awal:</span>
                  <span className="font-mono font-semibold">
                    {formatRupiah(closeTarget.capital_amount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Omzet Kotor Terkumpul:</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    {formatRupiah(grossRev)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Pengembalian Modal (dari Omzet):</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatRupiah(reimbursed)}
                  </span>
                </div>
                {shortfall > 0 && (
                  <div className="flex justify-between text-rose-700 font-semibold">
                    <span>Selisih Kurang (DANUS_CAPITAL_SHORTFALL):</span>
                    <span className="font-mono">{formatRupiah(shortfall)}</span>
                  </div>
                )}
                {netProfit > 0 && (
                  <div className="flex justify-between text-indigo-700 font-semibold">
                    <span>Profit Bersih Tertinggal di DANUS_WALLET:</span>
                    <span className="font-mono">{formatRupiah(netProfit)}</span>
                  </div>
                )}
                {unpaidCount > 0 && (
                  <p className="pt-1 text-amber-800 font-medium">
                    Perhatian: {unpaidCount} peserta UNPAID akan otomatis diubah menjadi piutang
                    DANUS_DEBT ({formatRupiah(closeTarget.unit_price)}).
                  </p>
                )}
              </div>

              {reimbursed > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Akun DANUS_WALLET Sumber Pengembalian Modal *
                  </label>
                  <select
                    name="danusAccountId"
                    required
                    defaultValue={effectiveDanusAccountId}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {danusAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} (Saldo: {formatRupiah(a.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCloseTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isClosing}
                  className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {isClosing ? "Menutup..." : "Konfirmasi Tutup Sesi"}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
