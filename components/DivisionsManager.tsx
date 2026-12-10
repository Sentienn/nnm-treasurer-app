"use client";

import { useActionState, useState, useTransition } from "react";
import {
  Plus,
  Pencil,
  Power,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import {
  createDivisionAction,
  toggleDivisionStatusAction,
  updateDivisionAction,
} from "@/lib/actions/divisions";
import { formatRupiah } from "@/lib/format";
import type { ActionResult, DivisionRow } from "@/lib/types";

export function DivisionsManager({ divisions }: { divisions: DivisionRow[] }) {
  const [createState, createAction, isCreating] = useActionState(createDivisionAction, null);
  const [editState, editAction, isEditing] = useActionState(updateDivisionAction, null);

  const [editingDivision, setEditingDivision] = useState<DivisionRow | null>(null);
  const [actionFeedback, setActionFeedback] = useState<ActionResult | null>(null);
  const [isToggling, startToggleTransition] = useTransition();

  const handleToggle = (div: DivisionRow) => {
    const nextActive = !div.is_active;
    const confirmed = window.confirm(
      nextActive
        ? `Aktifkan kembali divisi "${div.name}"?`
        : `Nonaktifkan divisi "${div.name}"? Data historis tetap tersimpan.`
    );
    if (!confirmed) return;

    setActionFeedback(null);
    startToggleTransition(async () => {
      const res = await toggleDivisionStatusAction(div.id, nextActive);
      setActionFeedback(res);
    });
  };

  return (
    <div className="space-y-6">
      {/* Add Division Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900 mb-3">Tambah Divisi Baru</h2>

        {createState?.error && (
          <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{createState.error}</span>
          </div>
        )}
        {createState?.success && createState.message && (
          <div className="mb-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>{createState.message}</span>
          </div>
        )}

        <form action={createAction} className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-6">
            <label htmlFor="new-div-name" className="block text-xs font-medium text-slate-600 mb-1">
              Nama Divisi
            </label>
            <input
              id="new-div-name"
              name="name"
              type="text"
              required
              minLength={2}
              maxLength={80}
              placeholder="Contoh: Acara / Humas / Media"
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100"
            />
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="new-div-rab" className="block text-xs font-medium text-slate-600 mb-1">
              Pagu RAB (Rp bulat)
            </label>
            <input
              id="new-div-rab"
              name="rabBudget"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              defaultValue={0}
              required
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100"
            />
          </div>

          <div className="sm:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={isCreating}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 transition"
            >
              {isCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              Tambah
            </button>
          </div>
        </form>
      </section>

      {actionFeedback?.error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{actionFeedback.error}</span>
        </div>
      )}
      {actionFeedback?.success && actionFeedback.message && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>{actionFeedback.message}</span>
        </div>
      )}

      {/* Division List */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            Daftar Divisi ({divisions.length})
          </h2>
        </div>

        {divisions.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500">
            Belum ada divisi terdaftar. Tambahkan divisi pertama di formulir atas.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {divisions.map((div) => (
              <div
                key={div.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-bold text-slate-900">{div.name}</p>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        div.is_active
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {div.is_active ? "Aktif" : "Nonaktif"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Pagu RAB:{" "}
                    <span className="font-mono font-semibold text-slate-800">
                      {formatRupiah(div.rab_budget)}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingDivision(div)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => handleToggle(div)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                      div.is_active
                        ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                    {div.is_active ? "Nonaktifkan" : "Aktifkan"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit Modal */}
      {editingDivision && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 sm:p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Edit Divisi</h3>
              <button
                type="button"
                onClick={() => setEditingDivision(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editState?.error && (
              <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {editState.error}
              </div>
            )}
            {editState?.success && editState.message && (
              <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {editState.message}
              </div>
            )}

            <form
              action={async (fd) => {
                editAction(fd);
              }}
              className="space-y-4"
            >
              <input type="hidden" name="id" value={editingDivision.id} />

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Divisi
                </label>
                <input
                  name="name"
                  type="text"
                  required
                  defaultValue={editingDivision.name}
                  disabled={isEditing}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pagu RAB (Rp bulat)
                </label>
                <input
                  name="rabBudget"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  required
                  defaultValue={editingDivision.rab_budget}
                  disabled={isEditing}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Tidak boleh lebih kecil dari total pengeluaran RAB/Reimburse berstatus PENDING &amp; APPROVED.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Alasan Perubahan (Wajib untuk Audit Log) *
                </label>
                <textarea
                  name="reason"
                  rows={2}
                  required
                  minLength={3}
                  maxLength={250}
                  disabled={isEditing}
                  placeholder="Contoh: Penyesuaian pagu RAB hasil rapat pleno bulan 3"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingDivision(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={isEditing}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {isEditing && <Loader2 className="h-4 w-4 animate-spin" />}
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
