import "server-only";
import { unstable_cache } from "next/cache";
import { normalizeDanusMenuNote } from "@/lib/danus-constants";
import { getSupabaseAdmin } from "@/lib/supabase";
import type {
  DanusDay,
  DanusDayMenuRow,
  DanusDayQuotaRow,
  DivisionRow,
  MemberRow,
} from "@/lib/types";

export const CACHE_TAGS = {
  DIVISIONS: "ref:divisions",
  SETTINGS: "ref:settings",
  DANUS_MENUS: "ref:danus-menus",
  DANUS_QUOTAS: "ref:danus-quotas",
  MEMBERS: "ref:members",
} as const;

export const getCachedDivisions = unstable_cache(
  async (): Promise<DivisionRow[]> => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("divisions")
      .select("id, name, rab_budget, kas_divisi_nominal, is_active, created_at")
      .order("name", { ascending: true });

    if (error) {
      throw new Error(`Gagal memuat daftar divisi: ${error.message}`);
    }

    return (data ?? []).map((d) => ({
      ...d,
      rab_budget: Number(d.rab_budget ?? 0),
      kas_divisi_nominal: Number(d.kas_divisi_nominal ?? 0),
    }));
  },
  ["ref-divisions-v1"],
  { tags: [CACHE_TAGS.DIVISIONS], revalidate: 300 }
);

export const getCachedMembers = unstable_cache(
  async (): Promise<MemberRow[]> => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("members")
      .select(
        "id, full_name, nim, division_id, status, danus_day, exited_at, created_at, division:divisions(id, name)"
      )
      .order("status", { ascending: true })
      .order("full_name", { ascending: true });

    if (error) {
      throw new Error(`Gagal memuat master anggota: ${error.message}`);
    }

    return (data ?? []).map((row) => ({
      ...row,
      danus_day: (row.danus_day as DanusDay | null) ?? null,
      division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
    }));
  },
  ["ref-members-v1"],
  { tags: [CACHE_TAGS.MEMBERS, CACHE_TAGS.DIVISIONS], revalidate: 120 }
);

export const getCachedDanusMenus = unstable_cache(
  async (): Promise<DanusDayMenuRow[]> => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("danus_day_menus")
      .select(
        "day_of_week, menu_name, notes, product_default_qty, product_unit_cost, packaging_name, packaging_default_qty, packaging_unit_cost, updated_at"
      );

    if (error) {
      throw new Error(`Gagal memuat menu Danus: ${error.message}`);
    }

    return (data ?? []).map((m) => ({
      day_of_week: m.day_of_week as DanusDay,
      menu_name: m.menu_name,
      notes: normalizeDanusMenuNote(m.notes) || null,
      product_default_qty: Number(m.product_default_qty ?? 0),
      product_unit_cost: Number(m.product_unit_cost ?? 0),
      packaging_name: (m.packaging_name ?? "").trim() || "Box",
      packaging_default_qty: Number(m.packaging_default_qty ?? 0),
      packaging_unit_cost: Number(m.packaging_unit_cost ?? 0),
      updated_at: m.updated_at,
    }));
  },
  ["ref-danus-menus-v2"],
  { tags: [CACHE_TAGS.DANUS_MENUS], revalidate: 300 }
);

export const getCachedDanusQuotas = unstable_cache(
  async (): Promise<DanusDayQuotaRow[]> => {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("danus_day_quotas")
      .select("id, division_id, day_of_week, quota");

    if (error) {
      throw new Error(`Gagal memuat kuota Danus: ${error.message}`);
    }

    return (data ?? []).map((q) => ({
      id: q.id,
      division_id: q.division_id,
      day_of_week: q.day_of_week as DanusDay,
      quota: Number(q.quota ?? 0),
    }));
  },
  ["ref-danus-quotas-v1"],
  { tags: [CACHE_TAGS.DANUS_QUOTAS], revalidate: 300 }
);

const DAILY_QUOTA_DAYS: DanusDay[] = ["SENIN", "SELASA", "RABU", "KAMIS", "JUMAT"];

export const getCachedDanusDailyQuotas = unstable_cache(
  async (): Promise<Record<DanusDay, number>> => {
    const supabase = getSupabaseAdmin();
    const keys = DAILY_QUOTA_DAYS.map((d) => `danus_daily_quota_${d}`);

    const [settingsRes, legacyQuotasRes] = await Promise.all([
      supabase.from("app_settings").select("key, value").in("key", keys),
      supabase.from("danus_day_quotas").select("day_of_week, quota"),
    ]);

    const settingsMap = new Map<string, number>();
    for (const row of settingsRes.data ?? []) {
      const parsed = Number(row.value);
      if (Number.isFinite(parsed) && parsed >= 0) {
        settingsMap.set(row.key, Math.trunc(parsed));
      }
    }

    const legacySumMap = new Map<DanusDay, number>();
    for (const row of legacyQuotasRes.data ?? []) {
      const day = row.day_of_week as DanusDay;
      legacySumMap.set(day, (legacySumMap.get(day) ?? 0) + Math.max(0, Number(row.quota ?? 0)));
    }

    const result = {} as Record<DanusDay, number>;
    for (const day of DAILY_QUOTA_DAYS) {
      const key = `danus_daily_quota_${day}`;
      result[day] = settingsMap.has(key)
        ? settingsMap.get(key)!
        : legacySumMap.get(day) ?? 0;
    }

    return result;
  },
  ["ref-danus-daily-quotas-v1"],
  { tags: [CACHE_TAGS.DANUS_QUOTAS], revalidate: 300 }
);
