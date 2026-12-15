"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Lock,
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
import { DANUS_DAYS, DANUS_DAY_LABELS } from "@/lib/danus-constants";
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

  const quotaMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of quotas) {
      map.set(`${q.division_id}:${q.day_of_week}`, q.quota);
    }
    return map;
  }, [quotas]);

  const assignedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of activeMembers) {
      if (!m.danus_day) continue;
      const key = `${m.division_id}:${m.danus_day}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [activeMembers]);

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

    const quotaRows = divisions.map((div) => {
      const cells: Array<string | number> = [div.name];
      let totalQuota = 0;
      let totalAssigned = 0;
      for (const day of DANUS_DAYS) {
        const q = quotaMap.get(`${div.id}:${day}`) ?? 0;
        const a = assignedMap.get(`${div.id}:${day}`) ?? 0;
        totalQuota += q;
        totalAssigned += a;
        cells.push(`${a}/${q}`);
      }
      cells.push(`${totalAssigned}/${totalQuota}`);
      return cells;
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
        name: "Kuota per Divisi",
        headers: ["Divisi", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Total Terisi/Kuota"],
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

  function handleSaveQuotas(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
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
    if (!hasDownloadedBackup || clearPhrase.trim() !== "CLEAR JADWAL" || hasOpenSessions) {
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
                    defaultValue={existing?.notes ?? ""}
                    placeholder="Keterangan supplier..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] text-slate-700"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </form>

      {/* 3. Pengaturan Kuota per Divisi */}
      <form
        onSubmit={handleSaveQuotas}
        className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
      >
        <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Pengaturan Kuota per Divisi (Senin–Jumat)
            </h3>
            <p className="text-xs text-slate-500">
              Angka kecil di bawah input menampilkan jumlah anggota yang sudah terisi pada hari
              tersebut.
            </p>
          </div>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            Simpan Kuota
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-600">
                <th className="px-4 py-2.5 font-semibold">Divisi</th>
                {DANUS_DAYS.map((day) => (
                  <th key={day} className="px-3 py-2.5 text-center font-semibold">
                    {DANUS_DAY_LABELS[day]}
                  </th>
                ))}
                <th className="px-4 py-2.5 text-center font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {divisions.map((div) => {
                let divQuotaSum = 0;
                let divAssignedSum = 0;
                return (
                  <tr key={div.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 font-bold text-slate-900">{div.name}</td>
                    {DANUS_DAYS.map((day) => {
                      const q = quotaMap.get(`${div.id}:${day}`) ?? 0;
                      const a = assignedMap.get(`${div.id}:${day}`) ?? 0;
                      divQuotaSum += q;
                      divAssignedSum += a;
                      const over = a > q;
                      return (
                        <td key={day} className="px-2 py-2 text-center">
                          <input
                            type="number"
                            name={`quota_${div.id}_${day}`}
                            min={0}
                            max={500}
                            step={1}
                            defaultValue={q}
                            className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs text-slate-900"
                          />
                          <div
                            className={`mt-0.5 font-mono text-[10px] ${
                              over ? "font-bold text-rose-600" : "text-slate-400"
                            }`}
                          >
                            Terisi: {a}
                          </div>
                        </td>
                      );
                    })}
                    <td className="px-4 py-2.5 text-center font-mono font-semibold text-slate-700">
                      {divAssignedSum} / {divQuotaSum}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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
                Tahap 2: Ketik <code className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">CLEAR JADWAL</code> secara persis *
              </label>
              <input
                type="text"
                value={clearPhrase}
                onChange={(e) => setClearPhrase(e.target.value)}
                placeholder="CLEAR JADWAL"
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
                  clearPhrase.trim() !== "CLEAR JADWAL" ||
                  hasOpenSessions
                }
                onClick={handleConfirmClearPlotting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isPending ? "Mereset..." : "Eksekusi Clear Jadwal"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
