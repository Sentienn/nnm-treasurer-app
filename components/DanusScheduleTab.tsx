"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Lock,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Unlock,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  clearDanusPlottingAction,
  saveDanusMenusAction,
  saveDanusQuotasAction,
  toggleDanusPlottingOpenAction,
  updateMemberDanusDayAction,
} from "@/lib/actions/danus";
import {
  DANUS_DAYS,
  DANUS_DAY_LABELS,
  normalizeDanusMenuNote,
} from "@/lib/danus-constants";
import { downloadXlsxFile } from "@/lib/xlsx";
import type {
  ActionResult,
  DanusDay,
  DanusDayMenuRow,
  DanusDayQuotaRow,
  DivisionRow,
  MemberRow,
  UserRole,
} from "@/lib/types";

interface DanusScheduleTabProps {
  userRole: UserRole;
  todayWib: string;
  plottingOpen: boolean;
  hasOpenSessions: boolean;
  openSessionsCount: number;
  activeMembers: MemberRow[];
  divisions: DivisionRow[];
  quotas: DanusDayQuotaRow[];
  dailyQuotas: Record<DanusDay, number>;
  menus: DanusDayMenuRow[];
  onFeedback: (res: ActionResult) => void;
}

export function DanusScheduleTab({
  userRole,
  todayWib,
  plottingOpen,
  hasOpenSessions,
  openSessionsCount,
  activeMembers,
  divisions,
  quotas,
  dailyQuotas,
  menus,
  onFeedback,
}: DanusScheduleTabProps) {
  const [isPending, startTransition] = useTransition();
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Filters for manual member schedule editor
  const [memberSearch, setMemberSearch] = useState("");
  const [memberDivFilter, setMemberDivFilter] = useState("ALL");
  const [memberDayFilter, setMemberDayFilter] = useState<"ALL" | DanusDay | "UNASSIGNED">("ALL");

  // Clear Semester double-protection modal state
  const [showClearModal, setShowClearModal] = useState(false);
  const [hasDownloadedBackup, setHasDownloadedBackup] = useState(false);
  const [clearPhrase, setClearPhrase] = useState("");

  const canManageSchedule = userRole === "INTI" || userRole === "DANUS";

  const menuMap = useMemo(() => {
    const map = new Map<DanusDay, DanusDayMenuRow>();
    for (const m of menus) {
      map.set(m.day_of_week, m);
    }
    return map;
  }, [menus]);

  // Count total active members assigned per day (pure daily quota, across all divisions)
  const dayAssignedMap = useMemo(() => {
    const map = new Map<DanusDay, number>();
    for (const day of DANUS_DAYS) {
      map.set(day, 0);
    }
    for (const m of activeMembers) {
      if (!m.danus_day) continue;
      map.set(m.danus_day, (map.get(m.danus_day) ?? 0) + 1);
    }
    return map;
  }, [activeMembers]);

  // Controlled quota drafts:
  // - Never overwrite a positive DB quota on render.
  // - Only prefill from Qty Produk as default if the saved DB quota is empty/0 AND Qty Produk > 0.
  const buildInitialQuotaDrafts = () => {
    const next = {} as Record<DanusDay, string>;
    for (const day of DANUS_DAYS) {
      const savedQuota = dailyQuotas[day] ?? 0;
      const prodQty = menuMap.get(day)?.product_default_qty ?? 0;
      const assigned = dayAssignedMap.get(day) ?? 0;
      if (savedQuota > 0) {
        next[day] = String(savedQuota);
      } else if (prodQty > 0) {
        next[day] = String(Math.max(prodQty, assigned));
      } else {
        next[day] = String(savedQuota);
      }
    }
    return next;
  };

  const [quotaDrafts, setQuotaDrafts] = useState<Record<DanusDay, string>>(buildInitialQuotaDrafts);

  const dailyQuotasSignature = useMemo(
    () => JSON.stringify(DANUS_DAYS.map((day) => dailyQuotas[day] ?? 0)),
    [dailyQuotas]
  );

  useEffect(() => {
    setQuotaDrafts((prev) => {
      const next = { ...prev };
      for (const day of DANUS_DAYS) {
        const savedQuota = dailyQuotas[day] ?? 0;
        const prodQty = menuMap.get(day)?.product_default_qty ?? 0;
        const assigned = dayAssignedMap.get(day) ?? 0;
        if (savedQuota > 0) {
          next[day] = String(savedQuota);
        } else if (prodQty > 0 && (!prev[day] || Number(prev[day]) === 0)) {
          next[day] = String(Math.max(prodQty, assigned));
        } else {
          next[day] = String(savedQuota);
        }
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dailyQuotasSignature]);

  const hasAnyProductDefaultQty = useMemo(
    () => DANUS_DAYS.some((day) => (menuMap.get(day)?.product_default_qty ?? 0) > 0),
    [menuMap]
  );

  const weeklyQuotaTotal = useMemo(
    () =>
      DANUS_DAYS.reduce((sum, day) => {
        const n = Number(quotaDrafts[day]);
        return sum + (Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0);
      }, 0),
    [quotaDrafts]
  );

  const quotaValidationErrors = useMemo(() => {
    const errors = {} as Partial<Record<DanusDay, string>>;
    for (const day of DANUS_DAYS) {
      const raw = (quotaDrafts[day] ?? "").trim();
      const parsed = Number(raw);
      const assigned = dayAssignedMap.get(day) ?? 0;
      if (raw === "" || !Number.isInteger(parsed) || parsed < 0 || parsed > 5000) {
        errors[day] = "Masukkan bilangan bulat 0–5000.";
      } else if (parsed < assigned) {
        errors[day] = `Minimal ${assigned} (sesuai anggota terdaftar).`;
      }
    }
    return errors;
  }, [quotaDrafts, dayAssignedMap]);

  const hasQuotaValidationError = Object.keys(quotaValidationErrors).length > 0;

  // Keep `quotas` prop referenced for backwards compatibility
  void quotas;

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return activeMembers.filter((m) => {
      if (memberDivFilter !== "ALL" && m.division_id !== memberDivFilter) return false;
      if (memberDayFilter === "UNASSIGNED" && m.danus_day) return false;
      if (
        memberDayFilter !== "ALL" &&
        memberDayFilter !== "UNASSIGNED" &&
        m.danus_day !== memberDayFilter
      ) {
        return false;
      }
      if (q) {
        const matchName = m.full_name.toLowerCase().includes(q);
        const matchNim = m.nim.toLowerCase().includes(q);
        if (!matchName && !matchNim) return false;
      }
      return true;
    });
  }, [activeMembers, memberSearch, memberDivFilter, memberDayFilter]);

  const assignedCountTotal = useMemo(
    () => activeMembers.filter((m) => Boolean(m.danus_day)).length,
    [activeMembers]
  );

  function handleExportXlsx(markBackupDownloaded = false) {
    const sortedMembers = [...activeMembers].sort((a, b) => {
      const divCmp = (a.division?.name ?? "").localeCompare(b.division?.name ?? "");
      if (divCmp !== 0) return divCmp;
      return a.full_name.localeCompare(b.full_name);
    });

    const memberRows = sortedMembers.map((m, idx) => [
      idx + 1,
      m.full_name,
      m.nim,
      m.division?.name ?? "-",
      m.danus_day ? DANUS_DAY_LABELS[m.danus_day] : "Belum Pilih",
    ]);

    const quotaRows = DANUS_DAYS.map((day) => {
      const q = dailyQuotas[day] ?? 0;
      const a = dayAssignedMap.get(day) ?? 0;
      return [DANUS_DAY_LABELS[day], a, q, Math.max(0, q - a)];
    });

    const menuRows = DANUS_DAYS.map((day) => {
      const m = menuMap.get(day);
      const count = activeMembers.filter((mem) => mem.danus_day === day).length;
      return [DANUS_DAY_LABELS[day], m?.menu_name ?? "-", m?.notes ?? "-", count];
    });

    downloadXlsxFile(`jadwal-danus-${todayWib}.xlsx`, [
      {
        name: "Jadwal Anggota",
        headers: ["No", "Nama Anggota", "NIM", "Divisi", "Hari Danus"],
        rows: memberRows,
      },
      {
        name: "Kuota Harian",
        headers: ["Hari", "Terisi", "Kuota Harian", "Sisa Slot"],
        rows: quotaRows,
      },
      {
        name: "Menu Harian",
        headers: ["Hari", "Menu Rencana", "Catatan", "Jumlah Anggota"],
        rows: menuRows,
      },
    ]);

    if (markBackupDownloaded) {
      setHasDownloadedBackup(true);
    }
  }

  function handleCopyPlottingUrl() {
    if (typeof window === "undefined") return;
    const url = `${window.location.origin}/danus/plotting`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    });
  }

  function handleTogglePlotting(nextOpen: boolean) {
    startTransition(async () => {
      const res = await toggleDanusPlottingOpenAction(nextOpen);
      onFeedback(res);
    });
  }

  function handleSaveMenus(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = await saveDanusMenusAction(fd);
      onFeedback(res);
    });
  }

  function handleApplyProductQtyAsDefault() {
    if (!hasAnyProductDefaultQty) {
      onFeedback({
        success: false,
        error:
          'Belum ada "Qty Produk" > 0 pada tab Modal & Menu Harian. Isi Qty Produk terlebih dahulu.',
      });
      return;
    }

    const clampedDays: string[] = [];
    setQuotaDrafts((prev) => {
      const next = { ...prev };
      for (const day of DANUS_DAYS) {
        const prodQty = menuMap.get(day)?.product_default_qty ?? 0;
        const assigned = dayAssignedMap.get(day) ?? 0;
        if (prodQty > 0) {
          if (prodQty < assigned) {
            clampedDays.push(`${DANUS_DAY_LABELS[day]} (min ${assigned})`);
            next[day] = String(assigned);
          } else {
            next[day] = String(prodQty);
          }
        }
      }
      return next;
    });

    const clampNote =
      clampedDays.length > 0
        ? ` Hari ${clampedDays.join(", ")} disesuaikan ke jumlah anggota terdaftar.`
        : "";
    onFeedback({
      success: true,
      message: `Draft kuota harian diisi dari Qty Produk.${clampNote} Anda masih dapat mengedit manual sebelum menekan "Simpan Kuota Harian".`,
    });
  }

  function handleSaveQuotas(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    for (const day of DANUS_DAYS) {
      const err = quotaValidationErrors[day];
      if (err) {
        onFeedback({
          success: false,
          error: `Kuota hari ${DANUS_DAY_LABELS[day]} tidak valid: ${err}`,
        });
        return;
      }
    }
    const fd = new FormData();
    for (const day of DANUS_DAYS) {
      fd.set(`daily_quota_${day}`, (quotaDrafts[day] ?? "0").trim());
    }
    startTransition(async () => {
      const res = await saveDanusQuotasAction(fd);
      onFeedback(res);
    });
  }

  function handleMemberDayChange(memberId: string, nextValue: string) {
    const nextDay = (nextValue === "" ? null : nextValue) as DanusDay | null;
    setBusyMemberId(memberId);
    startTransition(async () => {
      try {
        const res = await updateMemberDanusDayAction(memberId, nextDay);
        onFeedback(res);
      } finally {
        setBusyMemberId(null);
      }
    });
  }

  function handleConfirmClearPlotting() {
    if (!hasDownloadedBackup || clearPhrase.trim() !== "HAPUS" || hasOpenSessions) {
      return;
    }
    startTransition(async () => {
      const res = await clearDanusPlottingAction(clearPhrase.trim());
      onFeedback(res);
      if (res.success) {
        setShowClearModal(false);
        setHasDownloadedBackup(false);
        setClearPhrase("");
      }
    });
  }

  if (!canManageSchedule) return null;

  return (
    <div className="space-y-6">
      {/* 1. Sakelar Plotting Publik + Export + Clear Semester */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Halaman Plotting Publik (/danus/plotting)
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                  plottingOpen
                    ? "border-emerald-200 bg-emerald-100 text-emerald-800"
                    : "border-slate-200 bg-slate-100 text-slate-700"
                }`}
              >
                {plottingOpen ? (
                  <>
                    <Unlock className="h-3 w-3" /> DIBUKA
                  </>
                ) : (
                  <>
                    <Lock className="h-3 w-3" /> DITUTUP / TERKUNCI
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Terjadwal saat ini: <strong>{assignedCountTotal}</strong> /{" "}
              <strong>{activeMembers.length}</strong> anggota aktif. Saat dibuka, anggota dapat
              memilih hari secara mandiri menggunakan verifikasi NIM tanpa login.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleTogglePlotting(!plottingOpen)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white transition disabled:opacity-50 ${
                plottingOpen
                  ? "bg-slate-800 hover:bg-slate-900"
                  : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {plottingOpen ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              {plottingOpen ? "Tutup / Kunci Plotting" : "Buka Plotting Publik"}
            </button>

            <button
              type="button"
              onClick={handleCopyPlottingUrl}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedLink ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedLink ? "Link Disalin" : "Salin Link"}
            </button>

            <Link
              href="/danus/plotting"
              target="_blank"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Buka Halaman
            </Link>

            <button
              type="button"
              onClick={() => handleExportXlsx(false)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              <Download className="h-3.5 w-3.5" />
              Export Jadwal .xlsx
            </button>
          </div>
        </div>
      </div>

      {/* 2. Menu Makanan per Hari (Senin–Jumat) */}
      <form
        onSubmit={handleSaveMenus}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <UtensilsCrossed className="h-4 w-4 text-amber-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Menu Makanan Rencana per Hari (Senin–Jumat)
              </h3>
              <p className="text-xs text-slate-500">
                Ditampilkan pada halaman publik /danus/plotting dan menjadi acuan sesi harian.
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            Simpan Menu
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {DANUS_DAYS.map((day) => {
            const existing = menuMap.get(day);
            return (
              <div
                key={day}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2"
              >
                <p className="text-xs font-bold text-amber-700">{DANUS_DAY_LABELS[day]}</p>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Nama Makanan *
                  </label>
                  <input
                    type="text"
                    name={`menu_name_${day}`}
                    required
                    minLength={2}
                    defaultValue={existing?.menu_name ?? ""}
                    placeholder="Nama menu..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Catatan (opsional)
                  </label>
                  <input
                    type="text"
                    name={`menu_notes_${day}`}
                    defaultValue={normalizeDanusMenuNote(existing?.notes)}
                    placeholder="Opsional"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] text-slate-700"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </form>

      {/* 3. Pengaturan Kuota Total Harian (Senin–Jumat, Murni per Hari) */}
      <form
        onSubmit={handleSaveQuotas}
        className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
      >
        <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Pengaturan Kuota Total per Hari (Senin–Jumat)
            </h3>
            <p className="text-xs text-slate-500">
              Kuota dibatasi <strong>murni per hari</strong> lintas divisi (tanpa pembagian kuota
              per sesi/shift atau per divisi). Total kuota mingguan:{" "}
              <strong className="font-mono text-slate-800">{weeklyQuotaTotal} slot</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isPending || !hasAnyProductDefaultQty}
              onClick={handleApplyProductQtyAsDefault}
              title={
                hasAnyProductDefaultQty
                  ? "Isi draft kuota harian dari Qty Produk (tetap bisa diedit manual)"
                  : "Isi Qty Produk > 0 di tab Modal & Menu Harian terlebih dahulu"
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Pakai Qty Produk sebagai default
            </button>
            <button
              type="submit"
              disabled={isPending || hasQuotaValidationError}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              Simpan Kuota Harian
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          {DANUS_DAYS.map((day) => {
            const draftVal = quotaDrafts[day] ?? "0";
            const parsedDraft = Number(draftVal);
            const q = Number.isFinite(parsedDraft) && parsedDraft >= 0 ? Math.trunc(parsedDraft) : 0;
            const assigned = dayAssignedMap.get(day) ?? 0;
            const prodQty = menuMap.get(day)?.product_default_qty ?? 0;
            const dayError = quotaValidationErrors[day];
            const isFull = q > 0 && assigned >= q;
            return (
              <div
                key={day}
                className={`rounded-xl border p-3.5 space-y-2 ${
                  dayError
                    ? "border-rose-300 bg-rose-50/50"
                    : "border-slate-200 bg-slate-50/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-amber-800">
                    {DANUS_DAY_LABELS[day]}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      isFull
                        ? "bg-rose-100 text-rose-700"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {isFull ? "Penuh" : `Sisa ${Math.max(0, q - assigned)}`}
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Kuota Total Hari
                  </label>
                  <input
                    type="number"
                    name={`daily_quota_${day}`}
                    min={assigned}
                    max={5000}
                    step={1}
                    value={draftVal}
                    onChange={(e) =>
                      setQuotaDrafts((prev) => ({ ...prev, [day]: e.target.value }))
                    }
                    className={`w-full rounded-lg border bg-white px-3 py-1.5 font-mono text-sm font-bold text-slate-900 ${
                      dayError ? "border-rose-400 focus:outline-rose-500" : "border-slate-300"
                    }`}
                  />
                </div>

                {dayError ? (
                  <p className="text-[11px] font-semibold text-rose-700">{dayError}</p>
                ) : (
                  <div className="space-y-0.5">
                    <p className="font-mono text-[11px] text-slate-600">
                      Terisi <strong>{assigned}</strong> / {q} orang
                    </p>
                    {prodQty > 0 && (
                      <p className="font-mono text-[10px] text-amber-800">
                        Qty Produk: {prodQty}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </form>

      {/* 4. Edit Manual Jadwal per Anggota */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Edit Manual Jadwal per Anggota ({filteredMembers.length} tampil)
            </h3>
            <p className="text-xs text-slate-500">
              Perubahan manual langsung tersimpan ke database dan dicatat ke jejak audit.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Cari nama atau NIM..."
                className="w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900"
              />
            </div>

            <select
              value={memberDivFilter}
              onChange={(e) => setMemberDivFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
            >
              <option value="ALL">Semua Divisi</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              value={memberDayFilter}
              onChange={(e) =>
                setMemberDayFilter(e.target.value as "ALL" | DanusDay | "UNASSIGNED")
              }
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
            >
              <option value="ALL">Semua Hari</option>
              {DANUS_DAYS.map((day) => (
                <option key={day} value={day}>
                  {DANUS_DAY_LABELS[day]}
                </option>
              ))}
              <option value="UNASSIGNED">Belum Pilih</option>
            </select>
          </div>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
          {filteredMembers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Tidak ada anggota yang sesuai dengan filter.
            </div>
          ) : (
            filteredMembers.map((m) => {
              const isRowBusy = isPending && busyMemberId === m.id;
              return (
                <div
                  key={m.id}
                  className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50/70"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {m.full_name}
                      </span>
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {m.division?.name ?? "-"}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">{m.nim}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      disabled={isRowBusy}
                      value={m.danus_day ?? ""}
                      onChange={(e) => handleMemberDayChange(m.id, e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 disabled:opacity-50"
                    >
                      <option value="">Belum Pilih</option>
                      {DANUS_DAYS.map((day) => (
                        <option key={day} value={day}>
                          {DANUS_DAY_LABELS[day]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 5. Zona Berbahaya: Clear / Reset Plottingan Semester */}
      <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-rose-900">
                Clear / Reset Plottingan Semester
              </h3>
              <p className="text-xs text-rose-800">
                Mengosongkan jadwal Danus (<code>members.danus_day = NULL</code>) seluruh anggota
                untuk persiapan plotting semester baru. Dilengkapi proteksi ganda &amp; dicatat ke
                audit log.
              </p>
              {hasOpenSessions && (
                <p className="mt-1 text-xs font-bold text-rose-700">
                  Diblokir: Masih ada {openSessionsCount} sesi Danus berstatus OPEN. Tutup atau
                  batalkan sesi aktif terlebih dahulu.
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={hasOpenSessions}
            onClick={() => {
              setHasDownloadedBackup(false);
              setClearPhrase("");
              setShowClearModal(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40 shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Reset Plottingan Semester
          </button>
        </div>
      </div>

      {/* Modal Konfirmasi Ganda: Clear / Reset Plottingan Semester */}
      {showClearModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-700">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-base font-bold">Konfirmasi Ganda: Reset Plottingan</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
              <p>
                Tindakan ini akan mengatur <strong>{assignedCountTotal} anggota aktif</strong>{" "}
                menjadi <strong>Belum Pilih</strong> (<code>danus_day = NULL</code>).
              </p>
              <p>Untuk melanjutkan, selesaikan 2 tahap pengamanan berikut:</p>
            </div>

            {/* Step 1: Mandatory Backup Download */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              <p className="text-xs font-bold text-slate-800">
                Tahap 1: Unduh Backup Jadwal (.xlsx) *
              </p>
              <button
                type="button"
                onClick={() => handleExportXlsx(true)}
                className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  hasDownloadedBackup
                    ? "border border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "bg-indigo-600 text-white hover:bg-indigo-700"
                }`}
              >
                {hasDownloadedBackup ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Backup .xlsx Sudah Diunduh (Klik untuk unduh
                    ulang)
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" /> Unduh Backup Jadwal .xlsx Terlebih Dahulu
                  </>
                )}
              </button>
            </div>

            {/* Step 2: Exact confirmation phrase */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Tahap 2: Ketik kata <code className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">HAPUS</code> secara persis *
              </label>
              <input
                type="text"
                value={clearPhrase}
                onChange={(e) => setClearPhrase(e.target.value)}
                placeholder="HAPUS"
                autoComplete="off"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={
                  isPending ||
                  !hasDownloadedBackup ||
                  clearPhrase.trim() !== "HAPUS" ||
                  hasOpenSessions
                }
                onClick={handleConfirmClearPlotting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isPending ? "Mereset..." : "Eksekusi Clear Plottingan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
