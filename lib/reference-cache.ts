import "server-only";
import { unstable_cache } from "next/cache";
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
      .select("day_of_week, menu_name, notes, updated_at");

    if (error) {
      throw new Error(`Gagal memuat menu Danus: ${error.message}`);
    }

    return (data ?? []).map((m) => ({
      day_of_week: m.day_of_week as DanusDay,
      menu_name: m.menu_name,
      notes: m.notes ?? null,
      updated_at: m.updated_at,
    }));
  },
  ["ref-danus-menus-v1"],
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
