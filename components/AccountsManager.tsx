"use client";

import { useActionState, useState, useTransition } from "react";
import {
  Plus,
  Coins,
  Power,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
  Lock,
} from "lucide-react";
import {
  createCashAccountAction,
  deactivateCashAccountAction,
  recordOpeningBalanceAction,
} from "@/lib/actions/accounts";
import { formatRupiah } from "@/lib/format";
import type { ActionResult, CashAccountRow, DivisionRow, WalletGroup } from "@/lib/types";

const WALLET_GROUPS: { group: WalletGroup; label: string; badgeClass: string }[] = [
  {
    group: "INTI_WALLET",
    label: "INTI_WALLET (Kas Inti)",
    badgeClass: "bg-indigo-100 text-indigo-800",
  },
  {
    group: "DIVISI_WALLET",
    label: "DIVISI_WALLET (Kas Divisi)",
    badgeClass: "bg-emerald-100 text-emerald-800",
  },
  {
    group: "DANUS_WALLET",
    label: "DANUS_WALLET (Kas Danus)",
    badgeClass: "bg-amber-100 text-amber-800",
  },
];

export function AccountsManager({
  accounts,
  activeDivisions,
}: {
  accounts: CashAccountRow[];
  activeDivisions: DivisionRow[];
}) {
  const [createState, createAction, isCreating] = useActionState(createCashAccountAction, null);
  const [openingState, openingAction, isRecordingOpening] = useActionState(
    recordOpeningBalanceAction,
    null
  );

  const [selectedWalletGroup, setSelectedWalletGroup] = useState<WalletGroup>("INTI_WALLET");
  const [openingAccount, setOpeningAccount] = useState<CashAccountRow | null>(null);
  const [actionFeedback, setActionFeedback] = useState<ActionResult | null>(null);
  const [isDeactivating, startDeactivateTransition] = useTransition();

  const handleDeactivate = (acc: CashAccountRow) => {
    if (acc.current_balance !== 0) {
      setActionFeedback({
        success: false,
        error: `Akun "${acc.name}" masih bersaldo ${formatRupiah(
          acc.current_balance
        )}. Saldo akun harus Rp 0 (dipindah buku terlebih dahulu) sebelum dinonaktifkan.`,
      });
      return;
    }

    const confirmed = window.confirm(
      `Nonaktifkan akun kas "${acc.name}"? Akun yang dinonaktifkan tidak bisa menerima transaksi baru.`
    );
    if (!confirmed) return;

    setActionFeedback(null);
    startDeactivateTransition(async () => {
      const res = await deactivateCashAccountAction(acc.id);
      setActionFeedback(res);
    });
  };

  return (
    <div className="space-y-6">
      {/* Create Account Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900 mb-3">Tambah Akun Kas Baru</h2>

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

        <form action={createAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <label htmlFor="acc-name" className="block text-xs font-medium text-slate-600 mb-1">
              Nama Akun Kas
            </label>
            <input
              id="acc-name"
              name="name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              placeholder="Contoh: Bank Jago Utama / Tunai Divisi Acara"
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
            />
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="acc-wallet" className="block text-xs font-medium text-slate-600 mb-1">
              Kelompok Dompet
            </label>
            <select
              id="acc-wallet"
              name="walletGroup"
              value={selectedWalletGroup}
              onChange={(e) => setSelectedWalletGroup(e.target.value as WalletGroup)}
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
            >
              <option value="INTI_WALLET">INTI_WALLET</option>
              <option value="DIVISI_WALLET">DIVISI_WALLET</option>
              <option value="DANUS_WALLET">DANUS_WALLET</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="acc-type" className="block text-xs font-medium text-slate-600 mb-1">
              Tipe Akun
            </label>
            <select
              id="acc-type"
              name="accountType"
              defaultValue="BANK"
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
            >
              <option value="BANK">BANK</option>
              <option value="EWALLET">EWALLET</option>
              <option value="CASH">CASH</option>
            </select>
          </div>

          {selectedWalletGroup === "DIVISI_WALLET" ? (
            <div className="lg:col-span-3">
              <label htmlFor="acc-division" className="block text-xs font-medium text-slate-600 mb-1">
                Divisi Pemilik
              </label>
              <select
                id="acc-division"
                name="divisionId"
                required
                defaultValue=""
                disabled={isCreating}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
              >
                <option value="" disabled>
                  -- Pilih Divisi --
                </option>
                {activeDivisions.map((div) => (
                  <option key={div.id} value={div.id}>
                    {div.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="lg:col-span-3 flex items-end">
              <p className="text-xs text-slate-400 pb-2.5">
                Tidak terikat divisi tertentu.
              </p>
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-12 flex justify-end pt-1">
            <button
              type="submit"
              disabled={isCreating}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 transition"
            >
              {isCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              Tambah Akun Kas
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

      {/* Separated Lists per Wallet Group (NEVER combined into a grand total) */}
      <div className="space-y-5">
        {WALLET_GROUPS.map(({ group, label, badgeClass }) => {
          const groupAccounts = accounts.filter((a) => a.wallet_group === group);
          const activeSubtotal = groupAccounts
            .filter((a) => a.is_active)
            .reduce((sum, a) => sum + Math.trunc(a.current_balance), 0);

          return (
            <section
              key={group}
              className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}
                  >
                    {group}
                  </span>
                  <h2 className="text-sm font-bold text-slate-900">{label}</h2>
                </div>
                <p className="text-xs text-slate-600">
                  Subtotal Aktif:{" "}
                  <span className="font-mono font-bold text-slate-900">
                    {formatRupiah(activeSubtotal)}
                  </span>
                </p>
              </div>

              {groupAccounts.length === 0 ? (
                <div className="p-5 text-sm text-slate-500">
                  Belum ada akun kas pada kelompok {group}.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {groupAccounts.map((acc) => {
                    const canDeactivate = acc.is_active && acc.current_balance === 0;
                    const canRecordOpening = acc.is_active && !acc.has_opening_balance;

                    return (
                      <div
                        key={acc.id}
                        className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-bold text-slate-900">{acc.name}</p>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              {acc.account_type}
                            </span>
                            {acc.division?.name && (
                              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                                Divisi {acc.division.name}
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                acc.is_active
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-slate-200 text-slate-600"
                              }`}
                            >
                              {acc.is_active ? "Aktif" : "Nonaktif"}
                            </span>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                            <span className="font-mono font-bold text-slate-900">
                              Saldo: {formatRupiah(acc.current_balance)}
                            </span>
                            {acc.has_opening_balance && (
                              <span className="inline-flex items-center gap-1 text-slate-500">
                                <Lock className="h-3 w-3" />
                                Saldo Awal Sudah Tercatat
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {canRecordOpening && (
                            <button
                              type="button"
                              onClick={() => setOpeningAccount(acc)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition"
                            >
                              <Coins className="h-3.5 w-3.5" />
                              Input Saldo Awal
                            </button>
                          )}

                          {acc.is_active && (
                            <button
                              type="button"
                              disabled={isDeactivating}
                              onClick={() => handleDeactivate(acc)}
                              title={
                                canDeactivate
                                  ? "Nonaktifkan akun kas"
                                  : "Saldo akun harus Rp 0 sebelum dinonaktifkan"
                              }
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                                canDeactivate
                                  ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                  : "border-slate-200 bg-slate-50 text-slate-400 hover:bg-slate-100"
                              }`}
                            >
                              <Power className="h-3.5 w-3.5" />
                              Nonaktifkan
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Opening Balance Modal */}
      {openingAccount && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 sm:p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Input Saldo Awal (OPENING_BALANCE)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Akun: <span className="font-semibold text-slate-800">{openingAccount.name}</span>{" "}
                  ({openingAccount.wallet_group})
                </p>
              </div>
              <button
                type="button"
                disabled={isRecordingOpening}
                onClick={() => setOpeningAccount(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {openingState?.error && (
              <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {openingState.error}
              </div>
            )}
            {openingState?.success && openingState.message && (
              <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {openingState.message}
              </div>
            )}

            <form action={openingAction} className="space-y-4">
              <input type="hidden" name="accountId" value={openingAccount.id} />

              <div>
                <label
                  htmlFor="opening-amount"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Nominal Saldo Awal (Rp bulat, &gt; 0)
                </label>
                <input
                  id="opening-amount"
                  name="amount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  required
                  placeholder="Contoh: 1500000"
                  disabled={isRecordingOpening}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="opening-desc"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Keterangan Jurnal Saldo Awal
                </label>
                <input
                  id="opening-desc"
                  name="description"
                  type="text"
                  required
                  minLength={3}
                  maxLength={250}
                  defaultValue="Saldo awal kas periode kepengurusan"
                  disabled={isRecordingOpening}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                />
              </div>

              <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800">
                Dicatat sebagai jurnal <span className="font-mono font-semibold">OPENING_BALANCE</span> (bukan pemasukan iuran) dan hanya dapat dilakukan satu kali per akun.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isRecordingOpening}
                  onClick={() => setOpeningAccount(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={isRecordingOpening}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isRecordingOpening ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memproses Atomik...
                    </>
                  ) : (
                    <>
                      <Coins className="h-4 w-4" />
                      Simpan Saldo Awal
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
