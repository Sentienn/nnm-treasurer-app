import type {
  FeeSettingsConfig,
  FineAndSettlementRow,
  MemberPaymentRow,
  MemberWaiverRow,
  WaiverFeeType,
} from "@/lib/types";

export interface ExitPreviewBreakdown {
  exitMonth: number;
  periodMonths: number;
  kasPlenoArrears: number;
  kasDivisiArrears: number;
  kasPlenoAccelerated: number;
  seragamRemaining: number;
  unpaidFinesTotal: number;
  mergedFinesCount: number;
  grandTotal: number;
}

/**
 * Returns the effective expected nominal for a member's fee at a given month,
 * honoring the latest waiver where effective_from_month <= month.
 */
export function getEffectiveFeeNominal(
  waivers: MemberWaiverRow[],
  memberId: string,
  feeType: WaiverFeeType,
  month: number,
  settings: FeeSettingsConfig
): number {
  const defaultNominal =
    feeType === "KAS_PLENO"
      ? settings.kasPlenoNominal
      : feeType === "KAS_DIVISI"
        ? settings.kasDivisiNominal
        : settings.seragamNominal;

  const matching = waivers
    .filter(
      (w) =>
        w.member_id === memberId &&
        w.fee_type === feeType &&
        w.effective_from_month <= month
    )
    .sort((a, b) => {
      if (b.effective_from_month !== a.effective_from_month) {
        return b.effective_from_month - a.effective_from_month;
      }
      return b.created_at.localeCompare(a.created_at);
    });

  if (matching.length > 0) {
    return Math.max(0, Math.trunc(matching[0].reduced_amount));
  }

  return Math.max(0, Math.trunc(defaultNominal));
}

/**
 * Sums non-voided payments for a member's specific fee type (and optional month).
 */
export function getMemberPaidAmount(
  payments: MemberPaymentRow[],
  memberId: string,
  feeType: "KAS_PLENO" | "KAS_DIVISI" | "SERAGAM",
  periodMonth?: number
): number {
  let total = 0;
  for (const p of payments) {
    if (p.member_id !== memberId) continue;
    if (p.status === "VOIDED") continue;
    if (p.fee_type !== feeType) continue;
    if (feeType !== "SERAGAM" && p.period_month !== periodMonth) continue;
    total += Math.trunc(p.amount);
  }
  return total;
}

/**
 * Computes the exact Exit Settlement breakdown preview (mirrors `rpc_process_member_exit` in SQL).
 */
export function calculateExitPreview(params: {
  memberId: string;
  exitMonth: number;
  settings: FeeSettingsConfig;
  waivers: MemberWaiverRow[];
  payments: MemberPaymentRow[];
  fines: FineAndSettlementRow[];
}): ExitPreviewBreakdown {
  const { memberId, exitMonth, settings, waivers, payments, fines } = params;
  const periodMonths = Math.max(1, settings.periodMonths);
  const clampedExitMonth = Math.min(Math.max(1, exitMonth), periodMonths);

  let kasPlenoArrears = 0;
  let kasDivisiArrears = 0;
  let kasPlenoAccelerated = 0;

  for (let month = 1; month <= periodMonths; month += 1) {
    const expectedPleno = getEffectiveFeeNominal(
      waivers,
      memberId,
      "KAS_PLENO",
      month,
      settings
    );
    const paidPleno = getMemberPaidAmount(payments, memberId, "KAS_PLENO", month);
    const diffPleno = Math.max(0, expectedPleno - paidPleno);

    if (month <= clampedExitMonth) {
      kasPlenoArrears += diffPleno;

      const expectedDivisi = getEffectiveFeeNominal(
        waivers,
        memberId,
        "KAS_DIVISI",
        month,
        settings
      );
      const paidDivisi = getMemberPaidAmount(payments, memberId, "KAS_DIVISI", month);
      kasDivisiArrears += Math.max(0, expectedDivisi - paidDivisi);
    } else {
      kasPlenoAccelerated += diffPleno;
    }
  }

  const expectedSeragam = getEffectiveFeeNominal(
    waivers,
    memberId,
    "SERAGAM",
    clampedExitMonth,
    settings
  );
  const paidSeragam = getMemberPaidAmount(payments, memberId, "SERAGAM");
  const seragamRemaining = Math.max(0, expectedSeragam - paidSeragam);

  const openFines = fines.filter(
    (f) =>
      f.member_id === memberId &&
      f.type !== "EXIT_SETTLEMENT" &&
      (f.status === "UNPAID" || f.status === "PARTIAL")
  );
  const unpaidFinesTotal = openFines.reduce(
    (sum, f) => sum + Math.max(0, Math.trunc(f.adjusted_amount) - Math.trunc(f.paid_amount)),
    0
  );

  const grandTotal =
    kasPlenoArrears +
    kasDivisiArrears +
    kasPlenoAccelerated +
    seragamRemaining +
    unpaidFinesTotal;

  return {
    exitMonth: clampedExitMonth,
    periodMonths,
    kasPlenoArrears,
    kasDivisiArrears,
    kasPlenoAccelerated,
    seragamRemaining,
    unpaidFinesTotal,
    mergedFinesCount: openFines.length,
    grandTotal,
  };
}
