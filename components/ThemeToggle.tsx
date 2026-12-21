"use client";

import { Moon, Sun } from "lucide-react";

const STORAGE_KEY = "nnm_theme";

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  function handleToggle() {
    const root = document.documentElement;
    const isCurrentlyDark = root.classList.contains("dark");
    const nextDark = !isCurrentlyDark;
    root.classList.toggle("dark", nextDark);
    try {
      localStorage.setItem(STORAGE_KEY, nextDark ? "dark" : "light");
    } catch {
      // Ignore storage errors in private browsing modes
    }
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label="Ubah tema Light atau Night Mode"
      title="Ganti Light / Night Mode"
      className={
        compact
          ? "inline-flex items-center gap-1 rounded-lg border border-[#181a63]/15 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition cursor-pointer no-print print:hidden"
          : "flex w-full items-center justify-center gap-2 rounded-xl border border-[#181a63]/15 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 transition cursor-pointer no-print print:hidden"
      }
    >
      <span className="inline-flex items-center gap-1.5 dark:hidden">
        <Moon className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
        <span>{compact ? "Malam" : "Night Mode"}</span>
      </span>
      <span className="hidden items-center gap-1.5 dark:inline-flex">
        <Sun className={compact ? "h-3.5 w-3.5 text-amber-400" : "h-4 w-4 text-amber-400"} />
        <span>{compact ? "Terang" : "Light Mode"}</span>
      </span>
    </button>
  );
}
