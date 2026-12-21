"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Settings,
  Building2,
  Landmark,
  Users,
  UserCheck,
  ReceiptText,
  ArrowLeftRight,
  ShoppingBag,
  Scale,
  FileSpreadsheet,
  BarChart3,
  ShieldAlert,
  LogOut,
  Wallet,
  HandCoins,
} from "lucide-react";
import { logoutAction } from "@/lib/actions/auth";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { SessionUser, UserRole } from "@/lib/types";

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Dashboard",
    shortLabel: "Beranda",
    icon: LayoutDashboard,
    roles: ["INTI", "DIVISI", "DANUS"],
  },
  {
    href: "/members",
    label: "Anggota",
    shortLabel: "Anggota",
    icon: UserCheck,
    roles: ["INTI", "DIVISI"],
  },
  {
    href: "/cash",
    label: "Kas Rutin",
    shortLabel: "Kas",
    icon: ReceiptText,
    roles: ["INTI", "DIVISI"],
  },
  {
    href: "/external-income",
    label: "Pemasukan Eksternal",
    shortLabel: "Eksternal",
    icon: HandCoins,
    roles: ["INTI", "DIVISI"],
  },
  {
    href: "/settlements",
    label: "Setoran",
    shortLabel: "Setoran",
    icon: ArrowLeftRight,
    roles: ["INTI", "DIVISI", "DANUS"],
  },
  {
    href: "/danus",
    label: "Danus",
    shortLabel: "Danus",
    icon: ShoppingBag,
    roles: ["INTI", "DANUS"],
  },
  {
    href: "/fines",
    label: "Denda & Piutang",
    shortLabel: "Denda",
    icon: Scale,
    roles: ["INTI", "DIVISI"],
  },
  {
    href: "/expenses",
    label: "RAB & Transaksi",
    shortLabel: "RAB",
    icon: FileSpreadsheet,
    roles: ["INTI", "DIVISI", "DANUS"],
  },
  {
    href: "/reports",
    label: "Laporan",
    shortLabel: "Laporan",
    icon: BarChart3,
    roles: ["INTI", "DIVISI", "DANUS"],
  },
  {
    href: "/audit-logs",
    label: "Jejak Audit",
    shortLabel: "Audit",
    icon: ShieldAlert,
    roles: ["INTI"],
  },
  {
    href: "/accounts",
    label: "Akun Kas",
    shortLabel: "Akun",
    icon: Landmark,
    roles: ["INTI"],
  },
  {
    href: "/divisions",
    label: "Divisi",
    shortLabel: "Divisi",
    icon: Building2,
    roles: ["INTI"],
  },
  {
    href: "/users",
    label: "Pengurus",
    shortLabel: "Pengurus",
    icon: Users,
    roles: ["INTI"],
  },
  {
    href: "/settings",
    label: "Pengaturan",
    shortLabel: "Atur",
    icon: Settings,
    roles: ["INTI"],
  },
];

function roleBadgeClass(role: UserRole): string {
  switch (role) {
    case "INTI":
      return "bg-[#181a63] text-white border-[#181a63]";
    case "DIVISI":
      return "bg-[#e0f5fb] text-[#17557a] border-[#84d4ea]";
    case "DANUS":
      return "bg-[#fff3d1] text-[#9a4a00] border-[#ffcc4d]";
  }
}

export function AppShell({
  user,
  children,
}: {
  user: SessionUser;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const visibleItems = NAV_ITEMS.filter((item) => item.roles.includes(user.role));

  return (
    <div className="flex min-h-screen flex-col md:flex-row bg-akiba-canvas">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-[#181a63]/15 bg-white/95 backdrop-blur no-print">
        <div className="h-1.5 w-full akiba-stripe" />
        <div className="flex h-16 items-center gap-3 border-b border-[#181a63]/10 px-5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#181a63] text-[#84d4ea] shadow-[2px_2px_0px_#f43f8e]">
            <Wallet className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[#181a63] tracking-tight">
              NNM 18 Treasurer
            </p>
            <p className="truncate text-[11px] font-medium text-[#2d5aa0]">
              秋葉の夢 · Heisei 22
            </p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto space-y-1 px-3 py-4">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={true}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? "bg-[#181a63] text-white shadow-[2px_2px_0px_#84d4ea]"
                    : "text-slate-600 hover:bg-[#84d4ea]/20 hover:text-[#181a63]"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? "text-[#84d4ea]" : "text-[#2d5aa0]/75"
                  }`}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[#181a63]/10 p-4">
          <div className="mb-3 rounded-xl bg-[#f6f5ec] p-3 border border-[#181a63]/12">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${roleBadgeClass(
                  user.role
                )}`}
              >
                {user.role}
              </span>
              <span className="text-[11px] text-[#2d5aa0] font-mono">@{user.username}</span>
            </div>
            <p className="truncate text-sm font-bold text-[#181a63]">{user.fullName}</p>
            {user.divisionName && (
              <p className="truncate text-xs text-slate-600 mt-0.5">Divisi {user.divisionName}</p>
            )}
          </div>

          <div className="space-y-2">
            <ThemeToggle />
            <form action={logoutAction}>
              <button
                type="submit"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#181a63]/15 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-[#f43f8e]/10 hover:text-[#be185d] hover:border-[#f43f8e]/40 transition cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Keluar
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-30 flex flex-col border-b border-[#181a63]/15 bg-white/95 backdrop-blur md:hidden no-print">
        <div className="h-1 w-full akiba-stripe" />
        <div className="flex h-13 items-center justify-between px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#181a63] text-[#84d4ea] shadow-[2px_2px_0px_#f43f8e]">
              <Wallet className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[#181a63] leading-tight">
                NNM 18 Treasurer
              </p>
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center rounded-full border px-1.5 py-0 text-[10px] font-semibold ${roleBadgeClass(
                    user.role
                  )}`}
                >
                  {user.role}
                </span>
                <span className="truncate text-[11px] text-slate-600">{user.fullName}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <ThemeToggle compact />
            <form action={logoutAction}>
              <button
                type="submit"
                aria-label="Keluar"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#181a63]/15 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#f43f8e]/10 hover:text-[#be185d] hover:border-[#f43f8e]/40 transition"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Keluar</span>
              </button>
            </form>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 md:pl-64 pb-20 md:pb-8 print-full-width">
        <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 sm:py-7 print-full-width">
          {children}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navigasi Utama"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#181a63]/15 bg-white/95 backdrop-blur md:hidden no-print"
      >
        <div
          className={
            visibleItems.length > 5
              ? "flex items-center overflow-x-auto px-1"
              : "mx-auto grid max-w-lg"
          }
          style={
            visibleItems.length <= 5
              ? { gridTemplateColumns: `repeat(${visibleItems.length}, minmax(0, 1fr))` }
              : undefined
          }
        >
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={true}
                className={`flex flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-medium transition ${
                  visibleItems.length > 5 ? "min-w-[68px] shrink-0 px-2" : ""
                } ${isActive ? "text-[#181a63] font-bold" : "text-slate-500 hover:text-[#2d5aa0]"}`}
              >
                <Icon
                  className={`h-5 w-5 ${isActive ? "text-[#2d5aa0]" : "text-slate-400"}`}
                />
                <span className="truncate max-w-full px-1">{item.shortLabel}</span>
                {isActive && (
                  <span className="h-0.5 w-5 rounded-full bg-[#f43f8e]" />
                )}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
