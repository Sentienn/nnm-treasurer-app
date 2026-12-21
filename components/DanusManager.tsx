"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  Banknote,
  CalendarDays,
  CheckCircle2,
  Clock,
  Lock,
  PackageCheck,
  PackageX,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Users,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  cancelDanusPaymentAction,
  cancelDanusSessionAction,
  closeDanusSessionAction,
  createDanusSessionAction,
  emergencyUpdateDanusCutoffAction,
  recordDanusPaymentAction,
  switchDanusPaymentMethodAction,
  updateDanusPickupAction,
} from "@/lib/actions/danus";
import {
  DANUS_DAYS,
  DANUS_DAY_LABELS,
  getDivisionOrderIndex,
  inferDanusDayFromDate,
} from "@/lib/danus-constants";
import { formatRupiah, formatWibDateTime } from "@/lib/format";

const DanusScheduleTab = dynamic(
  () => import("@/components/DanusScheduleTab").then((m) => m.DanusScheduleTab),
  {
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 animate-pulse">
        Memuat pengaturan jadwal, menu &amp; kuota Danus...
      </div>
    ),
  }
);
import type {
  ActionResult,
  CashAccountRow,
  DanusCapitalSource,
  DanusDay,
  DanusDayMenuRow,
  DanusDayQuotaRow,
  DanusParticipantRow,
  DanusPaymentMethod,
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
  quotas: DanusDayQuotaRow[];
  menus: DanusDayMenuRow[];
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

interface DivisionGroupStats {
  divisionName: string;
  participants: DanusParticipantRow[];
  cashCount: number;
  qrisCount: number;
  legacyPaidCount: number;
  unpaidCount: number;
  debtCount: number;
  takenCount: number;
  forfeitedCount: number;
}

function groupParticipantsByDivision(
  participants: DanusParticipantRow[]
): DivisionGroupStats[] {
  const map = new Map<string, DivisionGroupStats>();

  for (const p of participants) {
    const divName = p.member?.division?.name ?? "Lainnya";
    let group = map.get(divName);
    if (!group) {
      group = {
        divisionName: divName,
        participants: [],
        cashCount: 0,
        qrisCount: 0,
        legacyPaidCount: 0,
        unpaidCount: 0,
        debtCount: 0,
        takenCount: 0,
        forfeitedCount: 0,
      };
      map.set(divName, group);
    }
    group.participants.push(p);

    if (p.payment_status === "PAID_ON_TIME" || p.payment_status === "PAID_LATE") {
      if (p.payment_method === "CASH") group.cashCount += 1;
      else if (p.payment_method === "QRIS") group.qrisCount += 1;
      else group.legacyPaidCount += 1;
    } else if (p.payment_status === "DEBT") {
      group.debtCount += 1;
    } else {
      group.unpaidCount += 1;
    }

    if (p.pickup_status === "TAKEN") group.takenCount += 1;
    else if (p.pickup_status === "FORFEITED") group.forfeitedCount += 1;
  }

  return Array.from(map.values()).sort((a, b) => {
    const idxA = getDivisionOrderIndex(a.divisionName);
    const idxB = getDivisionOrderIndex(b.divisionName);
    if (idxA !== idxB) return idxA - idxB;
    return a.divisionName.localeCompare(b.divisionName);
  });
}

function SessionFinanceCards({ session }: { session: DanusSessionRow }) {
  const summary = session.financeSummary;
  const realizedRevenue = summary?.realizedRevenueTotal ?? session.total_gross_revenue;
  const cashAmt = summary?.cashRevenueAmount ?? 0;
  const cashCnt = summary?.cashPackageCount ?? 0;
  const qrisAmt = summary?.qrisRevenueAmount ?? 0;
  const qrisCnt = summary?.qrisPackageCount ?? 0;
  const legacyAmt = summary?.unspecifiedRevenueAmount ?? 0;
  const legacyCnt = summary?.unspecifiedPackageCount ?? 0;
  const netProfit = summary?.netRealizedProfit ?? realizedRevenue - session.capital_amount;

  const debtUnpaidCnt = summary?.debtUnpaidCount ?? 0;
  const debtUnpaidAmt = summary?.debtUnpaidAmount ?? 0;
  const debtPaidCnt = summary?.debtPaidCount ?? 0;
  const lateUnpaidCnt = summary?.lateFineUnpaidCount ?? 0;
  const lateUnpaidAmt = summary?.lateFineUnpaidAmount ?? 0;
  const latePaidCnt = summary?.lateFinePaidCount ?? 0;

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
      {/* 1. Modal Sesi */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
        <p className="text-[11px] font-semibold text-slate-500">1. Modal Sesi</p>
        <p className="font-mono text-base font-bold text-slate-900">
          {formatRupiah(session.capital_amount)}
        </p>
        <p className="text-[11px] text-slate-500 truncate">
          {session.capital_source === "INTI_CASH"
            ? `Kas Inti: ${session.capital_account?.name ?? "-"}`
            : `Talangan: ${session.capital_owner_name ?? "-"}`}
        </p>
        {((session.product_capital_amount ?? 0) > 0 ||
          (session.packaging_capital_amount ?? 0) > 0) && (
          <p className="text-[10px] font-mono text-slate-400">
            Produk {formatRupiah(session.product_capital_amount ?? 0)} + Box{" "}
            {formatRupiah(session.packaging_capital_amount ?? 0)}
          </p>
        )}
      </div>

      {/* 2. Omzet Terkumpul (Realisasi) + Rincian Tunai vs QRIS */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
        <p className="text-[11px] font-semibold text-slate-500">
          2. Omzet Terkumpul (Realisasi)
        </p>
        <p className="font-mono text-base font-bold text-emerald-700">
          {formatRupiah(realizedRevenue)}
        </p>
        <div className="space-y-0.5 text-[11px] font-mono">
          <p className="text-slate-700">
            Tunai: <strong>{formatRupiah(cashAmt)}</strong> ({cashCnt} pkt)
          </p>
          <p className="text-indigo-700">
            QRIS: <strong>{formatRupiah(qrisAmt)}</strong> ({qrisCnt} pkt)
          </p>
          {legacyAmt > 0 && (
            <p className="text-slate-400">
              Lainnya: {formatRupiah(legacyAmt)} ({legacyCnt} pkt)
            </p>
          )}
        </div>
      </div>

      {/* 3. Laba / Rugi Bersih (Realisasi) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
        <p className="text-[11px] font-semibold text-slate-500">
          3. Laba / Rugi Bersih (Realisasi)
        </p>
        <p
          className={`font-mono text-base font-bold ${
            netProfit >= 0 ? "text-indigo-700" : "text-rose-700"
          }`}
        >
          {netProfit >= 0 ? `+${formatRupiah(netProfit)}` : formatRupiah(netProfit)}
        </p>
        <p className="text-[11px] text-slate-500">
          Omzet Realisasi − Modal Sesi
        </p>
        {session.status === "CLOSED" && session.capital_shortfall > 0 && (
          <p className="text-[10px] font-semibold text-rose-600">
            Selisih Modal: {formatRupiah(session.capital_shortfall)}
          </p>
        )}
      </div>

      {/* 4. Info Piutang & Denda Sesi (Terpisah dari Omzet) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
        <p className="text-[11px] font-semibold text-slate-500">
          4. Info Piutang &amp; Denda Sesi
        </p>
        <div className="space-y-0.5 text-[11px]">
          <p className="text-slate-700">
            Piutang belum lunas:{" "}
            <strong className="font-mono text-rose-700">
              {formatRupiah(debtUnpaidAmt)}
            </strong>{" "}
            <span className="text-slate-400">
              ({debtUnpaidCnt} blm / {debtPaidCnt} lunas)
            </span>
          </p>
          <p className="text-slate-700">
            Denda telat:{" "}
            <strong className="font-mono text-amber-700">
              {formatRupiah(lateUnpaidAmt)}
            </strong>{" "}
            <span className="text-slate-400">
              ({lateUnpaidCnt} blm / {latePaidCnt} lunas)
            </span>
          </p>
          <p className="text-[10px] text-slate-400">
            Denda telat dicatat terpisah dari omzet pokok.
          </p>
        </div>
      </div>
    </div>
  );
}

function DivisionSummaryTable({
  groups,
  selectedDivision,
  onSelectDivision,
}: {
  groups: DivisionGroupStats[];
  selectedDivision: string;
  onSelectDivision: (divName: string) => void;
}) {
  return (
    <div className="border-b border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2">
        <span className="text-xs font-bold text-slate-800">
          Tabel Jadwal &amp; Rekap Divisi Hari Ini
        </span>
        {selectedDivision !== "ALL" && (
          <button
            type="button"
            onClick={() => onSelectDivision("ALL")}
            className="text-[11px] font-semibold text-indigo-600 hover:underline"
          >
            Tampilkan Semua Divisi
          </button>
        )}
      </div>
      {/* Mobile Card View (< md) */}
      <div className="block md:hidden divide-y divide-slate-100">
        {groups.map((g) => {
          const unpaidOrDebt = g.unpaidCount + g.debtCount;
          const isSelected = selectedDivision === g.divisionName;
          return (
            <button
              key={g.divisionName}
              type="button"
              onClick={() => onSelectDivision(isSelected ? "ALL" : g.divisionName)}
              className={`w-full p-3.5 text-left transition ${
                isSelected ? "bg-amber-50/80" : "hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-900">{g.divisionName}</span>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    unpaidOrDebt > 0
                      ? "bg-rose-100 text-rose-700"
                      : "bg-emerald-100 text-emerald-700"
                  }`}
                >
                  {unpaidOrDebt > 0 ? `${unpaidOrDebt} belum` : "Lunas"}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2 text-[11px] text-slate-600 font-mono">
                <div>
                  <span className="text-slate-400 block font-sans text-[10px]">Peserta</span>
                  {g.participants.length}
                </div>
                <div>
                  <span className="text-slate-400 block font-sans text-[10px]">Tunai</span>
                  <span className="text-emerald-700 font-semibold">{g.cashCount}</span>
                </div>
                <div>
                  <span className="text-slate-400 block font-sans text-[10px]">QRIS</span>
                  <span className="text-indigo-700 font-semibold">{g.qrisCount}</span>
                </div>
                <div>
                  <span className="text-slate-400 block font-sans text-[10px]">Ambil/Hgs</span>
                  {g.takenCount}/{g.forfeitedCount}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Desktop Table View (>= md) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-100 text-slate-500">
              <th className="px-4 py-2 font-semibold">Divisi</th>
              <th className="px-3 py-2 text-center font-semibold">Peserta</th>
              <th className="px-3 py-2 text-center font-semibold">Tunai</th>
              <th className="px-3 py-2 text-center font-semibold">QRIS</th>
              <th className="px-3 py-2 text-center font-semibold">Belum Bayar / Piutang</th>
              <th className="px-3 py-2 text-center font-semibold">Diambil / Hangus</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {groups.map((g) => {
              const unpaidOrDebt = g.unpaidCount + g.debtCount;
              const isSelected = selectedDivision === g.divisionName;
              return (
                <tr
                  key={g.divisionName}
                  onClick={() =>
                    onSelectDivision(isSelected ? "ALL" : g.divisionName)
                  }
                  className={`cursor-pointer transition ${
                    isSelected ? "bg-amber-50/80" : "hover:bg-slate-50"
                  }`}
                >
                  <td className="px-4 py-2 font-bold text-slate-900">
                    {g.divisionName}
                  </td>
                  <td className="px-3 py-2 text-center font-mono text-slate-700">
                    {g.participants.length}
                  </td>
                  <td className="px-3 py-2 text-center font-mono text-emerald-700 font-semibold">
                    {g.cashCount}
                  </td>
                  <td className="px-3 py-2 text-center font-mono text-indigo-700 font-semibold">
                    {g.qrisCount}
                  </td>
                  <td className="px-3 py-2 text-center font-mono">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        unpaidOrDebt > 0
                          ? "bg-rose-100 text-rose-700"
                          : "bg-emerald-100 text-emerald-700"
                      }`}
                    >
                      {unpaidOrDebt > 0 ? `${unpaidOrDebt} belum` : "Lunas"}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-center font-mono text-slate-600">
                    {g.takenCount} / {g.forfeitedCount}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DanusManager({
  userRole,
  todayWib,
  serverNowIso,
  danusSettings,
  sessions,
  activeMembers,
  divisions,
  intiAccounts,
  danusAccounts,
  quotas,
  menus,
}: DanusManagerProps) {
  const [nowMs, setNowMs] = useState<number>(() => new Date(serverNowIso).getTime());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => window.clearInterval(id);
  }, []);

  const [tab, setTab] = useState<"OPEN" | "CLOSED" | "NEW" | "SCHEDULE">("OPEN");
  const [selectedDanusAccountId, setSelectedDanusAccountId] = useState<string>(
    danusAccounts[0]?.id ?? ""
  );
  const [feedback, setFeedback] = useState<ActionResult | null>(null);
  const [busyParticipantId, setBusyParticipantId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Per-session division filter map
  const [sessionDivFilters, setSessionDivFilters] = useState<Record<string, string>>({});

  const menuMap = useMemo(() => {
    const map = new Map<DanusDay, DanusDayMenuRow>();
    for (const m of menus) {
      map.set(m.day_of_week, m);
    }
    return map;
  }, [menus]);

  function buildSuggestedTitle(day: DanusDay): string {
    const menuRow = menus.find((m) => m.day_of_week === day);
    if (!menuRow?.menu_name) {
      return `Danus ${DANUS_DAY_LABELS[day]}`;
    }
    const suffix = menuRow.notes?.trim() ? ` (${menuRow.notes.trim()})` : "";
    return `Danus ${DANUS_DAY_LABELS[day]} — ${menuRow.menu_name.trim()}${suffix}`.slice(0, 120);
  }

  // New session form states
  const defaultDay = inferDanusDayFromDate(todayWib);
  const [sessionDay, setSessionDay] = useState<DanusDay>(defaultDay);
  const [title, setTitle] = useState<string>(() => buildSuggestedTitle(defaultDay));
  const [sessionDate, setSessionDate] = useState(todayWib);
  const [cutoffTime, setCutoffTime] = useState(danusSettings.danusCutoffTime || "10:00");
  const [unitPrice, setUnitPrice] = useState(String(danusSettings.danusUnitPrice));

  function handleSelectSessionDay(day: DanusDay) {
    setSessionDay(day);
    setTitle(buildSuggestedTitle(day));
    setUnitPrice(String(danusSettings.danusUnitPrice));
  }
  const [lateFineAmount, setLateFineAmount] = useState(String(danusSettings.danusLateFine));
  const [capitalSource, setCapitalSource] = useState<DanusCapitalSource>("INTI_CASH");
  const [capitalAccountId, setCapitalAccountId] = useState(intiAccounts[0]?.id ?? "");
  const [productCapitalAmount, setProductCapitalAmount] = useState("0");
  const [packagingCapitalAmount, setPackagingCapitalAmount] = useState("0");
  const [capitalAmount, setCapitalAmount] = useState("0");
  const [capitalOwnerName, setCapitalOwnerName] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  // Close session modal state
  const [closeTarget, setCloseTarget] = useState<DanusSessionRow | null>(null);
  const [closeState, closeAction, isClosing] = useActionState(closeDanusSessionAction, null);

  // Soft-cancel session modal state (0 transactions)
  const [cancelTarget, setCancelTarget] = useState<DanusSessionRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  // Emergency cutoff correction modal (INTI only)
  const [cutoffTarget, setCutoffTarget] = useState<DanusSessionRow | null>(null);
  const [emergencyCutoffTime, setEmergencyCutoffTime] = useState("10:00");
  const [emergencyCutoffReason, setEmergencyCutoffReason] = useState("");

  const openSessions = useMemo(
    () => sessions.filter((s) => s.status === "OPEN"),
    [sessions]
  );
  const closedSessions = useMemo(
    () => sessions.filter((s) => s.status === "CLOSED" || s.status === "CANCELLED"),
    [sessions]
  );

  // Active members scheduled on selected sessionDay
  const membersForSelectedDay = useMemo(
    () => activeMembers.filter((m) => m.danus_day === sessionDay),
    [activeMembers, sessionDay]
  );

  const dayDivisionBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of membersForSelectedDay) {
      const name = m.division?.name ?? "Lainnya";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(
      (a, b) => getDivisionOrderIndex(a[0]) - getDivisionOrderIndex(b[0])
    );
  }, [membersForSelectedDay]);

  const effectiveDanusAccountId = danusAccounts.some((a) => a.id === selectedDanusAccountId)
    ? selectedDanusAccountId
    : danusAccounts[0]?.id ?? "";

  const prodNum = Math.max(0, Number(productCapitalAmount) || 0);
  const packNum = Math.max(0, Number(packagingCapitalAmount) || 0);
  const hasBreakdown = prodNum > 0 || packNum > 0;
  const computedTotalCapital = hasBreakdown ? prodNum + packNum : Math.max(0, Number(capitalAmount) || 0);

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    if (membersForSelectedDay.length === 0) {
      setFeedback({
        success: false,
        error: `Tidak ada anggota aktif dengan jadwal Danus hari ${DANUS_DAY_LABELS[sessionDay]}.`,
      });
      return;
    }

    setIsCreating(true);
    try {
      const fd = new FormData();
      const suggestedMenu = menuMap.get(sessionDay)?.menu_name;
      const finalTitle =
        title.trim() ||
        `Danus ${DANUS_DAY_LABELS[sessionDay]}${suggestedMenu ? ` — ${suggestedMenu}` : ""}`;

      fd.set("title", finalTitle);
      fd.set("sessionDate", sessionDate);
      fd.set("sessionDay", sessionDay);
      fd.set("cutoffTime", cutoffTime);
      fd.set("unitPrice", unitPrice);
      fd.set("lateFineAmount", lateFineAmount);
      fd.set("capitalSource", capitalSource);
      fd.set("productCapitalAmount", String(prodNum));
      fd.set("packagingCapitalAmount", String(packNum));
      fd.set("capitalAmount", String(computedTotalCapital));
      if (capitalSource === "INTI_CASH") {
        fd.set("capitalAccountId", capitalAccountId);
      } else {
        fd.set("capitalOwnerName", capitalOwnerName);
      }

      const res = await createDanusSessionAction(fd);
      setFeedback(res);
      if (res.success) {
        setTitle("");
        setProductCapitalAmount("0");
        setPackagingCapitalAmount("0");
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

  function handleRecordPayment(participantId: string, method: DanusPaymentMethod) {
    if (!effectiveDanusAccountId) {
      setFeedback({
        success: false,
        error:
          "Belum ada akun DANUS_WALLET aktif. Minta Bendahara Inti membuatnya di menu Akun Kas.",
      });
      return;
    }
    setFeedback(null);
    setBusyParticipantId(participantId);
    startTransition(async () => {
      try {
        const res = await recordDanusPaymentAction(
          participantId,
          effectiveDanusAccountId,
          method
        );
        setFeedback(res);
      } finally {
        setBusyParticipantId(null);
      }
    });
  }

  function handleSwitchPaymentMethod(
    participantId: string,
    nextMethod: DanusPaymentMethod
  ) {
    setFeedback(null);
    setBusyParticipantId(participantId);
    startTransition(async () => {
      try {
        const res = await switchDanusPaymentMethodAction(participantId, nextMethod);
        setFeedback(res);
      } finally {
        setBusyParticipantId(null);
      }
    });
  }

  function handleCancelPayment(participantId: string) {
    setFeedback(null);
    setBusyParticipantId(participantId);
    startTransition(async () => {
      try {
        const res = await cancelDanusPaymentAction(participantId, effectiveDanusAccountId);
        setFeedback(res);
      } finally {
        setBusyParticipantId(null);
      }
    });
  }

  function handleCancelSessionSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!cancelTarget) return;
    startTransition(async () => {
      const res = await cancelDanusSessionAction(cancelTarget.id, cancelReason);
      setFeedback(res);
      if (res.success) {
        setCancelTarget(null);
        setCancelReason("");
      }
    });
  }

  function handleEmergencyCutoffSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!cutoffTarget) return;
    startTransition(async () => {
      const res = await emergencyUpdateDanusCutoffAction(
        cutoffTarget.id,
        emergencyCutoffTime,
        emergencyCutoffReason
      );
      setFeedback(res);
      if (res.success) {
        setCutoffTarget(null);
        setEmergencyCutoffReason("");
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

      {/* Tabs + DANUS_WALLET Selector */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 gap-0.5">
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
          <button
            type="button"
            onClick={() => setTab("SCHEDULE")}
            className={`inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === "SCHEDULE"
                ? "bg-indigo-600 text-white"
                : "text-indigo-700 hover:bg-indigo-50"
            }`}
          >
            <CalendarDays className="h-3.5 w-3.5" />
            Jadwal, Menu &amp; Kuota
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

      {/* TAB: SCHEDULE, MENU & QUOTA */}
      {tab === "SCHEDULE" && (
        <DanusScheduleTab
          userRole={userRole}
          todayWib={todayWib}
          plottingOpen={danusSettings.danusPlottingOpen}
          hasOpenSessions={openSessions.length > 0}
          openSessionsCount={openSessions.length}
          activeMembers={activeMembers}
          divisions={divisions}
          quotas={quotas}
          menus={menus}
          onFeedback={setFeedback}
        />
      )}

      {/* TAB: NEW SESSION */}
      {tab === "NEW" && (
        <form
          onSubmit={handleCreateSession}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Buka Sesi Danus Harian Baru
            </h2>
            <p className="text-xs text-slate-500">
              Sistem otomatis memasukkan <strong>hanya anggota aktif</strong> yang terdaftar pada
              hari Danus terpilih. Jam cutoff terkunci setelah sesi dibuka (kecuali soft-cancel 0
              transaksi atau koreksi darurat INTI ber-audit log).
            </p>
          </div>

          {/* 1. Pilih Hari Sesi (WAJIB) */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800">
              1. Pilih Hari Sesi Danus (Senin–Jumat) *
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {DANUS_DAYS.map((day) => {
                const dayCount = activeMembers.filter((m) => m.danus_day === day).length;
                const dayMenu = menuMap.get(day)?.menu_name;
                const active = sessionDay === day;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => handleSelectSessionDay(day)}
                    className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                      active
                        ? "border-amber-600 bg-amber-50 ring-1 ring-amber-600"
                        : "border-slate-200 bg-white hover:border-amber-300"
                    }`}
                  >
                    <p className="text-xs font-bold text-slate-900">{DANUS_DAY_LABELS[day]}</p>
                    <p className="text-[11px] text-slate-600 truncate mt-0.5">
                      {dayMenu ?? "Menu belum diatur"}
                    </p>
                    <p className="mt-1 font-mono text-[11px] font-semibold text-amber-800">
                      {dayCount} anggota
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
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
                placeholder={`Contoh: Danus ${DANUS_DAY_LABELS[sessionDay]} — ${
                  menuMap.get(sessionDay)?.menu_name ?? "Paket Danus"
                }`}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
              />
              {menuMap.get(sessionDay)?.menu_name && (
                <p className="mt-1 text-[11px] text-amber-800">
                  Menu otomatis dari jadwal {DANUS_DAY_LABELS[sessionDay]}:{" "}
                  <strong>{menuMap.get(sessionDay)?.menu_name}</strong> (harga default{" "}
                  <span className="font-mono">{formatRupiah(danusSettings.danusUnitPrice)}</span>,
                  tetap dapat diedit manual).
                </p>
              )}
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
                Jam Cutoff (WIB, Asia/Jakarta) *
              </label>
              <input
                type="time"
                required
                value={cutoffTime}
                onChange={(e) => setCutoffTime(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Harga Paket / Anggota (Rp) *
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
                Denda Telat Lewat Cutoff (Rp) *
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

          {/* Capital Source & Breakdown */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <p className="text-xs font-bold text-slate-800">Sumber &amp; Rincian Modal Danus</p>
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Modal Produk (opsional, Rp)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={productCapitalAmount}
                  onChange={(e) => setProductCapitalAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Modal Packaging / Box (opsional, Rp)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={packagingCapitalAmount}
                  onChange={(e) => setPackagingCapitalAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Total Modal Sesi (Rp) *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  required
                  readOnly={hasBreakdown}
                  value={hasBreakdown ? String(computedTotalCapital) : capitalAmount}
                  onChange={(e) => setCapitalAmount(e.target.value)}
                  className={`w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 ${
                    hasBreakdown ? "bg-slate-100" : "bg-white"
                  }`}
                />
              </div>
            </div>

            <div>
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

          {/* Preview Peserta Hari Terpilih */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-amber-600" />
                <p className="text-xs font-bold text-slate-900">
                  Pratinjau Peserta Otomatis — Hari {DANUS_DAY_LABELS[sessionDay]} (
                  {membersForSelectedDay.length} anggota aktif)
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500">
                Potensi Omzet:{" "}
                <strong>
                  {formatRupiah(membersForSelectedDay.length * (Number(unitPrice) || 0))}
                </strong>
              </span>
            </div>

            {membersForSelectedDay.length === 0 ? (
              <p className="text-xs text-rose-700">
                Belum ada anggota aktif yang dijadwalkan pada hari {DANUS_DAY_LABELS[sessionDay]}.
                Atur jadwal anggota di tab <strong>Jadwal, Menu &amp; Kuota</strong>.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {dayDivisionBreakdown.map(([divName, count]) => (
                  <span
                    key={divName}
                    className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                  >
                    {divName}: <span className="ml-1 font-mono text-amber-700">{count}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isCreating || membersForSelectedDay.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {isCreating
                ? "Membuka Sesi..."
                : `Buka Sesi ${DANUS_DAY_LABELS[sessionDay]} (${membersForSelectedDay.length} Peserta)`}
            </button>
          </div>
        </form>
      )}

      {/* TAB: OPEN SESSIONS */}
      {tab === "OPEN" && (
        <div className="space-y-5">
          {openSessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Tidak ada sesi Danus berstatus OPEN. Klik <strong>Buka Sesi Baru</strong> untuk
              memulai sesi harian.
            </div>
          ) : (
            openSessions.map((session) => {
              const isPastCutoff = nowMs > new Date(session.cutoff_at).getTime();
              const paidCount = session.participants.filter(
                (p) => p.payment_status === "PAID_ON_TIME" || p.payment_status === "PAID_LATE"
              ).length;
              const divGroups = groupParticipantsByDivision(session.participants);
              const selectedDiv = sessionDivFilters[session.id] ?? "ALL";
              const visibleGroups =
                selectedDiv === "ALL"
                  ? divGroups
                  : divGroups.filter((g) => g.divisionName === selectedDiv);

              return (
                <section
                  key={session.id}
                  className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
                >
                  {/* Session Header */}
                  <div className="border-b border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                            OPEN
                          </span>
                          {session.session_day && (
                            <span className="rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                              {DANUS_DAY_LABELS[session.session_day]}
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              isPastCutoff
                                ? "bg-rose-100 text-rose-800 border-rose-200"
                                : "bg-indigo-100 text-indigo-800 border-indigo-200"
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            Cutoff: {formatWibDateTime(session.cutoff_at)}
                            {isPastCutoff ? " (Lewat — Denda Telat)" : " (Tepat Waktu)"}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900">{session.title}</h3>
                        <p className="text-xs text-slate-600">
                          Sudah Bayar:{" "}
                          <strong className="font-mono">
                            {paidCount} / {session.participants.length}
                          </strong>{" "}
                          · Paket:{" "}
                          <strong className="font-mono">{formatRupiah(session.unit_price)}</strong>{" "}
                          · Denda Telat:{" "}
                          <strong className="font-mono">
                            {formatRupiah(session.late_fine_amount)}
                          </strong>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {userRole === "INTI" && (
                          <button
                            type="button"
                            onClick={() => {
                              const wibTime = new Intl.DateTimeFormat("en-GB", {
                                timeZone: "Asia/Jakarta",
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                              }).format(new Date(session.cutoff_at));
                              setEmergencyCutoffTime(wibTime);
                              setEmergencyCutoffReason("");
                              setCutoffTarget(session);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Koreksi Cutoff (INTI)
                          </button>
                        )}

                        {paidCount === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelReason("");
                              setCancelTarget(session);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Batalkan Sesi (0 Tx)
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setCloseTarget(session)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Tutup Sesi &amp; Rekonsiliasi
                        </button>
                      </div>
                    </div>

                    {/* 4 Metrik Keuangan + Rincian Tunai vs QRIS */}
                    <SessionFinanceCards session={session} />
                  </div>

                  {/* Tabel Jadwal & Rekap Divisi Hari Ini */}
                  <DivisionSummaryTable
                    groups={divGroups}
                    selectedDivision={selectedDiv}
                    onSelectDivision={(divName) =>
                      setSessionDivFilters((prev) => ({ ...prev, [session.id]: divName }))
                    }
                  />

                  {/* Grouped Participant Checklist */}
                  <div className="divide-y divide-slate-200">
                    {visibleGroups.map((group) => (
                      <div key={group.divisionName}>
                        <div className="flex items-center justify-between bg-slate-50 px-4 py-1.5 text-[11px] font-bold text-slate-700">
                          <span>
                            Divisi {group.divisionName} ({group.participants.length} peserta)
                          </span>
                          <span className="font-mono text-slate-500">
                            Tunai {group.cashCount} · QRIS {group.qrisCount} · Belum{" "}
                            {group.unpaidCount}
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {group.participants.map((p) => {
                            const isRowBusy = isPending && busyParticipantId === p.id;
                            const isPaid =
                              p.payment_status === "PAID_ON_TIME" ||
                              p.payment_status === "PAID_LATE";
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
                                      {isPaid
                                        ? `Lunas (${
                                            p.payment_method === "CASH"
                                              ? "Tunai"
                                              : p.payment_method === "QRIS"
                                                ? "QRIS"
                                                : p.payment_status
                                          })`
                                        : p.payment_status === "DEBT"
                                          ? "Piutang"
                                          : "Belum Bayar"}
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
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isRowBusy}
                                        onClick={() => handleRecordPayment(p.id, "CASH")}
                                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50 ${
                                          isPastCutoff
                                            ? "bg-amber-600 hover:bg-amber-700"
                                            : "bg-emerald-700 hover:bg-emerald-800"
                                        }`}
                                      >
                                        <Banknote className="h-3.5 w-3.5" />
                                        Tunai
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isRowBusy}
                                        onClick={() => handleRecordPayment(p.id, "QRIS")}
                                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50 ${
                                          isPastCutoff
                                            ? "bg-amber-700 hover:bg-amber-800"
                                            : "bg-indigo-700 hover:bg-indigo-800"
                                        }`}
                                      >
                                        <QrCode className="h-3.5 w-3.5" />
                                        QRIS
                                      </button>
                                    </div>
                                  ) : isPaid ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <span className="px-1.5 py-1 font-mono text-xs font-bold text-emerald-700">
                                        {formatRupiah(p.amount_paid)}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={isRowBusy}
                                        onClick={() =>
                                          handleSwitchPaymentMethod(
                                            p.id,
                                            p.payment_method === "CASH" ? "QRIS" : "CASH"
                                          )
                                        }
                                        title="Ubah metode bayar Tunai/QRIS"
                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                                      >
                                        <RefreshCw className="h-3 w-3" />
                                        {p.payment_method === "CASH" ? "→ QRIS" : "→ Tunai"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isRowBusy}
                                        onClick={() => handleCancelPayment(p.id)}
                                        title="Batalkan pembayaran selama sesi OPEN"
                                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        Batal
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {/* TAB: CLOSED / CANCELLED SESSIONS */}
      {tab === "CLOSED" && (
        <div className="space-y-4">
          {closedSessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Belum ada sesi Danus yang ditutup.
            </div>
          ) : (
            closedSessions.map((s) => {
              const divGroups = groupParticipantsByDivision(s.participants);
              const selectedDiv = sessionDivFilters[s.id] ?? "ALL";
              return (
                <div
                  key={s.id}
                  className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
                >
                  <div className="p-4 sm:p-5 space-y-4 bg-slate-50/50 border-b border-slate-200">
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              s.status === "CANCELLED"
                                ? "bg-rose-100 text-rose-800"
                                : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {s.status}
                          </span>
                          {s.session_day && (
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                              {DANUS_DAY_LABELS[s.session_day]}
                            </span>
                          )}
                          <h3 className="text-sm font-bold text-slate-900">{s.title}</h3>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Cutoff: {formatWibDateTime(s.cutoff_at)} · Ditutup:{" "}
                          {formatWibDateTime(s.closed_at)} · {s.participants.length} peserta
                        </p>
                      </div>
                    </div>

                    <SessionFinanceCards session={s} />
                  </div>

                  {s.participants.length > 0 && (
                    <DivisionSummaryTable
                      groups={divGroups}
                      selectedDivision={selectedDiv}
                      onSelectDivision={(divName) =>
                        setSessionDivFilters((prev) => ({ ...prev, [s.id]: divName }))
                      }
                    />
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* MODAL: CLOSE SESSION */}
      {closeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Tutup Sesi &amp; Rekonsiliasi Modal
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{closeTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setCloseTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const unpaidCount = closeTarget.participants.filter(
                (p) => p.payment_status === "UNPAID"
              ).length;
              const gross = closeTarget.participants.reduce(
                (sum, p) => sum + p.amount_paid,
                0
              );
              const reimbursed = Math.min(gross, closeTarget.capital_amount);
              const shortfall = Math.max(0, closeTarget.capital_amount - gross);
              const netProfit = Math.max(0, gross - closeTarget.capital_amount);

              return (
                <form
                  action={async (fd) => {
                    await closeAction(fd);
                    setCloseTarget(null);
                  }}
                  className="space-y-4"
                >
                  <input type="hidden" name="sessionId" value={closeTarget.id} />

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Omzet Pokok Sesi (Terkumpul):</span>
                      <strong className="font-mono">{formatRupiah(gross)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Modal Sesi:</span>
                      <strong className="font-mono">
                        {formatRupiah(closeTarget.capital_amount)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Modal Dikembalikan dari Omzet:</span>
                      <strong className="font-mono text-indigo-700">
                        {formatRupiah(reimbursed)}
                      </strong>
                    </div>
                    {shortfall > 0 && (
                      <div className="flex justify-between text-rose-700">
                        <span>Selisih Kurang Modal (Antrean Inti):</span>
                        <strong className="font-mono">{formatRupiah(shortfall)}</strong>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-slate-200 pt-1.5">
                      <span className="text-slate-700 font-semibold">
                        Laba Bersih (Tetap di DANUS_WALLET):
                      </span>
                      <strong className="font-mono text-emerald-700">
                        {formatRupiah(netProfit)}
                      </strong>
                    </div>
                    <p className="text-[11px] text-amber-800 pt-1">
                      <strong>{unpaidCount}</strong> peserta belum bayar akan otomatis menjadi
                      Piutang Danus (<code>DANUS_DEBT</code>)
                      {nowMs > new Date(closeTarget.cutoff_at).getTime()
                        ? " + Denda Telat (lewat cutoff WIB)."
                        : "."}
                    </p>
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
                      className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={isClosing}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      {isClosing ? "Menutup Sesi..." : "Konfirmasi Tutup Sesi"}
                    </button>
                  </div>
                </form>
              );
            })()}
          </div>
        </div>
      )}

      {/* MODAL: SOFT-CANCEL SESSION (0 TRANSACTIONS) */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCancelSessionSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Soft-Cancel Sesi Danus (0 Transaksi)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{cancelTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Sesi akan ditandai <code>CANCELLED</code> tanpa hard delete. Jika modal berasal dari
              Kas Inti, saldo otomatis dikembalikan ke akun asal.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Pembatalan *
              </label>
              <textarea
                required
                minLength={3}
                maxLength={250}
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Contoh: Salah pilih tanggal/jam cutoff sebelum ada pembayaran."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Tutup
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {isPending ? "Membatalkan..." : "Konfirmasi Batalkan Sesi"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: EMERGENCY CUTOFF CORRECTION (INTI ONLY) */}
      {cutoffTarget && userRole === "INTI" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleEmergencyCutoffSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-amber-900">
                  Koreksi Darurat Cutoff Sesi (Khusus INTI)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{cutoffTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setCutoffTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Jam Cutoff Baru (WIB, Asia/Jakarta) *
              </label>
              <input
                type="time"
                required
                value={emergencyCutoffTime}
                onChange={(e) => setEmergencyCutoffTime(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Koreksi Darurat (dicatat ke Audit Log) *
              </label>
              <textarea
                required
                minLength={3}
                maxLength={250}
                rows={3}
                value={emergencyCutoffReason}
                onChange={(e) => setEmergencyCutoffReason(e.target.value)}
                placeholder="Contoh: Supplier terlambat mengantar paket sehingga batas diperpanjang ke 11:00 WIB."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCutoffTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {isPending ? "Menyimpan..." : "Simpan Koreksi Cutoff"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
