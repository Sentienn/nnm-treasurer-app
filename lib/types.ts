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
