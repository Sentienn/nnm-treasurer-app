"use client";

import { useActionState } from "react";
import { ShieldCheck, Loader2, AlertCircle } from "lucide-react";
import { bootstrapSetupAction } from "@/lib/actions/auth";

export function SetupForm() {
  const [state, formAction, isPending] = useActionState(bootstrapSetupAction, null);

  return (
    <form action={formAction} className="space-y-4">
      {state?.error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{state.error}</span>
        </div>
      )}

      <div>
        <label htmlFor="fullName" className="block text-sm font-medium text-slate-700 mb-1.5">
          Nama Lengkap Bendahara Inti
        </label>
        <input
          id="fullName"
          name="fullName"
          type="text"
          required
          minLength={2}
          maxLength={100}
          placeholder="Contoh: Budi Santoso"
          disabled={isPending}
          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label htmlFor="username" className="block text-sm font-medium text-slate-700 mb-1.5">
          Username (huruf kecil, tanpa spasi)
        </label>
        <input
          id="username"
          name="username"
          type="text"
          required
          minLength={3}
          maxLength={32}
          autoCapitalize="none"
          autoCorrect="off"
          placeholder="contoh: bendahara_inti"
          disabled={isPending}
          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="pin" className="block text-sm font-medium text-slate-700 mb-1.5">
            PIN Personal (6 digit angka)
          </label>
          <input
            id="pin"
            name="pin"
            type="password"
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            required
            placeholder="••••••"
            disabled={isPending}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tracking-[0.25em] text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label htmlFor="confirmPin" className="block text-sm font-medium text-slate-700 mb-1.5">
            Konfirmasi PIN
          </label>
          <input
            id="confirmPin"
            name="confirmPin"
            type="password"
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            required
            placeholder="••••••"
            disabled={isPending}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tracking-[0.25em] text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={isPending}
        className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 transition"
      >
        {isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Menyimpan Akun INTI...
          </>
        ) : (
          <>
            <ShieldCheck className="h-4 w-4" />
            Buat Akun INTI Pertama
          </>
        )}
      </button>
    </form>
  );
}
