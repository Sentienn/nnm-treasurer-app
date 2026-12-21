"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Calculator, Save, UtensilsCrossed } from "lucide-react";
import { saveDanusMenusAction } from "@/lib/actions/danus";
import {
  DANUS_DAYS,
  DANUS_DAY_LABELS,
  normalizeDanusMenuNote,
} from "@/lib/danus-constants";
import { formatRupiah } from "@/lib/format";
import type { ActionResult, DanusDay, DanusDayMenuRow } from "@/lib/types";

interface DayModalDraft {
  menuName: string;
  notes: string;
  productQty: string;
  productUnitCost: string;
  packagingName: string;
  packagingQty: string;
  packagingUnitCost: string;
}

interface DanusModalMenuTabProps {
  menus: DanusDayMenuRow[];
  onFeedback: (res: ActionResult) => void;
}

function toInt(val: string): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

function buildDraftsFromMenus(menus: DanusDayMenuRow[]): Record<DanusDay, DayModalDraft> {
  const map = new Map(menus.map((m) => [m.day_of_week, m]));
  const result = {} as Record<DanusDay, DayModalDraft>;
  for (const day of DANUS_DAYS) {
    const existing = map.get(day);
    result[day] = {
      menuName: existing?.menu_name ?? "",
      notes: normalizeDanusMenuNote(existing?.notes),
      productQty: String(existing?.product_default_qty ?? 0),
      productUnitCost: String(existing?.product_unit_cost ?? 0),
      packagingName: (existing?.packaging_name ?? "").trim() || "Box",
      packagingQty: String(existing?.packaging_default_qty ?? 0),
      packagingUnitCost: String(existing?.packaging_unit_cost ?? 0),
    };
  }
  return result;
}

export function DanusModalMenuTab({ menus, onFeedback }: DanusModalMenuTabProps) {
  const [isPending, startTransition] = useTransition();

  const [drafts, setDrafts] = useState<Record<DanusDay, DayModalDraft>>(() =>
    buildDraftsFromMenus(menus)
  );

  const menusSignature = useMemo(
    () =>
      JSON.stringify(
        DANUS_DAYS.map((day) => {
          const m = menus.find((item) => item.day_of_week === day);
          return m
            ? [
                m.menu_name,
                normalizeDanusMenuNote(m.notes),
                m.product_default_qty,
                m.product_unit_cost,
                m.packaging_name,
                m.packaging_default_qty,
                m.packaging_unit_cost,
              ]
            : null;
        })
      ),
    [menus]
  );

  useEffect(() => {
    setDrafts(buildDraftsFromMenus(menus));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menusSignature]);

  const daySubtotals = useMemo(() => {
    const result = {} as Record<DanusDay, { prod: number; pack: number; total: number }>;
    for (const day of DANUS_DAYS) {
      const d = drafts[day];
      const prod = toInt(d.productQty) * toInt(d.productUnitCost);
      const pack = toInt(d.packagingQty) * toInt(d.packagingUnitCost);
      result[day] = { prod, pack, total: prod + pack };
    }
    return result;
  }, [drafts]);

  const weeklyModalTotal = useMemo(
    () => DANUS_DAYS.reduce((sum, day) => sum + daySubtotals[day].total, 0),
    [daySubtotals]
  );

  function updateField(day: DanusDay, field: keyof DayModalDraft, value: string) {
    setDrafts((prev) => ({
      ...prev,
      [day]: { ...prev[day], [field]: value },
    }));
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData();
    for (const day of DANUS_DAYS) {
      const d = drafts[day];
      fd.set(`menu_name_${day}`, d.menuName);
      fd.set(`menu_notes_${day}`, d.notes);
      fd.set(`product_qty_${day}`, String(toInt(d.productQty)));
      fd.set(`product_cost_${day}`, String(toInt(d.productUnitCost)));
      fd.set(`packaging_name_${day}`, d.packagingName.trim() || "Box");
      fd.set(`packaging_qty_${day}`, String(toInt(d.packagingQty)));
      fd.set(`packaging_cost_${day}`, String(toInt(d.packagingUnitCost)));
    }

    startTransition(async () => {
      const res = await saveDanusMenusAction(fd);
      onFeedback(res);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Header & Weekly Modal Summary */}
      <div className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <UtensilsCrossed className="h-4 w-4 text-amber-600" />
            <h2 className="text-base font-bold text-slate-900">
              Master Modal &amp; Menu Harian (Senin–Jumat)
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            Atur item makanan/produk dan packaging (Box) per hari. Saat membuka sesi baru, rincian
            ini otomatis disalin sebagai <strong>snapshot</strong> ke sesi tersebut sehingga
            perubahan master di masa depan tidak merusak laporan profit sesi lama.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-right">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 flex items-center justify-end gap-1">
              <Calculator className="h-3 w-3" />
              Total Modal Mingguan
            </p>
            <p className="font-mono text-lg font-bold text-slate-900">
              {formatRupiah(weeklyModalTotal)}
            </p>
          </div>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            {isPending ? "Menyimpan..." : "Simpan Master"}
          </button>
        </div>
      </div>

      {/* Per-Day Modal & Menu Cards */}
      <div className="space-y-3">
        {DANUS_DAYS.map((day) => {
          const d = drafts[day];
          const sub = daySubtotals[day];
          return (
            <div
              key={day}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
                    {DANUS_DAY_LABELS[day]}
                  </span>
                  <span className="text-xs text-slate-500">
                    Produk {formatRupiah(sub.prod)} + Packaging {formatRupiah(sub.pack)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[11px] text-slate-500 mr-1.5">Subtotal Hari:</span>
                  <span className="font-mono text-sm font-bold text-slate-900">
                    {formatRupiah(sub.total)}
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                {/* Baris 1: Item Makanan / Produk */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Nama Makanan / Produk *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={d.menuName}
                      onChange={(e) => updateField(day, "menuName", e.target.value)}
                      placeholder="Contoh: Risoles Mayo"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Qty Produk
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={d.productQty}
                      onChange={(e) => updateField(day, "productQty", e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Harga Satuan Produk (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={d.productUnitCost}
                      onChange={(e) => updateField(day, "productUnitCost", e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>

                {/* Baris 2: Item Packaging & Catatan */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Item Packaging
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={d.packagingName}
                      onChange={(e) => updateField(day, "packagingName", e.target.value)}
                      placeholder="Box"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Qty Packaging
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={d.packagingQty}
                      onChange={(e) => updateField(day, "packagingQty", e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Harga Satuan Packaging (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={d.packagingUnitCost}
                      onChange={(e) => updateField(day, "packagingUnitCost", e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Catatan
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={d.notes}
                      onChange={(e) => updateField(day, "notes", e.target.value)}
                      placeholder="Opsional"
                      className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs text-slate-900"
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-5 py-3.5">
        <p className="text-xs text-slate-600">
          Total Modal Mingguan (Senin–Jumat):{" "}
          <strong className="font-mono text-sm text-slate-900">
            {formatRupiah(weeklyModalTotal)}
          </strong>
        </p>
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          <Save className="h-4 w-4" />
          {isPending ? "Menyimpan..." : "Simpan Master Modal & Menu"}
        </button>
      </div>
    </form>
  );
}
