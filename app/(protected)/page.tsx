import Link from "next/link";
import {
  Landmark,
  Building2,
  ShoppingBag,
  ArrowRight,
  ShieldCheck,
  CalendarDays,
  ArrowLeftRight,
  FileSpreadsheet,
  Scale,
  Clock,
} from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { formatRupiah, formatWibDate } from "@/lib/format";
import type { CashAccountRow, WalletGroup } from "@/lib/types";

export const dynamic = "force-dynamic";

const IMPOSSIBLE_UUID = "00000000-0000-0000-0000-000000000000";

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
    accentBorder: "border-[#2d5aa0]/35",
    accentBg: "bg-[#181a63]",
    accentText: "text-[#84d4ea]",
    badgeBg: "bg-[#181a63] text-white",
    icon: Landmark,
  },
  DIVISI_WALLET: {
    group: "DIVISI_WALLET",
    title: "Kas Divisi (DIVISI_WALLET)",
    subtitle: "Saldo kas operasional & penampungan sementara di tingkat divisi",
    accentBorder: "border-[#84d4ea]",
    accentBg: "bg-[#e0f5fb]",
    accentText: "text-[#17557a]",
    badgeBg: "bg-[#84d4ea]/40 text-[#17557a]",
    icon: Building2,
  },
  DANUS_WALLET: {
    group: "DANUS_WALLET",
    title: "Kas Danus (DANUS_WALLET)",
    subtitle: "Saldo kas khusus operasional dan omzet Dana Usaha",
    accentBorder: "border-[#ffcc4d]",
    accentBg: "bg-[#fff3d1]",
    accentText: "text-[#b45309]",
    badgeBg: "bg-[#ffcc4d]/45 text-[#92400e]",
    icon: ShoppingBag,
  },
};

interface OperationalTaskCard {
  href: string;
  title: string;
  value: string;
  subtitle: string;
  accentClass: string;
  icon: React.ComponentType<{ className?: string }>;
}

export default async function DashboardPage() {
  const user = await requireAuth();
  const supabase = getSupabaseAdmin();
  const safeDivId = user.divisionId ?? IMPOSSIBLE_UUID;

  // Strict RBAC query scoping at database level
  let accountsQuery = supabase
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
    accountsQuery = accountsQuery
      .eq("wallet_group", "DIVISI_WALLET")
      .eq("division_id", safeDivId);
  } else {
    visibleGroups = ["DANUS_WALLET"];
    accountsQuery = accountsQuery.eq("wallet_group", "DANUS_WALLET");
  }

  // Parallel role-scoped operational summary queries
  const [
    accountsRes,
    intiPendingSettlementsRes,
    intiPendingExpensesRes,
    intiPendingBatchesRes,
    openDanusSessionsRes,
    intiOpenFinesRes,
    divisiCollectedRes,
    divisiBudgetRes,
    divisiRabUsageRes,
    divisiBatchRabUsageRes,
  ] = await Promise.all([
    accountsQuery,

    user.role === "INTI"
      ? supabase
          .from("settlement_batches")
          .select("id", { count: "exact", head: true })
          .eq("status", "PENDING")
      : Promise.resolve({ count: 0, error: null }),

    user.role === "INTI"
      ? supabase
          .from("expenses_and_transfers")
          .select("id", { count: "exact", head: true })
          .eq("status", "PENDING")
      : Promise.resolve({ count: 0, error: null }),

    user.role === "INTI"
      ? supabase
          .from("expense_batches")
          .select("id", { count: "exact", head: true })
          .eq("status", "PENDING")
      : Promise.resolve({ count: 0, error: null }),

    user.role === "INTI" || user.role === "DANUS"
      ? supabase
          .from("danus_sessions")
          .select("id", { count: "exact", head: true })
          .eq("status", "OPEN")
      : Promise.resolve({ count: 0, error: null }),

    user.role === "INTI"
      ? supabase
          .from("fines_and_settlements")
          .select("adjusted_amount, paid_amount")
          .in("status", ["UNPAID", "PARTIAL"])
          .eq("approval_status", "APPROVED")
          .eq("fund_destination", "INTI")
      : Promise.resolve({ data: [], error: null }),

    user.role === "DIVISI"
      ? supabase
          .from("member_payments")
          .select("amount, member:members!inner(division_id)")
          .eq("status", "COLLECTED_DIVISI")
          .is("settlement_batch_id", null)
          .eq("member.division_id", safeDivId)
      : Promise.resolve({ data: [], error: null }),

    user.role === "DIVISI"
      ? supabase
          .from("divisions")
          .select("rab_budget")
          .eq("id", safeDivId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),

    user.role === "DIVISI"
      ? supabase
          .from("expenses_and_transfers")
          .select("amount")
          .eq("division_id", safeDivId)
          .in("tx_type", ["RAB_EXPENSE", "REIMBURSE_REQUEST"])
          .in("status", ["PENDING", "APPROVED"])
      : Promise.resolve({ data: [], error: null }),

    user.role === "DIVISI"
      ? supabase
          .from("expense_batch_items")
          .select("amount, status, batch:expense_batches!inner(division_id, status)")
          .eq("batch.division_id", safeDivId)
          .in("status", ["PENDING", "APPROVED"])
      : Promise.resolve({ data: [], error: null }),
  ]);

  const accounts: CashAccountRow[] = (accountsRes.data ?? []).map((row) => ({
    ...row,
    current_balance: Number(row.current_balance ?? 0),
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
  }));

  // Build clickable operational task cards per role
  const taskCards: OperationalTaskCard[] = [];

  if (user.role === "INTI") {
    const pendingSettlementsCount = intiPendingSettlementsRes.count ?? 0;
    const pendingExpensesCount =
      (intiPendingExpensesRes.count ?? 0) + (intiPendingBatchesRes.count ?? 0);
    const openDanusCount = openDanusSessionsRes.count ?? 0;
    const openFinesRows = intiOpenFinesRes.data ?? [];
    const openFinesTotal = openFinesRows.reduce(
      (sum, f) =>
        sum + Math.max(0, Number(f.adjusted_amount ?? 0) - Number(f.paid_amount ?? 0)),
      0
    );

    taskCards.push(
      {
        href: "/settlements",
        title: "Setoran PENDING",
        value: `${pendingSettlementsCount} batch`,
        subtitle: "Menunggu verifikasi bukti transfer Bank Jago",
        accentClass:
          pendingSettlementsCount > 0
            ? "border-amber-200 bg-amber-50/60 text-amber-900"
            : "border-slate-200 bg-white text-slate-900",
        icon: ArrowLeftRight,
      },
      {
        href: "/expenses",
        title: "Pengeluaran PENDING",
        value: `${pendingExpensesCount} pengajuan`,
        subtitle: "RAB, Reimburse & Pindah Buku menunggu persetujuan",
        accentClass:
          pendingExpensesCount > 0
            ? "border-indigo-200 bg-indigo-50/60 text-indigo-900"
            : "border-slate-200 bg-white text-slate-900",
        icon: FileSpreadsheet,
      },
      {
        href: "/danus",
        title: "Sesi Danus OPEN",
        value: `${openDanusCount} sesi`,
        subtitle: "Sesi Dana Usaha yang sedang berjalan",
        accentClass: "border-slate-200 bg-white text-slate-900",
        icon: ShoppingBag,
      },
      {
        href: "/fines",
        title: "Piutang & Denda Aktif",
        value: formatRupiah(openFinesTotal),
        subtitle: `${openFinesRows.length} tagihan UNPAID / PARTIAL`,
        accentClass:
          openFinesTotal > 0
            ? "border-rose-200 bg-rose-50/50 text-rose-900"
            : "border-slate-200 bg-white text-slate-900",
        icon: Scale,
      }
    );
  } else if (user.role === "DIVISI") {
    const collectedRows = divisiCollectedRes.data ?? [];
    const collectedTotal = collectedRows.reduce(
      (sum, r) => sum + Math.trunc(Number(r.amount ?? 0)),
      0
    );
    const rabBudget = Number(divisiBudgetRes.data?.rab_budget ?? 0);
    const legacyRabUsed = (divisiRabUsageRes.data ?? []).reduce(
      (sum, r) => sum + Math.trunc(Number(r.amount ?? 0)),
      0
    );
    const batchRabUsed = (divisiBatchRabUsageRes.data ?? []).reduce((sum, r) => {
      const batchObj = Array.isArray(r.batch) ? r.batch[0] ?? null : r.batch ?? null;
      if (r.status === "APPROVED" || (r.status === "PENDING" && batchObj?.status === "PENDING")) {
        return sum + Math.trunc(Number(r.amount ?? 0));
      }
      return sum;
    }, 0);
    const rabUsed = legacyRabUsed + batchRabUsed;
    const remainingRab = Math.max(0, rabBudget - rabUsed);

    taskCards.push(
      {
        href: "/settlements",
        title: "Kas Terkumpul Belum Disetor",
        value: formatRupiah(collectedTotal),
        subtitle: `${collectedRows.length} item COLLECTED_DIVISI siap disetor ke Inti`,
        accentClass:
          collectedTotal > 0
            ? "border-amber-200 bg-amber-50/60 text-amber-900"
            : "border-slate-200 bg-white text-slate-900",
        icon: ArrowLeftRight,
      },
      {
        href: "/expenses",
        title: "Sisa Pagu RAB Divisi",
        value: formatRupiah(remainingRab),
        subtitle: `Dari total pagu ${formatRupiah(rabBudget)} (terpakai/pending ${formatRupiah(rabUsed)})`,
        accentClass: "border-emerald-200 bg-emerald-50/50 text-emerald-900",
        icon: FileSpreadsheet,
      }
    );
  } else {
    const openDanusCount = openDanusSessionsRes.count ?? 0;
    const danusProfitReady = accounts
      .filter((a) => a.wallet_group === "DANUS_WALLET")
      .reduce((sum, a) => sum + Math.trunc(a.current_balance), 0);

    taskCards.push(
      {
        href: "/danus",
        title: "Sesi Danus OPEN",
        value: `${openDanusCount} sesi`,
        subtitle: "Pantau pengambilan, pembayaran & tutup sesi Danus",
        accentClass:
          openDanusCount > 0
            ? "border-amber-200 bg-amber-50/60 text-amber-900"
            : "border-slate-200 bg-white text-slate-900",
        icon: Clock,
      },
      {
        href: "/settlements",
        title: "Saldo Profit Siap Disetor",
        value: formatRupiah(danusProfitReady),
        subtitle: "Saldo aktif DANUS_WALLET yang dapat disetor ke Bank Jago Inti",
        accentClass:
          danusProfitReady > 0
            ? "border-emerald-200 bg-emerald-50/50 text-emerald-900"
            : "border-slate-200 bg-white text-slate-900",
        icon: ArrowLeftRight,
      }
    );
  }

  return (
    <div className="space-y-6">
      {/* Header / NNM 18 Akiba no Yume Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-[#181a63]/20 bg-gradient-to-br from-[#181a63] via-[#253c88] to-[#2d5aa0] p-5 sm:p-6 text-white shadow-[4px_4px_0px_#84d4ea]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#84d4ea] mb-2">
              <span className="inline-flex items-center rounded-full bg-[#f43f8e] px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
                NNM 18 · HEISEI 22
              </span>
              <span className="font-medium text-[#ffcc4d]">秋葉の夢：平成22年</span>
              <span className="inline-flex items-center gap-1 text-white/80">
                <CalendarDays className="h-3.5 w-3.5" />
                {formatWibDate()} (WIB)
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">
              Halo, {user.fullName}
            </h1>
            <p className="mt-1 text-sm text-white/85">
              Username{" "}
              <span className="font-mono font-medium text-[#84d4ea]">@{user.username}</span>{" "}
              &middot; Peran{" "}
              <span className="font-semibold text-white">{user.role}</span>
              {user.divisionName ? ` — Divisi ${user.divisionName}` : ""}
            </p>
          </div>

          <div className="inline-flex items-center gap-2 self-start sm:self-center rounded-xl border border-[#84d4ea]/40 bg-white/10 backdrop-blur px-3.5 py-2 text-xs font-medium text-white">
            <ShieldCheck className="h-4 w-4 text-[#84d4ea]" />
            <span>Sesi Terverifikasi (v{user.pinVersion})</span>
          </div>
        </div>
      </section>

      {accountsRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data saldo kas: {accountsRes.error.message}
        </div>
      )}

      {/* Operational Task Summary (Role-scoped, directly clickable) */}
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Ringkasan Tugas Operasional</h2>
          <p className="text-xs text-slate-500">
            Klik kartu di bawah untuk langsung menuju halaman tindak lanjut.
          </p>
        </div>

        <div
          className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
            taskCards.length >= 4 ? "lg:grid-cols-4" : "max-w-3xl"
          }`}
        >
          {taskCards.map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.href + card.title}
                href={card.href}
                className={`group flex flex-col justify-between rounded-2xl border p-4 shadow-sm hover:shadow transition ${card.accentClass}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold opacity-80">{card.title}</p>
                  <Icon className="h-4 w-4 shrink-0 opacity-70" />
                </div>
                <p className="mt-2 font-mono text-xl font-bold tracking-tight">{card.value}</p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <p className="text-[11px] opacity-75 leading-snug">{card.subtitle}</p>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-60 transition-transform group-hover:translate-x-0.5" />
                </div>
              </Link>
            );
          })}
        </div>
      </section>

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
                    Total{" "}
                    {group === "INTI_WALLET"
                      ? "Dompet Inti"
                      : group === "DIVISI_WALLET"
                        ? "Dompet Divisi"
                        : "Dompet Danus"}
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

      {/* Quick Master & Reporting Links for INTI */}
      {user.role === "INTI" && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">Akses Cepat Master &amp; Pengawasan</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                href: "/reports",
                title: "Laporan & Ekspor CSV/PDF",
                desc: "Buku kas umum, rekap iuran 7 bulan, Danus & RAB",
              },
              {
                href: "/audit-logs",
                title: "Jejak Audit (Audit Logs)",
                desc: "Telusuri riwayat mutasi & perbandingan old/new data",
              },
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
