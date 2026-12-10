import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { FeeSettingsConfig } from "@/lib/types";

export async function getFeeSettingsConfig(): Promise<FeeSettingsConfig> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from("app_settings")
    .select("key, value")
    .in("key", [
      "kas_pleno_nominal",
      "kas_divisi_nominal",
      "seragam_nominal",
      "period_months",
      "jago_account_info",
    ]);

  const map = new Map<string, string>();
  for (const row of data ?? []) {
    map.set(row.key, row.value);
  }

  const toInt = (val: string | undefined, fallback: number): number => {
    const parsed = Number(val);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallback;
  };

  return {
    kasPlenoNominal: toInt(map.get("kas_pleno_nominal"), 0),
    kasDivisiNominal: toInt(map.get("kas_divisi_nominal"), 0),
    seragamNominal: toInt(map.get("seragam_nominal"), 0),
    periodMonths: Math.max(1, toInt(map.get("period_months"), 7)),
    jagoAccountInfo: map.get("jago_account_info") ?? "Bank Jago - Belum Diatur",
  };
}
