"use client";

import { useActionState } from "react";
import { LockKeyhole, Loader2, AlertCircle } from "lucide-react";
import { loginAction } from "@/lib/actions/auth";

export function LoginForm() {
  const [state, formAction, isPending] = useActionState(loginAction, null);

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
        <label htmlFor="username" className="block text-sm font-medium text-slate-700 mb-1.5">
          Username
        </label>
        <input
          id="username"
          name="username"
          type="text"
          required
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="username"
          placeholder="masukkan username (huruf kecil)"
          disabled={isPending}
          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label htmlFor="pin" className="block text-sm font-medium text-slate-700 mb-1.5">
          PIN Personal (6 digit)
        </label>
        <input
          id="pin"
          name="pin"
          type="password"
          inputMode="numeric"
          pattern="\d{6}"
          maxLength={6}
          required
          autoComplete="current-password"
          placeholder="••••••"
          disabled={isPending}
          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base tracking-[0.3em] text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:bg-slate-100"
        />
      </div>

      <button
        type="submit"
        disabled={isPending}
        className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#181a63] px-4 py-3 text-sm font-semibold text-white shadow-[3px_3px_0px_#84d4ea] hover:bg-[#2d5aa0] focus:outline-none focus:ring-2 focus:ring-[#2d5aa0] focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 transition cursor-pointer"
      >
        {isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Memverifikasi PIN...
          </>
        ) : (
          <>
            <LockKeyhole className="h-4 w-4" />
            Masuk ke Sistem
          </>
        )}
      </button>
    </form>
  );
}
