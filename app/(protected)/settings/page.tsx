import { Settings } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { SettingsForm } from "@/components/SettingsForm";
import type { AppSettingRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await requireAuth(["INTI"]);
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from("app_settings")
    .select("key, value, description, updated_at, updated_by")
    .order("key", { ascending: true });

  const settings = (data ?? []) as AppSettingRow[];

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
          <Settings className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pengaturan Sistem</h1>
          <p className="text-sm text-slate-600">
            Atur parameter nominal iuran, aturan Danus (WIB), periode, dan rekening Bank Jago. Setiap perubahan tercatat di audit log.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat pengaturan: {error.message}
        </div>
      )}

      <SettingsForm settings={settings} />
    </div>
  );
}
