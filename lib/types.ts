export type UserRole = "INTI" | "DIVISI" | "DANUS";

export type WalletGroup = "INTI_WALLET" | "DIVISI_WALLET" | "DANUS_WALLET";

export type AccountType = "BANK" | "EWALLET" | "CASH";

export interface SessionUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  divisionId: string | null;
  divisionName: string | null;
  pinVersion: number;
}

export interface AppSettingRow {
  key: string;
  value: string;
  description: string | null;
  updated_at: string;
  updated_by: string | null;
}

export interface DivisionRow {
  id: string;
  name: string;
  rab_budget: number;
  kas_divisi_nominal?: number;
  is_active: boolean;
  created_at: string;
}

export interface CashAccountRow {
  id: string;
  name: string;
  wallet_group: WalletGroup;
  account_type: AccountType;
  division_id: string | null;
  current_balance: number;
  is_active: boolean;
  created_at: string;
  division?: { id: string; name: string } | null;
  has_opening_balance?: boolean;
}

export interface UserListRow {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  division_id: string | null;
  pin_version: number;
  failed_attempts: number;
  locked_until: string | null;
  is_locked?: boolean;
  is_active: boolean;
  created_at: string;
  division?: { id: string; name: string } | null;
}

export interface ActionResult<T = undefined> {
  success: boolean;
  error?: string;
  message?: string;
  data?: T;
}

// ============================================================================
// FASE 2 TYPES: MEMBERS, WAIVERS, PAYMENTS, SETTLEMENTS, EXIT SETTLEMENT
// ============================================================================

export type MemberStatus = "ACTIVE" | "EXITED";

export type WaiverFeeType = "KAS_PLENO" | "KAS_DIVISI" | "SERAGAM";

export type PaymentFeeType =
  | "KAS_PLENO"
  | "KAS_DIVISI"
  | "SERAGAM"
  | "FINE"
  | "EXIT_SETTLEMENT";

export type PaymentMethod = "CASH" | "TRANSFER" | "QRIS";

export type PaymentStatus =
  | "COLLECTED_DIVISI"
  | "SUBMITTED_TO_INTI"
  | "VERIFIED_INTI"
  | "VOIDED";

export type SettlementMethod = "TRANSFER_JAGO" | "CASH_EMERGENCY_INTI";

export type SettlementBatchStatus = "PENDING" | "APPROVED" | "REJECTED" | "VOIDED";

export type FineType = "DANUS_LATE" | "DANUS_DEBT" | "MANUAL_FINE" | "EXIT_SETTLEMENT";

export type FineStatus = "UNPAID" | "PARTIAL" | "PAID" | "WRITTEN_OFF" | "VOIDED";

export type FineTargetType = "MEMBER" | "DIVISION";

export type FineFundDestination = "INTI" | "DIVISION_INTERNAL";

export type FineApprovalStatus = "PENDING_APPROVAL" | "APPROVED" | "REJECTED";

export interface FeeSettingsConfig {
  kasPlenoNominal: number;
  kasDivisiNominal: number;
  seragamNominal: number;
  periodMonths: number;
  jagoAccountInfo: string;
}

export interface MemberRow {
  id: string;
  full_name: string;
  nim: string;
  division_id: string;
  status: MemberStatus;
  danus_day?: DanusDay | null;
  exited_at: string | null;
  created_at: string;
  division?: { id: string; name: string } | null;
}

export interface MemberWaiverRow {
  id: string;
  member_id: string;
  fee_type: WaiverFeeType;
  reduced_amount: number;
  effective_from_month: number;
  reason: string | null;
  created_by: string | null;
  created_at: string;
}

export interface FineAndSettlementRow {
  id: string;
  member_id: string | null;
  type: FineType;
  target_type?: FineTargetType;
  issuer_division_id?: string | null;
  target_division_id?: string | null;
  fund_destination?: FineFundDestination;
  approval_status?: FineApprovalStatus;
  reference_id: string | null;
  danus_session_id?: string | null;
  payment_method?: PaymentMethod | null;
  cash_account_id?: string | null;
  original_amount: number;
  adjusted_amount: number;
  paid_amount: number;
  status: FineStatus;
  notes: string | null;
  reason?: string | null;
  evidence_url?: string | null;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_by: string | null;
  created_at: string;
}

export interface MemberPaymentRow {
  id: string;
  member_id: string;
  fee_type: PaymentFeeType;
  period_month: number | null;
  amount: number;
  payment_method: PaymentMethod;
  cash_account_id: string | null;
  proof_image_path?: string | null;
  status: PaymentStatus;
  settlement_batch_id: string | null;
  is_historical: boolean;
  recorded_by: string | null;
  void_reason: string | null;
  created_at: string;
  member?: {
    id: string;
    full_name: string;
    nim: string;
    division_id: string;
    division?: { id: string; name: string } | null;
  } | null;
  cash_account?: { id: string; name: string; wallet_group: WalletGroup } | null;
  recorder?: { id: string; full_name: string } | null;
}

export interface SettlementBatchRow {
  id: string;
  source_wallet: "DIVISI_WALLET" | "DANUS_WALLET";
  division_id: string | null;
  source_account_id: string | null;
  target_account_id: string | null;
  submitted_by: string | null;
  total_amount: number;
  admin_fee_deduction: number;
  net_received: number;
  method: SettlementMethod;
  proof_image_path: string | null;
  status: SettlementBatchStatus;
  verified_by: string | null;
  verified_at: string | null;
  rejection_reason: string | null;
  ai_verification_status: AiVerificationStatus | null;
  ai_detected_amount: number | null;
  created_at: string;
  division?: { id: string; name: string } | null;
  source_account?: { id: string; name: string; current_balance?: number } | null;
  target_account?: { id: string; name: string; account_type?: AccountType } | null;
  submitter?: { id: string; full_name: string } | null;
  verifier?: { id: string; full_name: string } | null;
  payment_count?: number;
}

// ============================================================================
// FASE 3 TYPES: DANUS, FINES & RECEIVABLES, EXPENSES & TRANSFERS
// ============================================================================

export type DanusDay = "SENIN" | "SELASA" | "RABU" | "KAMIS" | "JUMAT";

export type DanusPaymentMethod = "CASH" | "QRIS";

export type DanusCapitalSource = "INTI_CASH" | "PERSONAL_ADVANCE";

export type DanusSessionStatus = "OPEN" | "CLOSED" | "CANCELLED";

export type DanusPickupStatus = "PENDING" | "TAKEN" | "FORFEITED";

export type DanusPaymentStatus = "UNPAID" | "PAID_ON_TIME" | "PAID_LATE" | "DEBT";

export interface DanusDayQuotaRow {
  id: string;
  division_id: string;
  day_of_week: DanusDay;
  quota: number;
}

export interface DanusDayMenuRow {
  day_of_week: DanusDay;
  menu_name: string;
  notes: string | null;
  product_default_qty: number;
  product_unit_cost: number;
  packaging_name: string;
  packaging_default_qty: number;
  packaging_unit_cost: number;
  updated_at: string;
}

export type DanusCapitalPaymentScheme = "BAYAR_LANGSUNG" | "TALANGAN_AKHIR";

export type ExpenseTxType =
  | "OPENING_BALANCE"
  | "RAB_EXPENSE"
  | "REIMBURSE_REQUEST"
  | "DANUS_CAPITAL_SHORTFALL"
  | "INTERNAL_TRANSFER"
  | "BANK_ADMIN_FEE";

export type ExpenseTxStatus = "PENDING" | "APPROVED" | "REJECTED" | "VOIDED";

export interface DanusSettingsConfig {
  danusUnitPrice: number;
  danusLateFine: number;
  danusCutoffTime: string;
  danusPlottingOpen: boolean;
}

export interface DanusParticipantRow {
  id: string;
  session_id: string;
  member_id: string;
  pickup_status: DanusPickupStatus;
  payment_status: DanusPaymentStatus;
  payment_method?: DanusPaymentMethod | null;
  payment_account_id?: string | null;
  amount_paid: number;
  fine_generated: boolean;
  member?: {
    id: string;
    full_name: string;
    nim: string;
    division_id: string;
    division?: { id: string; name: string } | null;
  } | null;
}

export interface DanusSessionFinanceSummary {
  /** Pokok terkumpul dari peserta sesi (PAID_ON_TIME/PAID_LATE) + pokok DANUS_DEBT yang sudah dibayar */
  realizedRevenueTotal: number;
  /** Rincian omzet pokok Tunai (CASH) */
  cashRevenueAmount: number;
  cashPackageCount: number;
  /** Rincian omzet pokok QRIS */
  qrisRevenueAmount: number;
  qrisPackageCount: number;
  /** Omzet pokok tanpa label metode (legacy sebelum Fase 5B) */
  unspecifiedRevenueAmount: number;
  unspecifiedPackageCount: number;
  /** Laba / Rugi bersih realisasi (realizedRevenueTotal - capital_amount) */
  netRealizedProfit: number;
  /** Info Piutang Danus (DANUS_DEBT) terpisah dari omzet */
  debtTotalCount: number;
  debtUnpaidCount: number;
  debtUnpaidAmount: number;
  debtPaidCount: number;
  debtPaidAmount: number;
  /** Info Denda Telat Danus (DANUS_LATE) terpisah dari omzet */
  lateFineTotalCount: number;
  lateFineUnpaidCount: number;
  lateFineUnpaidAmount: number;
  lateFinePaidCount: number;
  lateFinePaidAmount: number;
}

export interface DanusSessionRow {
  id: string;
  title: string;
  session_date: string;
  session_day?: DanusDay | null;
  cutoff_at: string;
  unit_price: number;
  late_fine_amount: number;
  capital_source: DanusCapitalSource;
  capital_account_id: string | null;
  capital_amount: number;
  product_capital_amount?: number;
  packaging_capital_amount?: number;
  product_name?: string | null;
  product_qty?: number;
  product_unit_cost?: number;
  packaging_name?: string | null;
  packaging_qty?: number;
  packaging_unit_cost?: number;
  capital_payment_scheme?: DanusCapitalPaymentScheme;
  capital_settled_at?: string | null;
  receipt_url?: string | null;
  capital_owner_name: string | null;
  total_gross_revenue: number;
  capital_reimbursed: number;
  capital_shortfall: number;
  status: DanusSessionStatus;
  closed_at: string | null;
  created_by: string | null;
  created_at: string;
  capital_account?: { id: string; name: string } | null;
  creator?: { id: string; full_name: string } | null;
  participants: DanusParticipantRow[];
  financeSummary?: DanusSessionFinanceSummary;
}

export interface FineWithMemberRow extends FineAndSettlementRow {
  member?: {
    id: string;
    full_name: string;
    nim: string;
    division_id: string;
    status: MemberStatus;
    division?: { id: string; name: string } | null;
  } | null;
  issuer_division?: { id: string; name: string } | null;
  target_division?: { id: string; name: string } | null;
  creator?: { id: string; full_name: string } | null;
  reviewer?: { id: string; full_name: string } | null;
  danus_session?: { id: string; title: string; session_date: string } | null;
  cash_account?: { id: string; name: string; wallet_group: WalletGroup } | null;
}

export interface ExpenseAndTransferRow {
  id: string;
  tx_type: ExpenseTxType;
  division_id: string | null;
  source_account_id: string | null;
  target_account_id: string | null;
  amount: number;
  description: string;
  receipt_image_path: string | null;
  status: ExpenseTxStatus;
  requested_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  void_reason: string | null;
  created_at: string;
  division?: { id: string; name: string } | null;
  source_account?: { id: string; name: string; wallet_group: WalletGroup } | null;
  target_account?: { id: string; name: string; wallet_group: WalletGroup } | null;
  requester?: { id: string; full_name: string } | null;
  approver?: { id: string; full_name: string } | null;
}

export interface DivisionRabSummary {
  id: string;
  name: string;
  rab_budget: number;
  used_approved: number;
  used_pending: number;
  remaining_rab: number;
}

// ============================================================================
// FASE 4 TYPES: GEMINI AI VERIFICATION & AUDIT LOGS
// ============================================================================

export type AiVerificationStatus = "MATCH" | "MISMATCH" | "UNREADABLE" | "FAILED";

export type AiConfidenceLevel = "HIGH" | "MEDIUM" | "LOW";

export interface ReceiptAiAnalysis {
  is_valid_receipt: boolean;
  detected_amount: number | null;
  detected_bank_or_merchant: string | null;
  confidence: AiConfidenceLevel;
  notes: string;
}

export interface ReceiptAiCheckPayload {
  status: AiVerificationStatus;
  expectedAmount: number;
  analysis: ReceiptAiAnalysis | null;
  errorMessage?: string;
}

export interface AuditLogRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  table_name: string;
  record_id: string | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
  actor?: {
    id: string;
    full_name: string;
    username: string;
    role: UserRole;
  } | null;
}

// ============================================================================
// FASE 5A TYPES: EXTERNAL INCOMES
// ============================================================================

export type ExternalIncomeCategory = "CAMPUS_FUND" | "SPONSOR" | "DONATION" | "OTHER";

export type ExternalIncomeStatus = "PENDING" | "APPROVED" | "REJECTED" | "VOIDED";

export interface ExternalIncomeRow {
  id: string;
  source_name: string;
  category: ExternalIncomeCategory;
  amount: number;
  income_date: string;
  notes: string | null;
  receipt_image_path: string | null;
  division_id: string | null;
  target_account_id: string | null;
  status: ExternalIncomeStatus;
  submitted_by: string;
  verified_by: string | null;
  verified_at: string | null;
  rejection_reason: string | null;
  created_at: string;
  division?: { id: string; name: string } | null;
  target_account?: { id: string; name: string; wallet_group: WalletGroup } | null;
  submitter?: { id: string; full_name: string; role?: UserRole } | null;
  verifier?: { id: string; full_name: string } | null;
}

// ============================================================================
// FASE 6 TYPES: MULTI-ITEM EXPENSE BATCHES, PARTIAL AUDIT & AI OCR AUTOFILL
// ============================================================================

export type ExpenseBatchType = "RAB_EXPENSE" | "REIMBURSE_REQUEST";

export type ExpenseBatchStatus =
  | "PENDING"
  | "PARTIAL_APPROVED"
  | "APPROVED"
  | "REJECTED";

export type ExpenseBatchItemStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface ExpenseBatchItemRow {
  id: string;
  batch_id: string;
  item_name: string;
  description: string | null;
  expense_date: string;
  amount: number;
  receipt_url: string | null;
  status: ExpenseBatchItemStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface ExpenseBatchRow {
  id: string;
  division_id: string;
  submitted_by: string;
  title: string;
  expense_type: ExpenseBatchType;
  payee_name: string | null;
  status: ExpenseBatchStatus;
  requested_total: number;
  approved_total: number;
  source_account_id: string | null;
  override_budget_note: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  division?: { id: string; name: string } | null;
  source_account?: { id: string; name: string; wallet_group: WalletGroup } | null;
  submitter?: { id: string; full_name: string } | null;
  approver?: { id: string; full_name: string } | null;
  items: ExpenseBatchItemRow[];
}

export interface ReceiptOcrDraft {
  item_name: string | null;
  expense_date: string | null;
  amount: number | null;
  notes: string | null;
}

