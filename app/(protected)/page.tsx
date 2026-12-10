import Link from "next/link";
import {
  Landmark,
  Building2,
  ShoppingBag,
  ArrowRight,
  ShieldCheck,
  CalendarDays,
} from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { formatRupiah, formatWibDate } from "@/lib/format";
import type { CashAccountRow, WalletGroup } from "@/lib/types";

export const dynamic = "force-dynamic";

interface WalletCardConfig {
  group: WalletGroup;
  title: string;
  subtitle: string;
  accentBorder: string;
  accentBg: string;
  accentText: string;
  badgeBg: string;
  icon: React.ComponentType<{ className?: string }>;
}

const WALLET_CONFIGS: Record<WalletGroup, WalletCardConfig> = {
  INTI_WALLET: {
    group: "INTI_WALLET",
    title: "Kas Inti (INTI_WALLET)",
    subtitle: "Saldo kas utama organisasi yang dikelola Bendahara Inti",
    accentBorder: "border-indigo-200",
    accentBg: "bg-indigo-50",
    accentText: "text-indigo-700",
    badgeBg: "bg-indigo-100 text-indigo-800",
    icon: Landmark,
  },
  DIVISI_WALLET: {
    group: "DIVISI_WALLET",
    title: "Kas Divisi (DIVISI_WALLET)",
    subtitle: "Saldo kas operasional & penampungan sementara di tingkat divisi",
    accentBorder: "border-emerald-200",
    accentBg: "bg-emerald-50",
    accentText: "text-emerald-700",
    badgeBg: "bg-emerald-100 text-emerald-800",
    icon: Building2,
  },
  DANUS_WALLET: {
    group: "DANUS_WALLET",
    title: "Kas Danus (DANUS_WALLET)",
    subtitle: "Saldo kas khusus operasional dan omzet Dana Usaha",
    accentBorder: "border-amber-200",
    accentBg: "bg-amber-50",
    accentText: "text-amber-700",
    badgeBg: "bg-amber-100 text-amber-800",
    icon: ShoppingBag,
  },
};

export default async function DashboardPage() {
  const user = await requireAuth();
  const supabase = getSupabaseAdmin();

  // Strict RBAC query scoping at database level
  let query = supabase
    .from("cash_accounts")
    .select(
      "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at, division:divisions(id, name)"
    )
    .eq("is_active", true)
    .order("name", { ascending: true });

  let visibleGroups: WalletGroup[];

  if (user.role === "INTI") {
    visibleGroups = ["INTI_WALLET", "DIVISI_WALLET", "DANUS_WALLET"];
  } else if (user.role === "DIVISI") {
    visibleGroups = ["DIVISI_WALLET"];
    query = query.eq("wallet_group", "DIVISI_WALLET");
    if (user.divisionId) {
      query = query.eq("division_id", user.divisionId);
    } else {
      // Safety fallback: never return other divisions' accounts
      query = query.eq("id", "00000000-0000-0000-0000-000000000000");
    }
  } else {
    visibleGroups = ["DANUS_WALLET"];
    query = query.eq("wallet_group", "DANUS_WALLET");
  }

  const { data: rawAccounts, error } = await query;

  const accounts: CashAccountRow[] = (rawAccounts ?? []).map((row) => ({
    ...row,
    current_balance: Number(row.current_balance ?? 0),
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
  }));

  return (
    <div className="space-y-6">
      {/* Header / User Identity */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1.5">
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="h-3.5 w-3.5" />
                {formatWibDate()} (WIB)
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
              Halo, {user.fullName}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Username <span className="font-mono font-medium text-slate-800">@{user.username}</span>{" "}
              &middot; Peran{" "}
              <span className="font-semibold text-slate-900">{user.role}</span>
              {user.divisionName ? ` — Divisi ${user.divisionName}` : ""}
            </p>
          </div>

          <div className="inline-flex items-center gap-2 self-start sm:self-center rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700">
            <ShieldCheck className="h-4 w-4 text-indigo-600" />
            <span>Sesi Terverifikasi (v{user.pinVersion})</span>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data saldo kas: {error.message}
        </div>
      )}

      {/* Strictly Separated Wallet Cards (NEVER summed together across groups) */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-1">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {user.role === "INTI"
                ? "Posisi Saldo per Dompet (Terpisah)"
                : user.role === "DIVISI"
                  ? `Saldo Kas Divisi ${user.divisionName ?? ""}`
                  : "Saldo Kas Danus"}
            </h2>
            <p className="text-xs text-slate-500">
              {user.role === "INTI"
                ? "Sesuai aturan akuntansi, saldo INTI, DIVISI, dan DANUS ditampilkan terpisah dan tidak digabung."
                : "Menampilkan saldo akun kas aktif sesuai ruang lingkup peran Anda."}
            </p>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 gap-4 ${
            visibleGroups.length === 3 ? "lg:grid-cols-3" : "max-w-xl"
          }`}
        >
          {visibleGroups.map((group) => {
            const cfg = WALLET_CONFIGS[group];
            const Icon = cfg.icon;
            const groupAccounts = accounts.filter((a) => a.wallet_group === group);
            const groupSubtotal = groupAccounts.reduce(
              (sum, acc) => sum + Math.trunc(acc.current_balance),
              0
            );

            return (
              <div
                key={group}
                className={`flex flex-col rounded-2xl border ${cfg.accentBorder} bg-white p-5 shadow-sm`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cfg.badgeBg}`}
                    >
                      {group}
                    </span>
                    <h3 className="mt-2 text-sm font-bold text-slate-900">{cfg.title}</h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {user.role === "DIVISI" && user.divisionName
                        ? `Khusus Divisi ${user.divisionName}`
                        : cfg.subtitle}
                    </p>
                  </div>
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${cfg.accentBg} ${cfg.accentText}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                </div>

                <div className="mt-5 border-t border-slate-100 pt-4">
                  <p className="text-xs font-medium text-slate-500">
                    Total {group === "INTI_WALLET" ? "Dompet Inti" : group === "DIVISI_WALLET" ? "Dompet Divisi" : "Dompet Danus"}
                  </p>
                  <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-mono">
                    {formatRupiah(groupSubtotal)}
                  </p>
                </div>

                <div className="mt-4 flex-1 space-y-2 border-t border-slate-100 pt-3">
                  {groupAccounts.length === 0 ? (
                    <p className="text-xs italic text-slate-400">
                      Belum ada akun kas aktif pada dompet ini.
                    </p>
                  ) : (
                    groupAccounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-800">{acc.name}</p>
                          <p className="truncate text-[11px] text-slate-500">
                            {acc.account_type}
                            {acc.division?.name ? ` · ${acc.division.name}` : ""}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono font-semibold text-slate-900">
                          {formatRupiah(acc.current_balance)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Quick Master Links for INTI */}
      {user.role === "INTI" && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">Menu Master Fase 1 (Khusus INTI)</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                href: "/accounts",
                title: "Master Akun Kas",
                desc: "Kelola dompet & input saldo awal",
              },
              {
                href: "/divisions",
                title: "Master Divisi",
                desc: "Atur nama divisi & pagu RAB",
              },
              {
                href: "/users",
                title: "Master Pengurus",
                desc: "Tambah akun, reset PIN & nonaktifkan",
              },
              {
                href: "/settings",
                title: "Pengaturan Sistem",
                desc: "Nominal iuran, cutoff WIB & info Jago",
              },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:border-slate-300 hover:shadow transition"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900 group-hover:text-indigo-700 transition">
                    {item.title}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{item.desc}</p>
                </div>
                <div className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600">
                  Buka
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
