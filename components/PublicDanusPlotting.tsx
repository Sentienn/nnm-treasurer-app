"use client";

import { useActionState, useMemo, useState } from "react";
import {
  AlertCircle,
  CalendarCheck2,
  CheckCircle2,
  Info,
  Lock,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { publicSelectDanusDayAction } from "@/lib/actions/danus-plotting";
import { DANUS_DAYS, DANUS_DAY_LABELS } from "@/lib/danus-constants";
import type { DanusDay, DanusDayMenuRow, DanusDayQuotaRow } from "@/lib/types";

export interface PublicPlottingDivision {
  id: string;
  name: string;
}

export interface PublicPlottingMember {
  id: string;
  full_name: string;
  division_id: string;
  danus_day: DanusDay | null;
}

interface PublicDanusPlottingProps {
  divisions: PublicPlottingDivision[];
  members: PublicPlottingMember[];
  quotas: DanusDayQuotaRow[];
  menus: DanusDayMenuRow[];
}

export function PublicDanusPlotting({
  divisions,
  members,
  quotas,
  menus,
}: PublicDanusPlottingProps) {
  const [formState, formAction, isPending] = useActionState(publicSelectDanusDayAction, null);

  const [selectedDivisionId, setSelectedDivisionId] = useState<string>(divisions[0]?.id ?? "");
  const [selectedMemberId, setSelectedMemberId] = useState<string>("");
  const [selectedDay, setSelectedDay] = useState<DanusDay | "">("");
  const [nimInput, setNimInput] = useState<string>("");

  const [directoryDivisionId, setDirectoryDivisionId] = useState<string>(
    divisions[0]?.id ?? "ALL"
  );

  const menuMap = useMemo(() => {
    const map = new Map<DanusDay, DanusDayMenuRow>();
    for (const m of menus) {
      map.set(m.day_of_week, m);
    }
    return map;
  }, [menus]);

  // Map quota: `${divisionId}:${day}` -> quota
  const quotaMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of quotas) {
      map.set(`${q.division_id}:${q.day_of_week}`, q.quota);
    }
    return map;
  }, [quotas]);

  // Map assigned count: `${divisionId}:${day}` -> count
  const assignedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of members) {
      if (!m.danus_day) continue;
      const key = `${m.division_id}:${m.danus_day}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [members]);

  // Total remaining slots per day across all divisions
  const dayTotals = useMemo(() => {
    const map = new Map<DanusDay, { quota: number; assigned: number; remaining: number }>();
    for (const day of DANUS_DAYS) {
      let totalQuota = 0;
      let totalAssigned = 0;
      for (const div of divisions) {
        const q = quotaMap.get(`${div.id}:${day}`) ?? 0;
        const a = assignedMap.get(`${div.id}:${day}`) ?? 0;
        totalQuota += q;
        totalAssigned += a;
      }
      map.set(day, {
        quota: totalQuota,
        assigned: totalAssigned,
        remaining: Math.max(0, totalQuota - totalAssigned),
      });
    }
    return map;
  }, [divisions, quotaMap, assignedMap]);

  const divisionMembersForForm = useMemo(
    () => members.filter((m) => m.division_id === selectedDivisionId),
    [members, selectedDivisionId]
  );

  const selectedMember = useMemo(
    () => divisionMembersForForm.find((m) => m.id === selectedMemberId) ?? null,
    [divisionMembersForForm, selectedMemberId]
  );

  const directoryMembers = useMemo(() => {
    if (directoryDivisionId === "ALL") return members;
    return members.filter((m) => m.division_id === directoryDivisionId);
  }, [members, directoryDivisionId]);

  const divisionNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of divisions) {
      map.set(d.id, d.name);
    }
    return map;
  }, [divisions]);

  function getRemainingForDivisionDay(divisionId: string, day: DanusDay): number {
    const q = quotaMap.get(`${divisionId}:${day}`) ?? 0;
    const a = assignedMap.get(`${divisionId}:${day}`) ?? 0;
    return Math.max(0, q - a);
  }

  return (
    <div className="space-y-6">
      {/* Feedback banner */}
      {formState && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-4 text-sm ${
            formState.success
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {formState.success ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-600" />
          )}
          <span>{formState.success ? formState.message : formState.error}</span>
        </div>
      )}

      {/* 1. Menu Rencana & Sisa Slot per Hari */}
      <section className="space-y-3">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <UtensilsCrossed className="h-4 w-4 text-amber-600" />
            <h2 className="text-base font-bold text-slate-900">
              1. Menu Rencana &amp; Sisa Slot per Hari
            </h2>
          </div>
          <p className="inline-flex items-center gap-1 text-xs text-slate-500">
            <Info className="h-3.5 w-3.5 shrink-0" />
            Menu makanan dapat menyesuaikan ketersediaan supplier.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {DANUS_DAYS.map((day) => {
            const menu = menuMap.get(day);
            const stat = dayTotals.get(day) ?? { quota: 0, assigned: 0, remaining: 0 };
            const isFull = stat.remaining <= 0;
            return (
              <div
                key={day}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col justify-between gap-2.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-amber-700">
                      {DANUS_DAY_LABELS[day]}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isFull
                          ? "bg-rose-100 text-rose-700"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {isFull ? "Penuh" : `Sisa ${stat.remaining}`}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-bold text-slate-900">
                    {menu?.menu_name ?? "Belum diatur"}
                  </p>
                  {menu?.notes && (
                    <p className="mt-0.5 text-[11px] text-slate-500 line-clamp-2">
                      {menu.notes}
                    </p>
                  )}
                </div>
                <p className="text-[11px] font-mono text-slate-500">
                  Terisi {stat.assigned} / {stat.quota} slot
                </p>
              </div>
            );
          })}
        </div>

        {/* Matriks Sisa Kuota per Divisi */}
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5">
            <h3 className="text-xs font-bold text-slate-800">
              Matriks Sisa Kuota per Divisi (Sisa / Kuota)
            </h3>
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
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {divisions.map((div) => (
                  <tr key={div.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-bold text-slate-900">{div.name}</td>
                    {DANUS_DAYS.map((day) => {
                      const q = quotaMap.get(`${div.id}:${day}`) ?? 0;
                      const a = assignedMap.get(`${div.id}:${day}`) ?? 0;
                      const rem = Math.max(0, q - a);
                      return (
                        <td key={day} className="px-3 py-2 text-center font-mono">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              rem > 0
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-slate-100 text-slate-400"
                            }`}
                          >
                            {rem} / {q}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 2. Form Pilih Jadwal */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex items-start gap-2.5">
          <CalendarCheck2 className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-bold text-slate-900">2. Form Pilih Jadwal Danus</h2>
            <p className="text-xs text-slate-500">
              Pilih divisi dan nama Anda, masukkan NIM sebagai verifikasi identitas, lalu pilih
              hari yang masih tersedia. Pilihan akan <strong>otomatis terkunci</strong> setelah
              disimpan.
            </p>
          </div>
        </div>

        <form action={formAction} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Divisi *
              </label>
              <select
                value={selectedDivisionId}
                onChange={(e) => {
                  setSelectedDivisionId(e.target.value);
                  setSelectedMemberId("");
                  setSelectedDay("");
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {divisions.map((div) => (
                  <option key={div.id} value={div.id}>
                    {div.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Anggota *
              </label>
              <select
                name="memberId"
                required
                value={selectedMemberId}
                onChange={(e) => {
                  setSelectedMemberId(e.target.value);
                  setSelectedDay("");
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="">-- Pilih Nama Anda --</option>
                {divisionMembersForForm.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name}
                    {m.danus_day ? ` (Terkunci: ${DANUS_DAY_LABELS[m.danus_day]})` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Verifikasi NIM Anda *
              </label>
              <input
                type="text"
                name="nim"
                required
                value={nimInput}
                onChange={(e) => setNimInput(e.target.value)}
                placeholder="Ketik NIM Anda..."
                autoComplete="off"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
              />
            </div>
          </div>

          {selectedMember?.danus_day ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <Lock className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Jadwal atas nama <strong>{selectedMember.full_name}</strong> sudah terkunci pada
                hari <strong>{DANUS_DAY_LABELS[selectedMember.danus_day]}</strong> dan tidak dapat
                diubah dari halaman publik.
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Pilih Hari Danus (Sisa kuota divisi{" "}
                {divisionNameMap.get(selectedDivisionId) ?? "-"}) *
              </label>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                {DANUS_DAYS.map((day) => {
                  const remaining = getRemainingForDivisionDay(selectedDivisionId, day);
                  const disabled = remaining <= 0 || !selectedDivisionId;
                  const checked = selectedDay === day;
                  const menu = menuMap.get(day);
                  return (
                    <label
                      key={day}
                      className={`flex flex-col justify-between rounded-xl border p-3 text-xs transition ${
                        disabled
                          ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-50"
                          : checked
                            ? "cursor-pointer border-amber-600 bg-amber-50 ring-1 ring-amber-600"
                            : "cursor-pointer border-slate-200 bg-white hover:border-amber-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-900">{DANUS_DAY_LABELS[day]}</span>
                        <input
                          type="radio"
                          name="dayOfWeek"
                          value={day}
                          disabled={disabled}
                          checked={checked}
                          onChange={() => setSelectedDay(day)}
                          className="h-3.5 w-3.5 text-amber-600"
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600 truncate">
                        {menu?.menu_name ?? "-"}
                      </p>
                      <p
                        className={`mt-1.5 font-mono text-[11px] font-semibold ${
                          disabled ? "text-rose-600" : "text-emerald-700"
                        }`}
                      >
                        {disabled ? "Slot Penuh" : `Sisa ${remaining} slot`}
                      </p>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between pt-1">
            <p className="text-[11px] text-slate-500">
              * Data disimpan secara atomik dengan penguncian kuota divisi. Pastikan pilihan hari
              sudah sesuai.
            </p>
            <button
              type="submit"
              disabled={
                isPending ||
                !selectedMemberId ||
                !selectedDay ||
                !nimInput.trim() ||
                Boolean(selectedMember?.danus_day)
              }
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <CalendarCheck2 className="h-4 w-4" />
              {isPending ? "Menyimpan..." : "Kunci Pilihan Jadwal"}
            </button>
          </div>
        </form>
      </section>

      {/* 3. Daftar Anggota per Divisi (TANPA NIM) */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50/80 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-600" />
            <h2 className="text-base font-bold text-slate-900">
              3. Daftar Jadwal Anggota per Divisi
            </h2>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setDirectoryDivisionId("ALL")}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                directoryDivisionId === "ALL"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              Semua ({members.length})
            </button>
            {divisions.map((div) => {
              const count = members.filter((m) => m.division_id === div.id).length;
              return (
                <button
                  key={div.id}
                  type="button"
                  onClick={() => setDirectoryDivisionId(div.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    directoryDivisionId === div.id
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {div.name} ({count})
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-600">
                <th className="px-4 py-2.5 font-semibold w-12">No</th>
                <th className="px-4 py-2.5 font-semibold">Nama Anggota</th>
                <th className="px-4 py-2.5 font-semibold">Divisi</th>
                <th className="px-4 py-2.5 font-semibold">Hari Danus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {directoryMembers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                    Tidak ada anggota aktif pada divisi ini.
                  </td>
                </tr>
              ) : (
                directoryMembers.map((m, idx) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-mono text-slate-400">{idx + 1}</td>
                    <td className="px-4 py-2 font-semibold text-slate-900">{m.full_name}</td>
                    <td className="px-4 py-2 text-slate-600">
                      {divisionNameMap.get(m.division_id) ?? "-"}
                    </td>
                    <td className="px-4 py-2">
                      {m.danus_day ? (
                        <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                          {DANUS_DAY_LABELS[m.danus_day]}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
                          Belum Pilih
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
