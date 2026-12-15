import Link from "next/link";
import { CalendarDays, Lock, ShoppingBag } from "lucide-react";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getDanusSettingsConfig } from "@/lib/settings-server";
import { sortDivisionsForDanus } from "@/lib/danus-constants";
import {
  PublicDanusPlotting,
  type PublicPlottingDivision,
  type PublicPlottingMember,
} from "@/components/PublicDanusPlotting";
import type { DanusDay, DanusDayMenuRow, DanusDayQuotaRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function PublicDanusPlottingPage() {
  const supabase = getSupabaseAdmin();

  const [danusSettings, divisionsRes, membersRes, quotasRes, menusRes] = await Promise.all([
    getDanusSettingsConfig(),
    supabase
      .from("divisions")
      .select("id, name")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    // PENTING: JANGAN ambil kolom `nim` di halaman publik ini!
    supabase
      .from("members")
      .select("id, full_name, division_id, danus_day")
      .eq("status", "ACTIVE")
      .order("full_name", { ascending: true }),
    supabase.from("danus_day_quotas").select("id, division_id, day_of_week, quota"),
    supabase.from("danus_day_menus").select("day_of_week, menu_name, notes, updated_at"),
  ]);

  const divisions: PublicPlottingDivision[] = sortDivisionsForDanus(
    (divisionsRes.data ?? []).map((d) => ({ id: d.id, name: d.name }))
  );

  const members: PublicPlottingMember[] = (membersRes.data ?? []).map((m) => ({
    id: m.id,
    full_name: m.full_name,
    division_id: m.division_id,
    danus_day: (m.danus_day as DanusDay | null) ?? null,
  }));

  const quotas: DanusDayQuotaRow[] = (quotasRes.data ?? []).map((q) => ({
    id: q.id,
    division_id: q.division_id,
    day_of_week: q.day_of_week as DanusDay,
    quota: Number(q.quota ?? 0),
  }));

  const menus: DanusDayMenuRow[] = (menusRes.data ?? []).map((m) => ({
    day_of_week: m.day_of_week as DanusDay,
    menu_name: m.menu_name,
    notes: m.notes ?? null,
    updated_at: m.updated_at,
  }));

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <ShoppingBag className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 sm:text-lg">
                Plotting Jadwal Danus Harian
              </h1>
              <p className="text-xs text-slate-500">
                NNM 18 Treasurer · Pemilihan Hari Danus Mandiri (Tanpa Login)
              </p>
            </div>
          </div>

          <Link
            href="/login"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Login Pengurus
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {!danusSettings.danusPlottingOpen ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
              <Lock className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-slate-900">
                Periode Plotting Jadwal Danus Ditutup
              </h2>
              <p className="text-sm text-slate-600">
                Periode plotting jadwal Danus semester berjalan saat ini sudah ditutup / terkunci.
                Jika Anda membutuhkan penyesuaian jadwal, silakan hubungi pengurus{" "}
                <strong>Danus</strong> atau <strong>Bendahara Inti</strong>.
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
              <CalendarDays className="h-3.5 w-3.5" />
              Status: Terkunci
            </div>
          </div>
        ) : (
          <PublicDanusPlotting
            divisions={divisions}
            members={members}
            quotas={quotas}
            menus={menus}
          />
        )}
      </main>
    </div>
  );
}
