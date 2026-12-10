-- ============================================================================
-- SISTEM MANAJEMEN KEUANGAN ORGANISASI (PERIODE 7 BULAN)
-- Fase 1: Fondasi Skema Database (13 Tabel Utama), RLS, Hak Akses & RPC Atomik
-- Idempoten: Aman dijalankan ulang di Supabase SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. DIVISIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.divisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT UNIQUE NOT NULL,
  rab_budget BIGINT NOT NULL DEFAULT 0 CHECK (rab_budget >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. USERS (PENGURUS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL CHECK (
    username = lower(username)
    AND username !~ '\s'
    AND length(username) >= 3
  ),
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('INTI', 'DIVISI', 'DANUS')),
  division_id UUID REFERENCES public.divisions(id),
  pin_hash TEXT NOT NULL,
  pin_version INT NOT NULL DEFAULT 1 CHECK (pin_version >= 1),
  failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_users_role_division CHECK (
    (role = 'DIVISI' AND division_id IS NOT NULL)
    OR (role IN ('INTI', 'DANUS') AND division_id IS NULL)
  )
);

-- ============================================================================
-- 3. APP_SETTINGS (MASTER KONFIGURASI)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES public.users(id)
);

-- ============================================================================
-- 4. MEMBERS (ANGGOTA ORGANISASI)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  nim TEXT UNIQUE NOT NULL,
  division_id UUID NOT NULL REFERENCES public.divisions(id),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXITED')),
  exited_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 5. MEMBER_WAIVERS (KERINGANAN IURAN ANGGOTA)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.member_waivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.members(id),
  fee_type TEXT NOT NULL CHECK (fee_type IN ('KAS_PLENO', 'KAS_DIVISI', 'SERAGAM')),
  reduced_amount BIGINT NOT NULL CHECK (reduced_amount >= 0),
  effective_from_month INT NOT NULL CHECK (effective_from_month >= 1),
  reason TEXT,
  created_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 6. CASH_ACCOUNTS (MASTER AKUN KAS / DOMPET)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cash_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  wallet_group TEXT NOT NULL CHECK (wallet_group IN ('INTI_WALLET', 'DIVISI_WALLET', 'DANUS_WALLET')),
  account_type TEXT NOT NULL CHECK (account_type IN ('BANK', 'EWALLET', 'CASH')),
  division_id UUID REFERENCES public.divisions(id),
  current_balance BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_cash_accounts_wallet_division CHECK (
    (wallet_group = 'DIVISI_WALLET' AND division_id IS NOT NULL)
    OR (wallet_group IN ('INTI_WALLET', 'DANUS_WALLET') AND division_id IS NULL)
  )
);

-- ============================================================================
-- 7. SETTLEMENT_BATCHES (SETORAN TAHAP 2 DIVISI/DANUS -> INTI)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.settlement_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_wallet TEXT NOT NULL CHECK (source_wallet IN ('DIVISI_WALLET', 'DANUS_WALLET')),
  division_id UUID REFERENCES public.divisions(id),
  source_account_id UUID REFERENCES public.cash_accounts(id),
  target_account_id UUID REFERENCES public.cash_accounts(id),
  submitted_by UUID REFERENCES public.users(id),
  total_amount BIGINT NOT NULL CHECK (total_amount >= 0),
  admin_fee_deduction BIGINT NOT NULL DEFAULT 0 CHECK (admin_fee_deduction >= 0),
  net_received BIGINT NOT NULL CHECK (net_received >= 0),
  method TEXT NOT NULL CHECK (method IN ('TRANSFER_JAGO', 'CASH_EMERGENCY_INTI')),
  proof_image_path TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'VOIDED')),
  verified_by UUID REFERENCES public.users(id),
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT,
  ai_verification_status TEXT,
  ai_detected_amount BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 8. MEMBER_PAYMENTS (PEMBAYARAN IURAN / DENDA / EXIT SETTLEMENT)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.member_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.members(id),
  fee_type TEXT NOT NULL CHECK (fee_type IN ('KAS_PLENO', 'KAS_DIVISI', 'SERAGAM', 'FINE', 'EXIT_SETTLEMENT')),
  period_month INT,
  amount BIGINT NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'TRANSFER')),
  cash_account_id UUID REFERENCES public.cash_accounts(id),
  status TEXT NOT NULL DEFAULT 'COLLECTED_DIVISI' CHECK (status IN ('COLLECTED_DIVISI', 'SUBMITTED_TO_INTI', 'VERIFIED_INTI', 'VOIDED')),
  settlement_batch_id UUID REFERENCES public.settlement_batches(id),
  is_historical BOOLEAN NOT NULL DEFAULT false,
  recorded_by UUID REFERENCES public.users(id),
  void_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 9. DANUS_SESSIONS (SESI DANA USAHA)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.danus_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  session_date DATE NOT NULL,
  cutoff_at TIMESTAMPTZ NOT NULL,
  unit_price BIGINT NOT NULL CHECK (unit_price >= 0),
  late_fine_amount BIGINT NOT NULL CHECK (late_fine_amount >= 0),
  capital_source TEXT NOT NULL CHECK (capital_source IN ('INTI_CASH', 'PERSONAL_ADVANCE')),
  capital_account_id UUID REFERENCES public.cash_accounts(id),
  capital_amount BIGINT NOT NULL CHECK (capital_amount >= 0),
  capital_owner_name TEXT,
  total_gross_revenue BIGINT NOT NULL DEFAULT 0,
  capital_reimbursed BIGINT NOT NULL DEFAULT 0,
  capital_shortfall BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  closed_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 10. DANUS_PARTICIPANTS (PESERTA SESI DANUS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.danus_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.danus_sessions(id),
  member_id UUID NOT NULL REFERENCES public.members(id),
  pickup_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (pickup_status IN ('PENDING', 'TAKEN', 'FORFEITED')),
  payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID_ON_TIME', 'PAID_LATE', 'DEBT')),
  amount_paid BIGINT NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  fine_generated BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (session_id, member_id)
);

-- ============================================================================
-- 11. FINES_AND_SETTLEMENTS (DENDA, PIUTANG DANUS & EXIT SETTLEMENT)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.fines_and_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.members(id),
  type TEXT NOT NULL CHECK (type IN ('DANUS_LATE', 'DANUS_DEBT', 'MANUAL_FINE', 'EXIT_SETTLEMENT')),
  reference_id UUID,
  original_amount BIGINT NOT NULL CHECK (original_amount >= 0),
  adjusted_amount BIGINT NOT NULL CHECK (adjusted_amount >= 0),
  paid_amount BIGINT NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PARTIAL', 'PAID', 'WRITTEN_OFF', 'VOIDED')),
  notes TEXT,
  created_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 12. EXPENSES_AND_TRANSFERS (SALDO AWAL, RAB, REIMBURSE, PINDAH BUKU)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.expenses_and_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tx_type TEXT NOT NULL CHECK (
    tx_type IN (
      'OPENING_BALANCE',
      'RAB_EXPENSE',
      'REIMBURSE_REQUEST',
      'DANUS_CAPITAL_SHORTFALL',
      'INTERNAL_TRANSFER',
      'BANK_ADMIN_FEE'
    )
  ),
  division_id UUID REFERENCES public.divisions(id),
  source_account_id UUID REFERENCES public.cash_accounts(id),
  target_account_id UUID REFERENCES public.cash_accounts(id),
  amount BIGINT NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL,
  receipt_image_path TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'VOIDED')),
  requested_by UUID REFERENCES public.users(id),
  approved_by UUID REFERENCES public.users(id),
  approved_at TIMESTAMPTZ,
  void_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 13. AUDIT_LOGS (JEJAK AUDIT TAK TERHAPUS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES public.users(id),
  action TEXT NOT NULL,
  table_name TEXT NOT NULL,
  record_id UUID,
  old_data JSONB,
  new_data JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- INDEKS PERFORMA & PROTEKSI ANTI-DUPLIKASI SALDO AWAL
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_users_role ON public.users (role);
CREATE INDEX IF NOT EXISTS idx_users_division_id ON public.users (division_id);
CREATE INDEX IF NOT EXISTS idx_members_division_id ON public.members (division_id);
CREATE INDEX IF NOT EXISTS idx_members_status ON public.members (status);
CREATE INDEX IF NOT EXISTS idx_member_waivers_member_id ON public.member_waivers (member_id);
CREATE INDEX IF NOT EXISTS idx_cash_accounts_wallet_group ON public.cash_accounts (wallet_group);
CREATE INDEX IF NOT EXISTS idx_cash_accounts_division_id ON public.cash_accounts (division_id);
CREATE INDEX IF NOT EXISTS idx_settlement_batches_status ON public.settlement_batches (status);
CREATE INDEX IF NOT EXISTS idx_member_payments_member_id ON public.member_payments (member_id);
CREATE INDEX IF NOT EXISTS idx_member_payments_batch_id ON public.member_payments (settlement_batch_id);
CREATE INDEX IF NOT EXISTS idx_danus_participants_session_id ON public.danus_participants (session_id);
CREATE INDEX IF NOT EXISTS idx_fines_and_settlements_member_id ON public.fines_and_settlements (member_id);
CREATE INDEX IF NOT EXISTS idx_expenses_and_transfers_tx_type ON public.expenses_and_transfers (tx_type);
CREATE INDEX IF NOT EXISTS idx_expenses_and_transfers_target_account ON public.expenses_and_transfers (target_account_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record ON public.audit_logs (table_name, record_id);

-- Partial unique index: 1 akun kas maksimal memiliki 1 jurnal OPENING_BALANCE berstatus APPROVED
CREATE UNIQUE INDEX IF NOT EXISTS uq_expenses_opening_balance_per_account
  ON public.expenses_and_transfers (target_account_id)
  WHERE tx_type = 'OPENING_BALANCE' AND status = 'APPROVED';

-- ============================================================================
-- SEED DEFAULT APP_SETTINGS (IDEMPOTEN)
-- ============================================================================
INSERT INTO public.app_settings (key, value, description)
VALUES
  ('kas_pleno_nominal', '0', 'Nominal iuran Kas Pleno per bulan (Rupiah bulat)'),
  ('kas_divisi_nominal', '0', 'Nominal iuran Kas Divisi per bulan (Rupiah bulat)'),
  ('seragam_nominal', '0', 'Nominal iuran Seragam organisasi (Rupiah bulat)'),
  ('danus_unit_price', '60000', 'Harga paket Danus per anggota (Rupiah bulat)'),
  ('danus_late_fine', '30000', 'Nominal denda keterlambatan pembayaran Danus (Rupiah bulat)'),
  ('danus_cutoff_time', '10:00', 'Jam batas pembayaran Danus dalam WIB (HH:MM)'),
  ('period_months', '7', 'Durasi periode kepengurusan (dalam bulan)'),
  ('jago_account_info', 'Bank Jago - Belum Diatur', 'Informasi rekening Bank Jago tujuan setoran Inti')
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- FUNGSI RPC ATOMIK: BOOTSTRAP AKUN INTI PERTAMA (/setup)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_bootstrap_first_inti_user(
  p_username TEXT,
  p_full_name TEXT,
  p_pin_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_count BIGINT;
  v_username TEXT;
  v_full_name TEXT;
  v_user public.users%ROWTYPE;
BEGIN
  -- Advisory lock transaksi mencegah race condition dua request /setup bersamaan
  PERFORM pg_advisory_xact_lock(789001234);

  SELECT COUNT(*) INTO v_user_count FROM public.users;
  IF v_user_count > 0 THEN
    RAISE EXCEPTION 'BOOTSTRAP_ALREADY_COMPLETED: Sistem sudah memiliki akun pengurus.';
  END IF;

  v_username := lower(trim(p_username));
  v_full_name := trim(p_full_name);

  IF v_username IS NULL OR length(v_username) < 3 OR v_username ~ '\s' THEN
    RAISE EXCEPTION 'INVALID_USERNAME: Username harus huruf kecil minimal 3 karakter tanpa spasi.';
  END IF;

  IF v_full_name IS NULL OR length(v_full_name) < 2 THEN
    RAISE EXCEPTION 'INVALID_FULL_NAME: Nama lengkap wajib diisi.';
  END IF;

  INSERT INTO public.users (
    username,
    full_name,
    role,
    division_id,
    pin_hash,
    pin_version,
    failed_attempts,
    locked_until,
    is_active
  )
  VALUES (
    v_username,
    v_full_name,
    'INTI',
    NULL,
    p_pin_hash,
    1,
    0,
    NULL,
    true
  )
  RETURNING * INTO v_user;

  INSERT INTO public.audit_logs (
    actor_user_id,
    action,
    table_name,
    record_id,
    old_data,
    new_data,
    reason
  )
  VALUES (
    v_user.id,
    'BOOTSTRAP_INTI_USER',
    'users',
    v_user.id,
    NULL,
    jsonb_build_object(
      'username', v_user.username,
      'full_name', v_user.full_name,
      'role', v_user.role,
      'pin_version', v_user.pin_version,
      'is_active', v_user.is_active
    ),
    'Inisialisasi akun INTI pertama melalui halaman /setup'
  );

  RETURN jsonb_build_object(
    'id', v_user.id,
    'username', v_user.username,
    'full_name', v_user.full_name,
    'role', v_user.role,
    'division_id', v_user.division_id,
    'pin_version', v_user.pin_version
  );
END;
$$;

-- ============================================================================
-- FUNGSI RPC ATOMIK: INPUT SALDO AWAL AKUN KAS (OPENING_BALANCE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_opening_balance(
  p_account_id UUID,
  p_amount BIGINT,
  p_description TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_account public.cash_accounts%ROWTYPE;
  v_existing_opening_id UUID;
  v_tx_id UUID;
  v_clean_description TEXT;
  v_new_balance BIGINT;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Nominal saldo awal harus lebih dari Rp 0.';
  END IF;

  -- Validasi aktor: wajib pengurus aktif ber-role INTI
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat mencatat saldo awal.';
  END IF;

  -- Kunci baris akun kas untuk mencegah race condition / double-submit
  SELECT * INTO v_account
  FROM public.cash_accounts
  WHERE id = p_account_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: Akun kas tidak ditemukan.';
  END IF;

  IF NOT v_account.is_active THEN
    RAISE EXCEPTION 'ACCOUNT_INACTIVE: Akun kas sudah nonaktif dan tidak dapat diberi saldo awal.';
  END IF;

  -- Proteksi idempotensi / anti-ganda saldo awal
  SELECT id INTO v_existing_opening_id
  FROM public.expenses_and_transfers
  WHERE target_account_id = p_account_id
    AND tx_type = 'OPENING_BALANCE'
    AND status = 'APPROVED'
  LIMIT 1;

  IF v_existing_opening_id IS NOT NULL THEN
    RAISE EXCEPTION 'OPENING_BALANCE_EXISTS: Akun kas ini sudah memiliki jurnal saldo awal (OPENING_BALANCE).';
  END IF;

  v_new_balance := v_account.current_balance + p_amount;
  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_BALANCE: Saldo akhir tidak boleh bernilai negatif.';
  END IF;

  v_clean_description := COALESCE(NULLIF(trim(p_description), ''), 'Saldo Awal Akun Kas');

  -- 1) Catat jurnal OPENING_BALANCE berstatus APPROVED
  INSERT INTO public.expenses_and_transfers (
    tx_type,
    division_id,
    source_account_id,
    target_account_id,
    amount,
    description,
    status,
    requested_by,
    approved_by,
    approved_at
  )
  VALUES (
    'OPENING_BALANCE',
    v_account.division_id,
    NULL,
    p_account_id,
    p_amount,
    v_clean_description,
    'APPROVED',
    p_actor_id,
    p_actor_id,
    now()
  )
  RETURNING id INTO v_tx_id;

  -- 2) Tambahkan saldo akun kas
  UPDATE public.cash_accounts
  SET current_balance = v_new_balance
  WHERE id = p_account_id;

  -- 3) Catat ke audit_logs
  INSERT INTO public.audit_logs (
    actor_user_id,
    action,
    table_name,
    record_id,
    old_data,
    new_data,
    reason
  )
  VALUES (
    p_actor_id,
    'RECORD_OPENING_BALANCE',
    'cash_accounts',
    p_account_id,
    jsonb_build_object(
      'current_balance', v_account.current_balance,
      'wallet_group', v_account.wallet_group,
      'name', v_account.name
    ),
    jsonb_build_object(
      'current_balance', v_new_balance,
      'added_amount', p_amount,
      'transaction_id', v_tx_id,
      'tx_type', 'OPENING_BALANCE'
    ),
    v_clean_description
  );

  RETURN jsonb_build_object(
    'transaction_id', v_tx_id,
    'account_id', p_account_id,
    'previous_balance', v_account.current_balance,
    'added_amount', p_amount,
    'new_balance', v_new_balance
  );
END;
$$;

-- ============================================================================
-- AKTIFKAN RLS PADA SELURUH 13 TABEL
-- ============================================================================
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.divisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_waivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlement_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.danus_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.danus_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fines_and_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses_and_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- CABUT SELURUH AKSES PUBLIK (anon & authenticated) & BERIKAN KE service_role
-- ============================================================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO service_role;
