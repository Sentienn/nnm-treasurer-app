export const WIB_TIMEZONE = "Asia/Jakarta";

const rupiahFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/**
 * Format integer Rupiah (no floats). Always truncates/rounds defensively to integer.
 */
export function formatRupiah(amount: number | string | null | undefined): string {
  const num = typeof amount === "string" ? Number(amount) : Number(amount ?? 0);
  if (!Number.isFinite(num)) return "Rp 0";
  return rupiahFormatter.format(Math.trunc(num));
}

export function formatInteger(amount: number | string | null | undefined): string {
  const num = typeof amount === "string" ? Number(amount) : Number(amount ?? 0);
  if (!Number.isFinite(num)) return "0";
  return numberFormatter.format(Math.trunc(num));
}

export function formatWibDateTime(dateInput: Date | string | null | undefined): string {
  if (!dateInput) return "-";
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return "-";
  return (
    new Intl.DateTimeFormat("id-ID", {
      timeZone: WIB_TIMEZONE,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date) + " WIB"
  );
}

export function formatWibDate(dateInput: Date | string = new Date()): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: WIB_TIMEZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

export function formatRemainingDuration(targetIso: string): string {
  const diffMs = new Date(targetIso).getTime() - Date.now();
  if (diffMs <= 0) return "0 detik";
  const totalSeconds = Math.ceil(diffMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0 && seconds > 0) {
    return `${minutes} menit ${seconds} detik`;
  }
  if (minutes > 0) {
    return `${minutes} menit`;
  }
  return `${seconds} detik`;
}
