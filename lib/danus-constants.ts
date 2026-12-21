import type { DanusDay } from "@/lib/types";

export const DANUS_DAYS: readonly DanusDay[] = [
  "SENIN",
  "SELASA",
  "RABU",
  "KAMIS",
  "JUMAT",
] as const;

export const DANUS_DAY_LABELS: Record<DanusDay, string> = {
  SENIN: "Senin",
  SELASA: "Selasa",
  RABU: "Rabu",
  KAMIS: "Kamis",
  JUMAT: "Jumat",
};

export const LEGACY_DANUS_MENU_NOTE =
  "Menu rencana dapat menyesuaikan ketersediaan supplier";

export function normalizeDanusMenuNote(notes: string | null | undefined): string {
  const trimmed = (notes ?? "").trim();
  if (!trimmed || trimmed === LEGACY_DANUS_MENU_NOTE) {
    return "";
  }
  return trimmed;
}

export const DANUS_DIVISION_ORDER = [
  "CO",
  "ACARA",
  "PRS",
  "DP",
  "DEKOR",
  "DANUS",
  "LP",
] as const;

export function getDivisionOrderIndex(name: string): number {
  const idx = DANUS_DIVISION_ORDER.indexOf(
    name.trim().toUpperCase() as (typeof DANUS_DIVISION_ORDER)[number]
  );
  return idx === -1 ? 999 : idx;
}

export function sortDivisionsForDanus<T extends { name: string }>(divisions: T[]): T[] {
  return [...divisions].sort((a, b) => {
    const idxA = getDivisionOrderIndex(a.name);
    const idxB = getDivisionOrderIndex(b.name);
    if (idxA !== idxB) return idxA - idxB;
    return a.name.localeCompare(b.name);
  });
}

export function inferDanusDayFromDate(dateYmd: string): DanusDay {
  const parsed = new Date(`${dateYmd}T12:00:00+07:00`);
  if (Number.isNaN(parsed.getTime())) return "SENIN";
  const day = parsed.getUTCDay();
  switch (day) {
    case 1:
      return "SENIN";
    case 2:
      return "SELASA";
    case 3:
      return "RABU";
    case 4:
      return "KAMIS";
    case 5:
      return "JUMAT";
    default:
      return "SENIN";
  }
}
