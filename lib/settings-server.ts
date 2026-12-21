import "server-only";
import { unstable_cache } from "next/cache";
import { getSupabaseAdmin } from "@/lib/supabase";
import { CACHE_TAGS } from "@/lib/reference-cache";
import type { DanusSettingsConfig, FeeSettingsConfig } from "@/lib/types";

export const getFeeSettingsConfig = unstable_cache(
  async (): Promise<FeeSettingsConfig> => {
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
  },
  ["ref-fee-settings-v1"],
  { tags: [CACHE_TAGS.SETTINGS], revalidate: 300 }
);

export const getDanusSettingsConfig = unstable_cache(
  async (): Promise<DanusSettingsConfig> => {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from("app_settings")
      .select("key, value")
      .in("key", [
        "danus_unit_price",
        "danus_late_fine",
        "danus_cutoff_time",
        "danus_plotting_open",
      ]);

    const map = new Map<string, string>();
    for (const row of data ?? []) {
      map.set(row.key, row.value);
    }

    const toInt = (val: string | undefined, fallback: number): number => {
      const parsed = Number(val);
      return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallback;
    };

    const rawCutoff = (map.get("danus_cutoff_time") ?? "10:00").trim();
    const danusCutoffTime = /^\d{2}:\d{2}$/.test(rawCutoff) ? rawCutoff : "10:00";
    const danusPlottingOpen =
      (map.get("danus_plotting_open") ?? "false").trim().toLowerCase() === "true";

    return {
      danusUnitPrice: toInt(map.get("danus_unit_price"), 30000),
      danusLateFine: toInt(map.get("danus_late_fine"), 30000),
      danusCutoffTime,
      danusPlottingOpen,
    };
  },
  ["ref-danus-settings-v1"],
  { tags: [CACHE_TAGS.SETTINGS], revalidate: 300 }
);
