"use client";

import { useActionState, useState, useTransition } from "react";
import {
  UserPlus,
  KeyRound,
  UserX,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
  Lock,
} from "lucide-react";
import {
  createUserAction,
  deactivateUserAction,
  resetUserPinAction,
} from "@/lib/actions/users";
import { formatWibDateTime } from "@/lib/format";
import type { ActionResult, DivisionRow, UserListRow, UserRole } from "@/lib/types";

function roleBadgeClass(role: UserRole): string {
  switch (role) {
    case "INTI":
      return "bg-indigo-100 text-indigo-800";
    case "DIVISI":
      return "bg-emerald-100 text-emerald-800";
    case "DANUS":
      return "bg-amber-100 text-amber-800";
  }
}

export function UsersManager({
  users,
  activeDivisions,
  currentUserId,
}: {
  users: UserListRow[];
  activeDivisions: DivisionRow[];
  currentUserId: string;
}) {
  const [createState, createAction, isCreating] = useActionState(createUserAction, null);
  const [resetState, resetAction, isResetting] = useActionState(resetUserPinAction, null);

  const [selectedRole, setSelectedRole] = useState<UserRole>("DIVISI");
  const [resetTarget, setResetTarget] = useState<UserListRow | null>(null);
  const [actionFeedback, setActionFeedback] = useState<ActionResult | null>(null);
  const [isDeactivating, startDeactivateTransition] = useTransition();

  const handleDeactivate = (u: UserListRow) => {
    const confirmed = window.confirm(
      `Nonaktifkan pengurus "${u.full_name}" (@${u.username})? Sesi aktif di perangkatnya akan langsung mati. Untuk pergantian pengurus, buat akun baru (nama akun lama tidak diedit demi jejak audit).`
    );
    if (!confirmed) return;

    setActionFeedback(null);
    startDeactivateTransition(async () => {
      const res = await deactivateUserAction(u.id);
      setActionFeedback(res);
    });
  };

  return (
    <div className="space-y-6">
      {/* Add New Officer Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3">
          <h2 className="text-sm font-bold text-slate-900">Tambah Akun Pengurus Baru</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Untuk pergantian pengurus, nonaktifkan akun lama dan buat akun baru agar jejak audit transaksi tetap akurat.
          </p>
        </div>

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
          <div className="lg:col-span-3">
            <label htmlFor="usr-fullname" className="block text-xs font-medium text-slate-600 mb-1">
              Nama Lengkap
            </label>
            <input
              id="usr-fullname"
              name="fullName"
              type="text"
              required
              minLength={2}
              maxLength={100}
              placeholder="Contoh: Siti Rahmawati"
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
            />
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="usr-username" className="block text-xs font-medium text-slate-600 mb-1">
              Username (huruf kecil)
            </label>
            <input
              id="usr-username"
              name="username"
              type="text"
              required
              minLength={3}
              maxLength={32}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="contoh: siti_acara"
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="usr-role" className="block text-xs font-medium text-slate-600 mb-1">
              Role
            </label>
            <select
              id="usr-role"
              name="role"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as UserRole)}
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
            >
              <option value="INTI">INTI</option>
              <option value="DIVISI">DIVISI</option>
              <option value="DANUS">DANUS</option>
            </select>
          </div>

          {selectedRole === "DIVISI" ? (
            <div className="lg:col-span-2">
              <label htmlFor="usr-div" className="block text-xs font-medium text-slate-600 mb-1">
                Divisi
              </label>
              <select
                id="usr-div"
                name="divisionId"
                required
                defaultValue=""
                disabled={isCreating}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
              >
                <option value="" disabled>
                  -- Pilih --
                </option>
                {activeDivisions.map((div) => (
                  <option key={div.id} value={div.id}>
                    {div.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="lg:col-span-2 flex items-end">
              <p className="text-xs text-slate-400 pb-2.5">Lintas divisi</p>
            </div>
          )}

          <div className="lg:col-span-2">
            <label htmlFor="usr-pin" className="block text-xs font-medium text-slate-600 mb-1">
              PIN Awal (6 digit)
            </label>
            <input
              id="usr-pin"
              name="pin"
              type="password"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              required
              placeholder="••••••"
              disabled={isCreating}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tracking-[0.25em] text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-12 flex justify-end pt-1">
            <button
              type="submit"
              disabled={isCreating}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 transition"
            >
              {isCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              Tambah Pengurus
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

      {/* Users List */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-bold text-slate-900">
            Daftar Pengurus ({users.length})
          </h2>
        </div>

        <div className="divide-y divide-slate-100">
          {users.map((u) => {
            const isSelf = u.id === currentUserId;
            const isLocked = Boolean(u.is_locked);

            return (
              <div
                key={u.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-bold text-slate-900">{u.full_name}</p>
                    <span className="font-mono text-xs text-slate-500">@{u.username}</span>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${roleBadgeClass(
                        u.role
                      )}`}
                    >
                      {u.role}
                    </span>
                    {u.division?.name && (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {u.division.name}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        u.is_active
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {u.is_active ? "Aktif" : "Nonaktif"}
                    </span>
                    {isSelf && (
                      <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                        Anda
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span>PIN v{u.pin_version}</span>
                    <span>Dibuat: {formatWibDateTime(u.created_at)}</span>
                    {isLocked && (
                      <span className="inline-flex items-center gap-1 font-medium text-rose-600">
                        <Lock className="h-3 w-3" />
                        Terkunci s/d {formatWibDateTime(u.locked_until)}
                      </span>
                    )}
                  </div>
                </div>

                {u.is_active && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setResetTarget(u)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 transition"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Reset PIN
                    </button>

                    {!isSelf && (
                      <button
                        type="button"
                        disabled={isDeactivating}
                        onClick={() => handleDeactivate(u)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Nonaktifkan
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Reset PIN Modal */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 sm:p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Reset PIN Pengurus</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {resetTarget.full_name} (@{resetTarget.username}) &middot; v{resetTarget.pin_version}{" "}
                  &rarr; v{resetTarget.pin_version + 1}
                </p>
              </div>
              <button
                type="button"
                disabled={isResetting}
                onClick={() => setResetTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {resetState?.error && (
              <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {resetState.error}
              </div>
            )}
            {resetState?.success && resetState.message && (
              <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {resetState.message}
              </div>
            )}

            <form action={resetAction} className="space-y-4">
              <input type="hidden" name="userId" value={resetTarget.id} />

              <div>
                <label
                  htmlFor="reset-new-pin"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  PIN Baru (6 digit angka)
                </label>
                <input
                  id="reset-new-pin"
                  name="newPin"
                  type="password"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  placeholder="••••••"
                  disabled={isResetting}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm tracking-[0.3em] text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="reset-reason"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Alasan Reset PIN
                </label>
                <input
                  id="reset-reason"
                  name="reason"
                  type="text"
                  required
                  minLength={3}
                  maxLength={200}
                  defaultValue="Lupa PIN / permintaan reset oleh pengurus"
                  disabled={isResetting}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                />
              </div>

              <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800">
                Reset PIN akan menaikkan <span className="font-mono font-semibold">pin_version</span>{" "}
                dan langsung memutus sesi login di semua perangkat lama milik akun ini.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isResetting}
                  onClick={() => setResetTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={isResetting}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isResetting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Mereset...
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" />
                      Konfirmasi Reset PIN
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
