import { Settings } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { SettingsForm } from "@/components/SettingsForm";
import type { AppSettingRow, DivisionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await requireAuth(["INTI"]);
  const supabase = getSupabaseAdmin();

  const [settingsRes, divisionsRes] = await Promise.all([
    supabase
      .from("app_settings")
      .select("key, value, description, updated_at, updated_by")
      .order("key", { ascending: true }),
    supabase
      .from("divisions")
      .select("id, name, rab_budget, kas_divisi_nominal, is_active, created_at")
      .eq("is_active", true)
      .order("name", { ascending: true }),
  ]);

  const settings = (settingsRes.data ?? []) as AppSettingRow[];
  const divisions: DivisionRow[] = (divisionsRes.data ?? []).map((d) => ({
    ...d,
    rab_budget: Number(d.rab_budget ?? 0),
    kas_divisi_nominal: Number(d.kas_divisi_nominal ?? 0),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
          <Settings className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pengaturan Sistem</h1>
          <p className="text-sm text-slate-600">
            Atur parameter nominal iuran, tarif Kas Divisi per divisi, aturan Danus (WIB), periode,
            dan rekening Bank Jago. Setiap perubahan tercatat di audit log.
          </p>
        </div>
      </div>

      {(settingsRes.error || divisionsRes.error) && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat pengaturan: {settingsRes.error?.message ?? divisionsRes.error?.message}
        </div>
      )}

      <SettingsForm settings={settings} divisions={divisions} />
    </div>
  );
}
