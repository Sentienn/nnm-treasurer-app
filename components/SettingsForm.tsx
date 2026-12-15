"use client";

import { useActionState } from "react";
import { Save, Loader2, CheckCircle2, AlertCircle, Building2 } from "lucide-react";
import { updateSettingsAction } from "@/lib/actions/settings";
import { formatWibDateTime } from "@/lib/format";
import type { AppSettingRow, DivisionRow } from "@/lib/types";

interface FieldMeta {
  key: string;
  label: string;
  helper: string;
  type: "currency" | "time" | "number" | "text";
}

const FIELDS: FieldMeta[] = [
  {
    key: "kas_pleno_nominal",
    label: "Nominal Kas Pleno (per bulan)",
    helper: "Dalam Rupiah bulat tanpa titik/desimal.",
    type: "currency",
  },
  {
    key: "kas_divisi_nominal",
    label: "Nominal Default Kas Divisi (fallback)",
    helper: "Dipakai sebagai fallback jika divisi baru belum memiliki tarif khusus.",
    type: "currency",
  },
  {
    key: "seragam_nominal",
    label: "Nominal Iuran Seragam",
    helper: "Dalam Rupiah bulat tanpa titik/desimal.",
    type: "currency",
  },
  {
    key: "danus_unit_price",
    label: "Harga Paket Danus",
    helper: "Default Rp 60.000 per anggota per sesi.",
    type: "currency",
  },
  {
    key: "danus_late_fine",
    label: "Denda Telat Danus",
    helper: "Default Rp 30.000 saat melewati cutoff WIB.",
    type: "currency",
  },
  {
    key: "danus_cutoff_time",
    label: "Jam Cutoff Danus (WIB)",
    helper: "Format 24 jam HH:MM zona waktu Asia/Jakarta.",
    type: "time",
  },
  {
    key: "period_months",
    label: "Durasi Periode Kepengurusan (Bulan)",
    helper: "Default 7 bulan.",
    type: "number",
  },
  {
    key: "jago_account_info",
    label: "Info Rekening Bank Jago Tujuan Setoran",
    helper: "Ditampilkan ke Bendahara Divisi & Danus untuk setoran Tahap 2.",
    type: "text",
  },
];

export function SettingsForm({
  settings,
  divisions,
}: {
  settings: AppSettingRow[];
  divisions: DivisionRow[];
}) {
  const [state, formAction, isPending] = useActionState(updateSettingsAction, null);
  const settingMap = new Map(settings.map((s) => [s.key, s]));

  return (
    <form action={formAction} className="space-y-6">
      {state?.error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{state.error}</span>
        </div>
      )}

      {state?.success && state.message && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>{state.message}</span>
        </div>
      )}

      {/* Global Parameters */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {FIELDS.map((field) => {
          const current = settingMap.get(field.key);
          const isWide = field.key === "jago_account_info";

          return (
            <div
              key={field.key}
              className={`rounded-xl border border-slate-200 bg-white p-4 ${
                isWide ? "sm:col-span-2" : ""
              }`}
            >
              <label
                htmlFor={field.key}
                className="block text-sm font-semibold text-slate-900"
              >
                {field.label}
              </label>
              <p className="mt-0.5 text-xs text-slate-500">
                {current?.description ?? field.helper}
              </p>

              <div className="mt-2.5 relative">
                {field.type === "currency" && (
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-semibold text-slate-500">
                    Rp
                  </span>
                )}
                <input
                  id={field.key}
                  name={field.key}
                  type={
                    field.type === "time"
                      ? "time"
                      : field.type === "text"
                        ? "text"
                        : "number"
                  }
                  inputMode={
                    field.type === "currency" || field.type === "number"
                      ? "numeric"
                      : undefined
                  }
                  min={field.type === "currency" ? 0 : field.type === "number" ? 1 : undefined}
                  max={field.type === "number" ? 24 : undefined}
                  step={field.type === "currency" || field.type === "number" ? 1 : undefined}
                  required
                  defaultValue={current?.value ?? ""}
                  disabled={isPending}
                  className={`w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100 ${
                    field.type === "currency" ? "pl-10 font-mono" : "pl-3.5"
                  }`}
                />
              </div>

              {current?.updated_at && (
                <p className="mt-2 text-[11px] text-slate-400">
                  Terakhir diperbarui: {formatWibDateTime(current.updated_at)}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Per-Division KAS_DIVISI Tariff Configuration */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
            <Building2 className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Tarif Kas Divisi &amp; Plafon Pagu RAB per Divisi
            </h2>
            <p className="text-xs text-slate-500">
              Tarif <strong>KAS_DIVISI</strong> digunakan di <code>/cash</code> &amp; Exit Settlement;
              <strong> Plafon Pagu RAB</strong> digunakan untuk monitoring 3-warna &amp; batas pengajuan di{" "}
              <code>/expenses</code>.
            </p>
          </div>
        </div>

        {divisions.length === 0 ? (
          <p className="text-xs text-slate-400 italic">
            Belum ada divisi aktif. Tambahkan divisi terlebih dahulu di halaman Master Divisi.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {divisions.map((div) => (
              <div
                key={div.id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
              >
                <p className="text-xs font-bold text-slate-900">Divisi {div.name}</p>

                <div className="space-y-1">
                  <label
                    htmlFor={`div_kas_${div.id}`}
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    Tarif Kas Divisi / bulan
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-semibold text-slate-500">
                      Rp
                    </span>
                    <input
                      id={`div_kas_${div.id}`}
                      name={`div_kas_${div.id}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      required
                      defaultValue={String(div.kas_divisi_nominal ?? 0)}
                      disabled={isPending}
                      className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm font-mono text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`div_rab_${div.id}`}
                    className="block text-[11px] font-medium text-indigo-700"
                  >
                    Plafon Pagu RAB Divisi
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-semibold text-indigo-500">
                      Rp
                    </span>
                    <input
                      id={`div_rab_${div.id}`}
                      name={`div_rab_${div.id}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      required
                      defaultValue={String(div.rab_budget ?? 0)}
                      disabled={isPending}
                      className="w-full rounded-xl border border-indigo-200 bg-white py-2 pl-9 pr-3 text-sm font-mono text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 transition"
        >
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Menyimpan...
            </>
          ) : (
            <>
              <Save className="h-4 w-4" />
              Simpan Pengaturan
            </>
          )}
        </button>
      </div>
    </form>
  );
}
