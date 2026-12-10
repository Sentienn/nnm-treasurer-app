import { Building2 } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { DivisionsManager } from "@/components/DivisionsManager";
import type { DivisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function DivisionsPage() {
  await requireAuth(["INTI"]);
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from("divisions")
    .select("id, name, rab_budget, is_active, created_at")
    .order("is_active", { ascending: false })
    .order("name", { ascending: true });

  const divisions: DivisionRow[] = (data ?? []).map((row) => ({
    ...row,
    rab_budget: Number(row.rab_budget ?? 0),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
          <Building2 className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Master Divisi</h1>
          <p className="text-sm text-slate-600">
            Kelola daftar divisi dan pagu RAB organisasi. Divisi tidak dihapus permanen demi menjaga integritas data historis.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data divisi: {error.message}
        </div>
      )}

      <DivisionsManager divisions={divisions} />
    </div>
  );
}
