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

export type PaymentMethod = "CASH" | "TRANSFER";

export type PaymentStatus =
  | "COLLECTED_DIVISI"
  | "SUBMITTED_TO_INTI"
  | "VERIFIED_INTI"
  | "VOIDED";

export type SettlementMethod = "TRANSFER_JAGO" | "CASH_EMERGENCY_INTI";

export type SettlementBatchStatus = "PENDING" | "APPROVED" | "REJECTED" | "VOIDED";

export type FineType = "DANUS_LATE" | "DANUS_DEBT" | "MANUAL_FINE" | "EXIT_SETTLEMENT";

export type FineStatus = "UNPAID" | "PARTIAL" | "PAID" | "WRITTEN_OFF" | "VOIDED";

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
  member_id: string;
  type: FineType;
  reference_id: string | null;
  original_amount: number;
  adjusted_amount: number;
  paid_amount: number;
  status: FineStatus;
  notes: string | null;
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
  created_at: string;
  division?: { id: string; name: string } | null;
  source_account?: { id: string; name: string; current_balance?: number } | null;
  target_account?: { id: string; name: string; account_type?: AccountType } | null;
  submitter?: { id: string; full_name: string } | null;
  verifier?: { id: string; full_name: string } | null;
  payment_count?: number;
}
