-- ============================================================================
-- SISTEM MANAJEMEN KEUANGAN ORGANISASI (PERIODE 7 BULAN)
-- Fase 5A: Pemasukan Eksternal, Kas Divisi per Divisi, Pembayaran Kas Multi-Periode,
--          Pemusatan Denda/Piutang Danus (QRIS + Traceability Sesi Danus),
--          Non-Refundable Prepayment pada Exit Settlement, & Pengeluaran 2 Anggota (0 Tx)
-- Idempoten: Aman dijalankan ulang di Supabase SQL Editor.
-- ============================================================================

-- ============================================================================
-- 1. KOLOM TARIF KAS_DIVISI PER DIVISI PADA TABEL DIVISIONS
-- ============================================================================
DO $$
DECLARE
  v_default_div_kas BIGINT := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'divisions'
      AND column_name = 'kas_divisi_nominal'
  ) THEN
    ALTER TABLE public.divisions
      ADD COLUMN kas_divisi_nominal BIGINT NOT NULL DEFAULT 0 CHECK (kas_divisi_nominal >= 0);

    -- Inisialisasi awal dari app_settings.kas_divisi_nominal jika sudah diatur sebelumnya
    SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 0)
    INTO v_default_div_kas
    FROM public.app_settings
    WHERE key = 'kas_divisi_nominal';

    IF v_default_div_kas > 0 THEN
      UPDATE public.divisions
      SET kas_divisi_nominal = v_default_div_kas;
    END IF;
  END IF;
END $$;

-- ============================================================================
-- 2. PEMBARUAN TABEL MEMBER_PAYMENTS (PROOF_IMAGE_PATH & METODE QRIS)
-- ============================================================================
ALTER TABLE public.member_payments
  ADD COLUMN IF NOT EXISTS proof_image_path TEXT;

-- Perbarui CHECK constraint payment_method agar mendukung CASH, TRANSFER, dan QRIS
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'member_payments'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%payment_method%'
  LOOP
    EXECUTE format('ALTER TABLE public.member_payments DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.member_payments
    ADD CONSTRAINT member_payments_payment_method_check
    CHECK (payment_method IN ('CASH', 'TRANSFER', 'QRIS'));
END $$;

-- ============================================================================
-- 3. PEMBARUAN TABEL FINES_AND_SETTLEMENTS (TRACEABILITY DANUS, METODE & AKUN KAS)
-- ============================================================================
ALTER TABLE public.fines_and_settlements
  ADD COLUMN IF NOT EXISTS danus_session_id UUID REFERENCES public.danus_sessions(id);

ALTER TABLE public.fines_and_settlements
  ADD COLUMN IF NOT EXISTS payment_method TEXT;

ALTER TABLE public.fines_and_settlements
  ADD COLUMN IF NOT EXISTS cash_account_id UUID REFERENCES public.cash_accounts(id);

DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'fines_and_settlements'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%payment_method%'
  LOOP
    EXECUTE format('ALTER TABLE public.fines_and_settlements DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.fines_and_settlements
    ADD CONSTRAINT fines_and_settlements_payment_method_check
    CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'QRIS', 'TRANSFER'));
END $$;

CREATE INDEX IF NOT EXISTS idx_fines_and_settlements_danus_session_id
  ON public.fines_and_settlements (danus_session_id);

-- Backfill danus_session_id dari danus_participants untuk tagihan Danus yang sudah ada
UPDATE public.fines_and_settlements fs
SET danus_session_id = dp.session_id
FROM public.danus_participants dp
WHERE fs.reference_id = dp.id
  AND fs.type IN ('DANUS_LATE', 'DANUS_DEBT')
  AND fs.danus_session_id IS NULL;

-- ============================================================================
-- 4. UNIQUE INDEX PADA MEMBER_WAIVERS AGAR ON CONFLICT DO NOTHING AMAN
-- ============================================================================
-- Bersihkan duplikat lama jika ada (pertahankan baris terbaru)
DELETE FROM public.member_waivers a
USING public.member_waivers b
WHERE a.member_id = b.member_id
  AND a.fee_type = b.fee_type
  AND a.effective_from_month = b.effective_from_month
  AND (
    a.created_at < b.created_at
    OR (a.created_at = b.created_at AND a.id < b.id)
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_member_waivers_member_fee_month
  ON public.member_waivers (member_id, fee_type, effective_from_month);

-- ============================================================================
-- 5. TABEL BARU: EXTERNAL_INCOMES (PEMASUKAN EKSTERNAL: DANA KAMPUS, SPONSOR, DONASI)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.external_incomes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'OTHER' CHECK (category IN ('CAMPUS_FUND', 'SPONSOR', 'DONATION', 'OTHER')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  income_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  receipt_image_path TEXT,
  division_id UUID REFERENCES public.divisions(id),
  target_account_id UUID REFERENCES public.cash_accounts(id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'VOIDED')),
  submitted_by UUID NOT NULL REFERENCES public.users(id),
  verified_by UUID REFERENCES public.users(id),
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_external_incomes_status_created
  ON public.external_incomes (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_external_incomes_division_id
  ON public.external_incomes (division_id);

CREATE INDEX IF NOT EXISTS idx_external_incomes_target_account
  ON public.external_incomes (target_account_id);

ALTER TABLE public.external_incomes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.external_incomes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.external_incomes TO service_role;

-- ============================================================================
-- 6. RPC ATOMIK: CATAT PEMASUKAN EKSTERNAL (INTI LANGSUNG APPROVED, DIVISI PENDING)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_external_income(
  p_source_name TEXT,
  p_category TEXT,
  p_amount BIGINT,
  p_income_date DATE,
  p_notes TEXT,
  p_receipt_image_path TEXT,
  p_target_account_id UUID,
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
  v_clean_source TEXT;
  v_clean_notes TEXT;
  v_clean_receipt TEXT;
  v_income_id UUID;
  v_new_balance BIGINT := NULL;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DIVISI aktif yang dapat mencatat pemasukan eksternal.';
  END IF;

  v_clean_source := trim(COALESCE(p_source_name, ''));
  IF length(v_clean_source) < 2 THEN
    RAISE EXCEPTION 'INVALID_SOURCE_NAME: Sumber dana wajib diisi minimal 2 karakter.';
  END IF;

  IF p_category NOT IN ('CAMPUS_FUND', 'SPONSOR', 'DONATION', 'OTHER') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: Kategori pemasukan eksternal tidak valid.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Nominal pemasukan eksternal harus lebih dari Rp 0.';
  END IF;

  IF p_income_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_DATE: Tanggal pemasukan wajib diisi.';
  END IF;

  v_clean_notes := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_clean_receipt := NULLIF(trim(COALESCE(p_receipt_image_path, '')), '');

  IF v_clean_receipt IS NULL THEN
    RAISE EXCEPTION 'RECEIPT_REQUIRED: Bukti transaksi / nota terkompresi (< 200 KB) wajib diunggah.';
  END IF;

  IF v_actor.role = 'INTI' THEN
    -- INTI: wajib pilih akun dompet aktif, langsung tambah current_balance & APPROVED
    IF p_target_account_id IS NULL THEN
      RAISE EXCEPTION 'TARGET_ACCOUNT_REQUIRED: Akun dompet tujuan wajib dipilih.';
    END IF;

    SELECT * INTO v_account
    FROM public.cash_accounts
    WHERE id = p_target_account_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_account.is_active THEN
      RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun dompet tujuan tidak ditemukan atau nonaktif.';
    END IF;

    v_new_balance := v_account.current_balance + p_amount;

    UPDATE public.cash_accounts
    SET current_balance = v_new_balance
    WHERE id = v_account.id;

    INSERT INTO public.external_incomes (
      source_name,
      category,
      amount,
      income_date,
      notes,
      receipt_image_path,
      division_id,
      target_account_id,
      status,
      submitted_by,
      verified_by,
      verified_at
    )
    VALUES (
      v_clean_source,
      p_category,
      p_amount,
      p_income_date,
      v_clean_notes,
      v_clean_receipt,
      v_account.division_id,
      v_account.id,
      'APPROVED',
      p_actor_id,
      p_actor_id,
      now()
    )
    RETURNING id INTO v_income_id;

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
      'RECORD_EXTERNAL_INCOME_INTI',
      'external_incomes',
      v_income_id,
      jsonb_build_object(
        'target_account_id', v_account.id,
        'previous_balance', v_account.current_balance
      ),
      jsonb_build_object(
        'source_name', v_clean_source,
        'category', p_category,
        'amount', p_amount,
        'income_date', p_income_date,
        'target_account_id', v_account.id,
        'new_balance', v_new_balance,
        'status', 'APPROVED'
      ),
      COALESCE(v_clean_notes, 'Pemasukan eksternal langsung oleh INTI: ' || v_clean_source)
    );

    RETURN jsonb_build_object(
      'income_id', v_income_id,
      'status', 'APPROVED',
      'amount', p_amount,
      'new_balance', v_new_balance
    );
  ELSE
    -- DIVISI: tidak langsung menambah saldo cash_accounts pusat, masuk antrean PENDING di /settlements
    IF v_actor.division_id IS NULL THEN
      RAISE EXCEPTION 'DIVISION_MISSING: Akun pengurus divisi tidak memiliki divisi terkait.';
    END IF;

    IF p_target_account_id IS NOT NULL THEN
      SELECT * INTO v_account
      FROM public.cash_accounts
      WHERE id = p_target_account_id;

      IF NOT FOUND OR NOT v_account.is_active OR v_account.wallet_group <> 'INTI_WALLET' THEN
        RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun tujuan usulan harus berupa akun INTI_WALLET aktif.';
      END IF;
    END IF;

    INSERT INTO public.external_incomes (
      source_name,
      category,
      amount,
      income_date,
      notes,
      receipt_image_path,
      division_id,
      target_account_id,
      status,
      submitted_by
    )
    VALUES (
      v_clean_source,
      p_category,
      p_amount,
      p_income_date,
      v_clean_notes,
      v_clean_receipt,
      v_actor.division_id,
      p_target_account_id,
      'PENDING',
      p_actor_id
    )
    RETURNING id INTO v_income_id;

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
      'SUBMIT_EXTERNAL_INCOME_DIVISI',
      'external_incomes',
      v_income_id,
      NULL,
      jsonb_build_object(
        'source_name', v_clean_source,
        'category', p_category,
        'amount', p_amount,
        'income_date', p_income_date,
        'division_id', v_actor.division_id,
        'target_account_id', p_target_account_id,
        'status', 'PENDING'
      ),
      COALESCE(v_clean_notes, 'Pengajuan pemasukan eksternal divisi: ' || v_clean_source)
    );

    RETURN jsonb_build_object(
      'income_id', v_income_id,
      'status', 'PENDING',
      'amount', p_amount,
      'new_balance', NULL
    );
  END IF;
END;
$$;

-- ============================================================================
-- 7. RPC ATOMIK: SETUJUI PEMASUKAN EKSTERNAL DIVISI (KHUSUS INTI DI /settlements)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_approve_external_income(
  p_income_id UUID,
  p_target_account_id UUID,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_income public.external_incomes%ROWTYPE;
  v_account public.cash_accounts%ROWTYPE;
  v_new_balance BIGINT;
BEGIN
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat menyetujui pemasukan eksternal.';
  END IF;

  SELECT * INTO v_income
  FROM public.external_incomes
  WHERE id = p_income_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INCOME_NOT_FOUND: Data pemasukan eksternal tidak ditemukan.';
  END IF;

  IF v_income.status <> 'PENDING' THEN
    RAISE EXCEPTION 'INCOME_NOT_PENDING: Pemasukan eksternal ini sudah berstatus %.', v_income.status;
  END IF;

  IF p_target_account_id IS NULL THEN
    RAISE EXCEPTION 'TARGET_ACCOUNT_REQUIRED: Akun dompet tujuan wajib dipilih.';
  END IF;

  SELECT * INTO v_account
  FROM public.cash_accounts
  WHERE id = p_target_account_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_account.is_active OR v_account.wallet_group <> 'INTI_WALLET' THEN
    RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun tujuan harus berupa akun INTI_WALLET yang aktif.';
  END IF;

  v_new_balance := v_account.current_balance + v_income.amount;

  UPDATE public.cash_accounts
  SET current_balance = v_new_balance
  WHERE id = v_account.id;

  UPDATE public.external_incomes
  SET target_account_id = v_account.id,
      status = 'APPROVED',
      verified_by = p_actor_id,
      verified_at = now()
  WHERE id = v_income.id;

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
    'APPROVE_EXTERNAL_INCOME',
    'external_incomes',
    v_income.id,
    jsonb_build_object(
      'status', 'PENDING',
      'target_previous_balance', v_account.current_balance
    ),
    jsonb_build_object(
      'status', 'APPROVED',
      'source_name', v_income.source_name,
      'amount', v_income.amount,
      'target_account_id', v_account.id,
      'target_new_balance', v_new_balance
    ),
    'Persetujuan pemasukan eksternal divisi: ' || v_income.source_name
  );

  RETURN jsonb_build_object(
    'income_id', v_income.id,
    'status', 'APPROVED',
    'amount', v_income.amount,
    'target_new_balance', v_new_balance
  );
END;
$$;

-- ============================================================================
-- 8. RPC ATOMIK: TOLAK PEMASUKAN EKSTERNAL DIVISI (KHUSUS INTI DI /settlements)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_reject_external_income(
  p_income_id UUID,
  p_rejection_reason TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_income public.external_incomes%ROWTYPE;
  v_reason TEXT;
  v_old_receipt_path TEXT;
BEGIN
  v_reason := trim(COALESCE(p_rejection_reason, ''));
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: Alasan penolakan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat menolak pemasukan eksternal.';
  END IF;

  SELECT * INTO v_income
  FROM public.external_incomes
  WHERE id = p_income_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INCOME_NOT_FOUND: Data pemasukan eksternal tidak ditemukan.';
  END IF;

  IF v_income.status <> 'PENDING' THEN
    RAISE EXCEPTION 'INCOME_NOT_PENDING: Pemasukan eksternal ini sudah berstatus %.', v_income.status;
  END IF;

  v_old_receipt_path := v_income.receipt_image_path;

  UPDATE public.external_incomes
  SET status = 'REJECTED',
      rejection_reason = v_reason,
      verified_by = p_actor_id,
      verified_at = now(),
      receipt_image_path = NULL
  WHERE id = v_income.id;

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
    'REJECT_EXTERNAL_INCOME',
    'external_incomes',
    v_income.id,
    jsonb_build_object(
      'status', 'PENDING',
      'amount', v_income.amount,
      'receipt_image_path', v_old_receipt_path
    ),
    jsonb_build_object(
      'status', 'REJECTED',
      'rejection_reason', v_reason
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'income_id', v_income.id,
    'status', 'REJECTED',
    'receipt_image_path', v_old_receipt_path
  );
END;
$$;

-- ============================================================================
-- 9. RPC ATOMIK: PEMBAYARAN KAS MULTI-PERIODE PENUH (TANPA CICILAN PARSIAL)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_multi_period_payment(
  p_member_id UUID,
  p_fee_type TEXT,
  p_period_months INT[],
  p_payment_method TEXT,
  p_cash_account_id UUID,
  p_proof_image_path TEXT DEFAULT NULL,
  p_is_historical BOOLEAN DEFAULT false,
  p_historical_status TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_member public.members%ROWTYPE;
  v_division public.divisions%ROWTYPE;
  v_account public.cash_accounts%ROWTYPE;
  v_period_months_cfg INT := 7;
  v_kas_pleno_default BIGINT := 0;
  v_kas_divisi_default BIGINT := 0;
  v_unique_months INT[];
  v_month INT;
  v_expected BIGINT;
  v_already_paid BIGINT;
  v_due_amount BIGINT;
  v_total_amount BIGINT := 0;
  v_status TEXT;
  v_clean_proof TEXT;
  v_new_balance BIGINT := NULL;
  v_payment_id UUID;
  v_payment_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  IF p_fee_type NOT IN ('KAS_PLENO', 'KAS_DIVISI') THEN
    RAISE EXCEPTION 'INVALID_FEE_TYPE: Pembayaran multi-periode hanya untuk KAS_PLENO atau KAS_DIVISI.';
  END IF;

  IF p_payment_method NOT IN ('CASH', 'TRANSFER', 'QRIS') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Metode pembayaran harus CASH, TRANSFER, atau QRIS.';
  END IF;

  IF p_period_months IS NULL OR array_length(p_period_months, 1) IS NULL THEN
    RAISE EXCEPTION 'EMPTY_PERIODS: Pilih minimal 1 periode yang belum lunas.';
  END IF;

  SELECT array_agg(DISTINCT m ORDER BY m)
  INTO v_unique_months
  FROM unnest(p_period_months) AS m
  WHERE m IS NOT NULL;

  IF v_unique_months IS NULL OR array_length(v_unique_months, 1) IS NULL THEN
    RAISE EXCEPTION 'EMPTY_PERIODS: Daftar periode tidak valid.';
  END IF;

  -- Baca konfigurasi periode & nominal default
  SELECT COALESCE(NULLIF(trim(value), '')::INT, 7)
  INTO v_period_months_cfg
  FROM public.app_settings WHERE key = 'period_months';

  IF v_period_months_cfg IS NULL OR v_period_months_cfg < 1 THEN
    v_period_months_cfg := 7;
  END IF;

  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 0)
  INTO v_kas_pleno_default
  FROM public.app_settings WHERE key = 'kas_pleno_nominal';

  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 0)
  INTO v_kas_divisi_default
  FROM public.app_settings WHERE key = 'kas_divisi_nominal';

  -- Validasi aktor
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DIVISI aktif yang dapat mencatat pembayaran kas.';
  END IF;

  -- Kunci baris anggota
  SELECT * INTO v_member
  FROM public.members
  WHERE id = p_member_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: Anggota tidak ditemukan.';
  END IF;

  IF v_member.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'MEMBER_EXITED: Anggota nonaktif/keluar tidak dapat dicatat pembayaran kas rutin baru.';
  END IF;

  IF v_actor.role = 'DIVISI' AND v_member.division_id <> v_actor.division_id THEN
    RAISE EXCEPTION 'FORBIDDEN_DIVISION: Pengurus divisi hanya dapat mencatat pembayaran anggota divisinya sendiri.';
  END IF;

  SELECT * INTO v_division
  FROM public.divisions
  WHERE id = v_member.division_id;

  v_clean_proof := NULLIF(trim(COALESCE(p_proof_image_path, '')), '');

  -- Validasi setiap periode & hitung total nominal terkunci (tanpa cicilan parsial)
  FOREACH v_month IN ARRAY v_unique_months LOOP
    IF v_month < 1 OR v_month > v_period_months_cfg THEN
      RAISE EXCEPTION 'INVALID_PERIOD_MONTH: Periode bulan % di luar rentang 1..%.', v_month, v_period_months_cfg;
    END IF;

    SELECT COALESCE(
      (
        SELECT mw.reduced_amount
        FROM public.member_waivers mw
        WHERE mw.member_id = p_member_id
          AND mw.fee_type = p_fee_type
          AND mw.effective_from_month <= v_month
        ORDER BY mw.effective_from_month DESC, mw.created_at DESC
        LIMIT 1
      ),
      CASE
        WHEN p_fee_type = 'KAS_PLENO' THEN v_kas_pleno_default
        ELSE COALESCE(v_division.kas_divisi_nominal, v_kas_divisi_default)
      END
    ) INTO v_expected;

    IF v_expected <= 0 THEN
      RAISE EXCEPTION 'ZERO_TARIFF: Tarif % pada bulan % adalah Rp 0 (bebas iuran atau belum diatur).', p_fee_type, v_month;
    END IF;

    SELECT COALESCE(SUM(mp.amount), 0)
    INTO v_already_paid
    FROM public.member_payments mp
    WHERE mp.member_id = p_member_id
      AND mp.fee_type = p_fee_type
      AND mp.period_month = v_month
      AND mp.status <> 'VOIDED';

    IF v_already_paid >= v_expected THEN
      RAISE EXCEPTION 'PERIOD_ALREADY_PAID: Periode bulan % untuk % sudah berstatus PAID.', v_month, p_fee_type;
    END IF;

    v_due_amount := v_expected - v_already_paid;
    v_total_amount := v_total_amount + v_due_amount;
  END LOOP;

  IF v_total_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Total nominal pembayaran harus lebih dari Rp 0.';
  END IF;

  -- Tentukan status & mutasi saldo akun kas
  IF COALESCE(p_is_historical, false) = true THEN
    v_status := COALESCE(NULLIF(trim(p_historical_status), ''), 'VERIFIED_INTI');
    IF v_status NOT IN ('VERIFIED_INTI', 'COLLECTED_DIVISI') THEN
      RAISE EXCEPTION 'INVALID_HISTORICAL_STATUS: Status historis harus VERIFIED_INTI atau COLLECTED_DIVISI.';
    END IF;

    IF v_actor.role = 'DIVISI' AND v_status = 'VERIFIED_INTI' THEN
      RAISE EXCEPTION 'FORBIDDEN_HISTORICAL_STATUS: Pengurus divisi hanya dapat mencatat data historis berstatus COLLECTED_DIVISI.';
    END IF;

    IF p_cash_account_id IS NOT NULL THEN
      SELECT * INTO v_account
      FROM public.cash_accounts
      WHERE id = p_cash_account_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: Akun kas tidak ditemukan.';
      END IF;
    END IF;
  ELSE
    IF p_cash_account_id IS NULL THEN
      RAISE EXCEPTION 'ACCOUNT_REQUIRED: Akun kas tujuan wajib dipilih untuk transaksi non-historis.';
    END IF;

    SELECT * INTO v_account
    FROM public.cash_accounts
    WHERE id = p_cash_account_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_account.is_active THEN
      RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: Akun kas tidak ditemukan atau nonaktif.';
    END IF;

    IF v_account.wallet_group = 'DIVISI_WALLET' THEN
      IF v_account.division_id IS DISTINCT FROM v_member.division_id THEN
        RAISE EXCEPTION 'ACCOUNT_DIVISION_MISMATCH: Akun kas divisi harus milik divisi yang sama dengan anggota.';
      END IF;
      v_status := 'COLLECTED_DIVISI';
    ELSIF v_account.wallet_group = 'INTI_WALLET' THEN
      IF v_actor.role <> 'INTI' THEN
        RAISE EXCEPTION 'FORBIDDEN_INTI_WALLET: Hanya pengurus INTI yang dapat mencatat pembayaran langsung ke INTI_WALLET.';
      END IF;
      v_status := 'VERIFIED_INTI';
    ELSE
      RAISE EXCEPTION 'INVALID_WALLET_GROUP: Pembayaran anggota tidak boleh masuk ke DANUS_WALLET.';
    END IF;

    v_new_balance := v_account.current_balance + v_total_amount;

    UPDATE public.cash_accounts
    SET current_balance = v_new_balance
    WHERE id = v_account.id;
  END IF;

  -- Simpan N baris terpisah di member_payments (1 baris per periode, mereferensikan proof_image_path yang sama)
  FOREACH v_month IN ARRAY v_unique_months LOOP
    SELECT COALESCE(
      (
        SELECT mw.reduced_amount
        FROM public.member_waivers mw
        WHERE mw.member_id = p_member_id
          AND mw.fee_type = p_fee_type
          AND mw.effective_from_month <= v_month
        ORDER BY mw.effective_from_month DESC, mw.created_at DESC
        LIMIT 1
      ),
      CASE
        WHEN p_fee_type = 'KAS_PLENO' THEN v_kas_pleno_default
        ELSE COALESCE(v_division.kas_divisi_nominal, v_kas_divisi_default)
      END
    ) INTO v_expected;

    SELECT COALESCE(SUM(mp.amount), 0)
    INTO v_already_paid
    FROM public.member_payments mp
    WHERE mp.member_id = p_member_id
      AND mp.fee_type = p_fee_type
      AND mp.period_month = v_month
      AND mp.status <> 'VOIDED';

    v_due_amount := v_expected - v_already_paid;

    INSERT INTO public.member_payments (
      member_id,
      fee_type,
      period_month,
      amount,
      payment_method,
      cash_account_id,
      proof_image_path,
      status,
      settlement_batch_id,
      is_historical,
      recorded_by
    )
    VALUES (
      p_member_id,
      p_fee_type,
      v_month,
      v_due_amount,
      p_payment_method,
      p_cash_account_id,
      v_clean_proof,
      v_status,
      NULL,
      COALESCE(p_is_historical, false),
      p_actor_id
    )
    RETURNING id INTO v_payment_id;

    v_payment_ids := array_append(v_payment_ids, v_payment_id);
  END LOOP;

  -- Catat 1 jejak audit untuk seluruh transaksi multi-periode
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
    CASE
      WHEN COALESCE(p_is_historical, false) THEN 'RECORD_MULTI_PERIOD_HISTORICAL_PAYMENT'
      WHEN v_status = 'VERIFIED_INTI' THEN 'RECORD_MULTI_PERIOD_DIRECT_INTI_PAYMENT'
      ELSE 'RECORD_MULTI_PERIOD_MEMBER_PAYMENT'
    END,
    'member_payments',
    v_payment_ids[1],
    CASE
      WHEN NOT COALESCE(p_is_historical, false) THEN jsonb_build_object(
        'cash_account_id', v_account.id,
        'previous_balance', v_account.current_balance
      )
      ELSE NULL
    END,
    jsonb_build_object(
      'member_id', p_member_id,
      'member_name', v_member.full_name,
      'fee_type', p_fee_type,
      'period_months', v_unique_months,
      'payment_ids', v_payment_ids,
      'period_count', array_length(v_unique_months, 1),
      'total_amount', v_total_amount,
      'payment_method', p_payment_method,
      'cash_account_id', p_cash_account_id,
      'proof_image_path', v_clean_proof,
      'status', v_status,
      'is_historical', COALESCE(p_is_historical, false),
      'new_account_balance', v_new_balance
    ),
    format('Pembayaran %s multi-periode (%s bulan)', p_fee_type, array_length(v_unique_months, 1))
  );

  RETURN jsonb_build_object(
    'payment_ids', v_payment_ids,
    'period_months', v_unique_months,
    'period_count', array_length(v_unique_months, 1),
    'total_amount', v_total_amount,
    'status', v_status,
    'new_account_balance', v_new_balance
  );
END;
$$;

-- ============================================================================
-- 10. PERBARUI RPC RECORD MEMBER PAYMENT (DUKUNG QRIS & SIMPAN METODE/AKUN DI FINES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_member_payment(
  p_member_id UUID,
  p_fee_type TEXT,
  p_period_month INT,
  p_amount BIGINT,
  p_payment_method TEXT,
  p_cash_account_id UUID,
  p_is_historical BOOLEAN DEFAULT false,
  p_historical_status TEXT DEFAULT NULL,
  p_fine_id UUID DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_member public.members%ROWTYPE;
  v_account public.cash_accounts%ROWTYPE;
  v_fine public.fines_and_settlements%ROWTYPE;
  v_period_months INT := 7;
  v_status TEXT;
  v_clean_period_month INT;
  v_payment_id UUID;
  v_new_balance BIGINT := NULL;
  v_fine_remaining BIGINT;
  v_new_fine_paid BIGINT;
  v_new_fine_status TEXT;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Nominal pembayaran harus lebih dari Rp 0.';
  END IF;

  IF p_fee_type NOT IN ('KAS_PLENO', 'KAS_DIVISI', 'SERAGAM', 'FINE', 'EXIT_SETTLEMENT') THEN
    RAISE EXCEPTION 'INVALID_FEE_TYPE: Jenis iuran tidak valid.';
  END IF;

  IF p_payment_method NOT IN ('CASH', 'TRANSFER', 'QRIS') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Metode pembayaran harus CASH, TRANSFER, atau QRIS.';
  END IF;

  SELECT COALESCE(NULLIF(trim(value), '')::INT, 7)
  INTO v_period_months
  FROM public.app_settings
  WHERE key = 'period_months';

  IF v_period_months IS NULL OR v_period_months < 1 THEN
    v_period_months := 7;
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DIVISI aktif yang dapat mencatat pembayaran.';
  END IF;

  SELECT * INTO v_member
  FROM public.members
  WHERE id = p_member_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: Anggota tidak ditemukan.';
  END IF;

  IF v_actor.role = 'DIVISI' AND v_member.division_id <> v_actor.division_id THEN
    RAISE EXCEPTION 'FORBIDDEN_DIVISION: Pengurus divisi hanya dapat mencatat pembayaran anggota divisinya sendiri.';
  END IF;

  IF v_member.status = 'EXITED' AND p_fee_type IN ('KAS_PLENO', 'KAS_DIVISI', 'SERAGAM') THEN
    RAISE EXCEPTION 'MEMBER_EXITED: Anggota berstatus EXITED tidak boleh diberi tagihan rutin baru. Gunakan pelunasan EXIT_SETTLEMENT.';
  END IF;

  IF p_fee_type IN ('KAS_PLENO', 'KAS_DIVISI') THEN
    IF p_period_month IS NULL OR p_period_month < 1 OR p_period_month > v_period_months THEN
      RAISE EXCEPTION 'INVALID_PERIOD_MONTH: Bulan periode wajib antara 1 sampai %.', v_period_months;
    END IF;
    v_clean_period_month := p_period_month;
  ELSE
    v_clean_period_month := NULL;
  END IF;

  IF p_fee_type IN ('FINE', 'EXIT_SETTLEMENT') THEN
    IF p_fine_id IS NOT NULL THEN
      SELECT * INTO v_fine
      FROM public.fines_and_settlements
      WHERE id = p_fine_id
        AND member_id = p_member_id
      FOR UPDATE;
    ELSIF p_fee_type = 'EXIT_SETTLEMENT' THEN
      SELECT * INTO v_fine
      FROM public.fines_and_settlements
      WHERE member_id = p_member_id
        AND type = 'EXIT_SETTLEMENT'
        AND status IN ('UNPAID', 'PARTIAL')
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    ELSE
      SELECT * INTO v_fine
      FROM public.fines_and_settlements
      WHERE member_id = p_member_id
        AND type IN ('DANUS_LATE', 'DANUS_DEBT', 'MANUAL_FINE')
        AND status IN ('UNPAID', 'PARTIAL')
      ORDER BY created_at ASC
      LIMIT 1
      FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SETTLEMENT_OR_FINE_NOT_FOUND: Tidak ditemukan tagihan % yang berstatus UNPAID atau PARTIAL untuk anggota ini.', p_fee_type;
    END IF;

    IF v_fine.status NOT IN ('UNPAID', 'PARTIAL') THEN
      RAISE EXCEPTION 'SETTLEMENT_ALREADY_CLOSED: Tagihan ini sudah berstatus %.', v_fine.status;
    END IF;

    IF p_fee_type = 'EXIT_SETTLEMENT' AND v_fine.type <> 'EXIT_SETTLEMENT' THEN
      RAISE EXCEPTION 'INVALID_FINE_TYPE: Target tagihan bukan bertipe EXIT_SETTLEMENT.';
    END IF;

    IF p_fee_type = 'FINE' AND v_fine.type = 'EXIT_SETTLEMENT' THEN
      RAISE EXCEPTION 'INVALID_FINE_TYPE: Gunakan jenis EXIT_SETTLEMENT untuk melunasi tagihan keluar.';
    END IF;

    v_fine_remaining := v_fine.adjusted_amount - v_fine.paid_amount;
    IF p_amount > v_fine_remaining THEN
      RAISE EXCEPTION 'OVERPAYMENT: Nominal melebihi sisa tagihan (%).', v_fine_remaining;
    END IF;

    v_new_fine_paid := v_fine.paid_amount + p_amount;
    IF v_new_fine_paid >= v_fine.adjusted_amount THEN
      v_new_fine_status := 'PAID';
    ELSE
      v_new_fine_status := 'PARTIAL';
    END IF;

    UPDATE public.fines_and_settlements
    SET paid_amount = v_new_fine_paid,
        status = v_new_fine_status,
        payment_method = p_payment_method,
        cash_account_id = p_cash_account_id
    WHERE id = v_fine.id;
  END IF;

  IF COALESCE(p_is_historical, false) = true THEN
    v_status := COALESCE(NULLIF(trim(p_historical_status), ''), 'VERIFIED_INTI');
    IF v_status NOT IN ('VERIFIED_INTI', 'COLLECTED_DIVISI') THEN
      RAISE EXCEPTION 'INVALID_HISTORICAL_STATUS: Status historis harus VERIFIED_INTI atau COLLECTED_DIVISI.';
    END IF;

    IF v_actor.role = 'DIVISI' AND v_status = 'VERIFIED_INTI' THEN
      RAISE EXCEPTION 'FORBIDDEN_HISTORICAL_STATUS: Pengurus divisi hanya dapat mencatat data historis berstatus COLLECTED_DIVISI.';
    END IF;

    IF p_cash_account_id IS NOT NULL THEN
      SELECT * INTO v_account
      FROM public.cash_accounts
      WHERE id = p_cash_account_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: Akun kas tidak ditemukan.';
      END IF;
    END IF;
  ELSE
    IF p_cash_account_id IS NULL THEN
      RAISE EXCEPTION 'ACCOUNT_REQUIRED: Akun kas tujuan wajib dipilih untuk transaksi non-historis.';
    END IF;

    SELECT * INTO v_account
    FROM public.cash_accounts
    WHERE id = p_cash_account_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: Akun kas tidak ditemukan.';
    END IF;

    IF NOT v_account.is_active THEN
      RAISE EXCEPTION 'ACCOUNT_INACTIVE: Akun kas sudah nonaktif.';
    END IF;

    IF v_account.wallet_group = 'DIVISI_WALLET' THEN
      IF v_account.division_id IS DISTINCT FROM v_member.division_id THEN
        RAISE EXCEPTION 'ACCOUNT_DIVISION_MISMATCH: Akun kas divisi harus milik divisi yang sama dengan anggota.';
      END IF;
      v_status := 'COLLECTED_DIVISI';
    ELSIF v_account.wallet_group = 'INTI_WALLET' THEN
      IF v_actor.role <> 'INTI' THEN
        RAISE EXCEPTION 'FORBIDDEN_INTI_WALLET: Hanya pengurus INTI yang dapat mencatat pembayaran langsung ke INTI_WALLET.';
      END IF;
      v_status := 'VERIFIED_INTI';
    ELSE
      RAISE EXCEPTION 'INVALID_WALLET_GROUP: Pembayaran anggota tidak boleh masuk ke DANUS_WALLET.';
    END IF;

    v_new_balance := v_account.current_balance + p_amount;

    UPDATE public.cash_accounts
    SET current_balance = v_new_balance
    WHERE id = v_account.id;
  END IF;

  INSERT INTO public.member_payments (
    member_id,
    fee_type,
    period_month,
    amount,
    payment_method,
    cash_account_id,
    status,
    settlement_batch_id,
    is_historical,
    recorded_by
  )
  VALUES (
    p_member_id,
    p_fee_type,
    v_clean_period_month,
    p_amount,
    p_payment_method,
    p_cash_account_id,
    v_status,
    NULL,
    COALESCE(p_is_historical, false),
    p_actor_id
  )
  RETURNING id INTO v_payment_id;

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
    CASE
      WHEN COALESCE(p_is_historical, false) THEN 'RECORD_HISTORICAL_PAYMENT'
      WHEN v_status = 'VERIFIED_INTI' THEN 'RECORD_DIRECT_INTI_PAYMENT'
      ELSE 'RECORD_MEMBER_PAYMENT'
    END,
    'member_payments',
    v_payment_id,
    CASE
      WHEN NOT COALESCE(p_is_historical, false) THEN jsonb_build_object(
        'cash_account_id', v_account.id,
        'previous_balance', v_account.current_balance
      )
      ELSE NULL
    END,
    jsonb_build_object(
      'member_id', p_member_id,
      'member_name', v_member.full_name,
      'fee_type', p_fee_type,
      'period_month', v_clean_period_month,
      'amount', p_amount,
      'payment_method', p_payment_method,
      'cash_account_id', p_cash_account_id,
      'status', v_status,
      'is_historical', COALESCE(p_is_historical, false),
      'new_account_balance', v_new_balance,
      'fine_id', CASE WHEN p_fee_type IN ('FINE', 'EXIT_SETTLEMENT') THEN v_fine.id ELSE NULL END
    ),
    CASE
      WHEN COALESCE(p_is_historical, false) THEN 'Migrasi data pembayaran historis anggota'
      ELSE 'Pencatatan pembayaran iuran/tagihan anggota'
    END
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'status', v_status,
    'amount', p_amount,
    'new_account_balance', v_new_balance,
    'fine_id', CASE WHEN p_fee_type IN ('FINE', 'EXIT_SETTLEMENT') THEN v_fine.id ELSE NULL END
  );
END;
$$;

-- ============================================================================
-- 11. PERBARUI RPC DANUS AGAR MENGISI DANUS_SESSION_ID PADA FINES_AND_SETTLEMENTS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_danus_participant(
  p_participant_id UUID,
  p_pickup_status TEXT DEFAULT NULL,
  p_record_payment BOOLEAN DEFAULT false,
  p_danus_account_id UUID DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_participant public.danus_participants%ROWTYPE;
  v_session public.danus_sessions%ROWTYPE;
  v_danus_account public.cash_accounts%ROWTYPE;
  v_next_pickup TEXT;
  v_next_payment_status TEXT;
  v_next_amount_paid BIGINT;
  v_next_fine_generated BOOLEAN;
  v_new_balance BIGINT := NULL;
  v_generated_fine_id UUID := NULL;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('DANUS', 'INTI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus DANUS atau INTI aktif yang dapat memperbarui peserta Danus.';
  END IF;

  IF p_pickup_status IS NULL AND NOT COALESCE(p_record_payment, false) THEN
    RAISE EXCEPTION 'NO_ACTION_SPECIFIED: Pilih perubahan status pengambilan atau pencatatan pembayaran.';
  END IF;

  IF p_pickup_status IS NOT NULL AND p_pickup_status NOT IN ('PENDING', 'TAKEN', 'FORFEITED') THEN
    RAISE EXCEPTION 'INVALID_PICKUP_STATUS: Status pengambilan harus PENDING, TAKEN, atau FORFEITED.';
  END IF;

  SELECT * INTO v_participant
  FROM public.danus_participants
  WHERE id = p_participant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARTICIPANT_NOT_FOUND: Data peserta Danus tidak ditemukan.';
  END IF;

  SELECT * INTO v_session
  FROM public.danus_sessions
  WHERE id = v_participant.session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND: Sesi Danus tidak ditemukan.';
  END IF;

  IF v_session.status <> 'OPEN' THEN
    RAISE EXCEPTION 'SESSION_CLOSED: Sesi Danus sudah ditutup dan tidak dapat diubah lagi.';
  END IF;

  v_next_pickup := COALESCE(p_pickup_status, v_participant.pickup_status);
  v_next_payment_status := v_participant.payment_status;
  v_next_amount_paid := v_participant.amount_paid;
  v_next_fine_generated := v_participant.fine_generated;

  IF COALESCE(p_record_payment, false) THEN
    IF v_participant.payment_status <> 'UNPAID' THEN
      RAISE EXCEPTION 'ALREADY_PAID: Pembayaran peserta ini sudah berstatus %.', v_participant.payment_status;
    END IF;

    IF p_danus_account_id IS NULL THEN
      RAISE EXCEPTION 'DANUS_ACCOUNT_REQUIRED: Akun tujuan DANUS_WALLET wajib dipilih.';
    END IF;

    SELECT * INTO v_danus_account
    FROM public.cash_accounts
    WHERE id = p_danus_account_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_danus_account.is_active OR v_danus_account.wallet_group <> 'DANUS_WALLET' THEN
      RAISE EXCEPTION 'INVALID_DANUS_ACCOUNT: Akun tujuan harus berupa akun DANUS_WALLET yang aktif.';
    END IF;

    v_new_balance := v_danus_account.current_balance + v_session.unit_price;
    UPDATE public.cash_accounts
    SET current_balance = v_new_balance
    WHERE id = v_danus_account.id;

    v_next_amount_paid := v_session.unit_price;

    IF now() <= v_session.cutoff_at THEN
      v_next_payment_status := 'PAID_ON_TIME';
    ELSE
      v_next_payment_status := 'PAID_LATE';
      IF NOT v_participant.fine_generated AND v_session.late_fine_amount > 0 THEN
        INSERT INTO public.fines_and_settlements (
          member_id,
          type,
          reference_id,
          danus_session_id,
          original_amount,
          adjusted_amount,
          paid_amount,
          status,
          notes,
          created_by
        )
        VALUES (
          v_participant.member_id,
          'DANUS_LATE',
          v_participant.id,
          v_session.id,
          v_session.late_fine_amount,
          v_session.late_fine_amount,
          0,
          'UNPAID',
          'Denda keterlambatan Danus sesi "' || v_session.title || '" (bayar melewati cutoff WIB)',
          p_actor_id
        )
        RETURNING id INTO v_generated_fine_id;

        v_next_fine_generated := true;
      END IF;
    END IF;
  END IF;

  UPDATE public.danus_participants
  SET pickup_status = v_next_pickup,
      payment_status = v_next_payment_status,
      amount_paid = v_next_amount_paid,
      fine_generated = v_next_fine_generated
  WHERE id = v_participant.id;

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
    CASE
      WHEN COALESCE(p_record_payment, false) THEN 'RECORD_DANUS_PAYMENT'
      ELSE 'UPDATE_DANUS_PICKUP'
    END,
    'danus_participants',
    v_participant.id,
    jsonb_build_object(
      'pickup_status', v_participant.pickup_status,
      'payment_status', v_participant.payment_status,
      'amount_paid', v_participant.amount_paid,
      'fine_generated', v_participant.fine_generated
    ),
    jsonb_build_object(
      'session_id', v_session.id,
      'member_id', v_participant.member_id,
      'pickup_status', v_next_pickup,
      'payment_status', v_next_payment_status,
      'amount_paid', v_next_amount_paid,
      'fine_generated', v_next_fine_generated,
      'generated_fine_id', v_generated_fine_id,
      'danus_account_id', CASE WHEN COALESCE(p_record_payment, false) THEN v_danus_account.id ELSE NULL END,
      'danus_account_new_balance', v_new_balance
    ),
    CASE
      WHEN COALESCE(p_record_payment, false) THEN 'Pencatatan pembayaran paket Danus (' || v_next_payment_status || ')'
      ELSE 'Perubahan status pengambilan paket Danus ke ' || v_next_pickup
    END
  );

  RETURN jsonb_build_object(
    'participant_id', v_participant.id,
    'pickup_status', v_next_pickup,
    'payment_status', v_next_payment_status,
    'amount_paid', v_next_amount_paid,
    'fine_generated', v_next_fine_generated,
    'generated_fine_id', v_generated_fine_id,
    'danus_account_new_balance', v_new_balance
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_close_danus_session(
  p_session_id UUID,
  p_danus_account_id UUID,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_session public.danus_sessions%ROWTYPE;
  v_danus_account public.cash_accounts%ROWTYPE;
  v_capital_account public.cash_accounts%ROWTYPE;
  v_participant RECORD;
  v_is_past_cutoff BOOLEAN;
  v_debt_count INT := 0;
  v_late_fine_count INT := 0;
  v_total_gross_revenue BIGINT := 0;
  v_capital_reimbursed BIGINT := 0;
  v_capital_shortfall BIGINT := 0;
  v_shortfall_tx_id UUID := NULL;
  v_new_danus_balance BIGINT := NULL;
  v_new_capital_balance BIGINT := NULL;
BEGIN
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('DANUS', 'INTI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus DANUS atau INTI aktif yang dapat menutup sesi Danus.';
  END IF;

  SELECT * INTO v_session
  FROM public.danus_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND: Sesi Danus tidak ditemukan.';
  END IF;

  IF v_session.status <> 'OPEN' THEN
    RAISE EXCEPTION 'SESSION_ALREADY_CLOSED: Sesi Danus ini sudah berstatus CLOSED.';
  END IF;

  v_is_past_cutoff := (now() > v_session.cutoff_at);

  FOR v_participant IN
    SELECT *
    FROM public.danus_participants
    WHERE session_id = p_session_id
    ORDER BY id
    FOR UPDATE
  LOOP
    IF v_participant.payment_status = 'UNPAID' THEN
      IF v_session.unit_price > 0 THEN
        INSERT INTO public.fines_and_settlements (
          member_id,
          type,
          reference_id,
          danus_session_id,
          original_amount,
          adjusted_amount,
          paid_amount,
          status,
          notes,
          created_by
        )
        VALUES (
          v_participant.member_id,
          'DANUS_DEBT',
          v_participant.id,
          v_session.id,
          v_session.unit_price,
          v_session.unit_price,
          0,
          'UNPAID',
          'Piutang paket Danus sesi "' || v_session.title || '" (belum dibayar saat sesi ditutup)',
          p_actor_id
        );
      END IF;

      IF v_is_past_cutoff AND NOT v_participant.fine_generated AND v_session.late_fine_amount > 0 THEN
        INSERT INTO public.fines_and_settlements (
          member_id,
          type,
          reference_id,
          danus_session_id,
          original_amount,
          adjusted_amount,
          paid_amount,
          status,
          notes,
          created_by
        )
        VALUES (
          v_participant.member_id,
          'DANUS_LATE',
          v_participant.id,
          v_session.id,
          v_session.late_fine_amount,
          v_session.late_fine_amount,
          0,
          'UNPAID',
          'Denda keterlambatan Danus sesi "' || v_session.title || '" (otomatis saat tutup sesi lewat cutoff WIB)',
          p_actor_id
        );

        UPDATE public.danus_participants
        SET payment_status = 'DEBT',
            fine_generated = true
        WHERE id = v_participant.id;

        v_late_fine_count := v_late_fine_count + 1;
      ELSE
        UPDATE public.danus_participants
        SET payment_status = 'DEBT'
        WHERE id = v_participant.id;
      END IF;

      v_debt_count := v_debt_count + 1;
    END IF;
  END LOOP;

  SELECT COALESCE(SUM(amount_paid), 0)
  INTO v_total_gross_revenue
  FROM public.danus_participants
  WHERE session_id = p_session_id;

  v_capital_reimbursed := LEAST(v_total_gross_revenue, v_session.capital_amount);
  v_capital_shortfall := GREATEST(v_session.capital_amount - v_total_gross_revenue, 0);

  IF v_capital_reimbursed > 0 THEN
    IF p_danus_account_id IS NULL THEN
      RAISE EXCEPTION 'DANUS_ACCOUNT_REQUIRED: Akun DANUS_WALLET wajib dipilih untuk pengembalian modal.';
    END IF;

    IF v_session.capital_source = 'INTI_CASH' THEN
      IF v_session.capital_account_id IS NULL THEN
        RAISE EXCEPTION 'CAPITAL_ACCOUNT_MISSING: Sesi bermodal Kas Inti tidak memiliki referensi akun modal.';
      END IF;

      IF p_danus_account_id = v_session.capital_account_id THEN
        RAISE EXCEPTION 'SAME_ACCOUNT: Akun DANUS_WALLET dan akun modal INTI_WALLET tidak boleh sama.';
      END IF;

      IF p_danus_account_id < v_session.capital_account_id THEN
        SELECT * INTO v_danus_account FROM public.cash_accounts WHERE id = p_danus_account_id FOR UPDATE;
        SELECT * INTO v_capital_account FROM public.cash_accounts WHERE id = v_session.capital_account_id FOR UPDATE;
      ELSE
        SELECT * INTO v_capital_account FROM public.cash_accounts WHERE id = v_session.capital_account_id FOR UPDATE;
        SELECT * INTO v_danus_account FROM public.cash_accounts WHERE id = p_danus_account_id FOR UPDATE;
      END IF;

      IF v_danus_account.id IS NULL OR NOT v_danus_account.is_active OR v_danus_account.wallet_group <> 'DANUS_WALLET' THEN
        RAISE EXCEPTION 'INVALID_DANUS_ACCOUNT: Akun sumber harus berupa akun DANUS_WALLET yang aktif.';
      END IF;

      IF v_capital_account.id IS NULL OR NOT v_capital_account.is_active OR v_capital_account.wallet_group <> 'INTI_WALLET' THEN
        RAISE EXCEPTION 'INVALID_CAPITAL_ACCOUNT: Akun modal INTI_WALLET asal tidak ditemukan atau nonaktif.';
      END IF;

      IF v_danus_account.current_balance < v_capital_reimbursed THEN
        RAISE EXCEPTION 'INSUFFICIENT_DANUS_BALANCE: Saldo akun "%" (%) tidak mencukupi untuk mengembalikan modal sebesar %.',
          v_danus_account.name, v_danus_account.current_balance, v_capital_reimbursed;
      END IF;

      v_new_danus_balance := v_danus_account.current_balance - v_capital_reimbursed;
      v_new_capital_balance := v_capital_account.current_balance + v_capital_reimbursed;

      UPDATE public.cash_accounts SET current_balance = v_new_danus_balance WHERE id = v_danus_account.id;
      UPDATE public.cash_accounts SET current_balance = v_new_capital_balance WHERE id = v_capital_account.id;
    ELSE
      SELECT * INTO v_danus_account
      FROM public.cash_accounts
      WHERE id = p_danus_account_id
      FOR UPDATE;

      IF v_danus_account.id IS NULL OR NOT v_danus_account.is_active OR v_danus_account.wallet_group <> 'DANUS_WALLET' THEN
        RAISE EXCEPTION 'INVALID_DANUS_ACCOUNT: Akun sumber harus berupa akun DANUS_WALLET yang aktif.';
      END IF;

      IF v_danus_account.current_balance < v_capital_reimbursed THEN
        RAISE EXCEPTION 'INSUFFICIENT_DANUS_BALANCE: Saldo akun "%" (%) tidak mencukupi untuk reimburse modal pribadi sebesar %.',
          v_danus_account.name, v_danus_account.current_balance, v_capital_reimbursed;
      END IF;

      v_new_danus_balance := v_danus_account.current_balance - v_capital_reimbursed;
      UPDATE public.cash_accounts SET current_balance = v_new_danus_balance WHERE id = v_danus_account.id;
    END IF;
  END IF;

  IF v_capital_shortfall > 0 THEN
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
      'DANUS_CAPITAL_SHORTFALL',
      NULL,
      v_session.capital_account_id,
      NULL,
      v_capital_shortfall,
      format(
        'Selisih kurang modal Danus "%s" (Sumber: %s%s | Modal: %s, Omzet: %s)',
        v_session.title,
        v_session.capital_source,
        CASE
          WHEN v_session.capital_source = 'PERSONAL_ADVANCE'
            THEN ' - ' || COALESCE(v_session.capital_owner_name, '-')
          ELSE ''
        END,
        v_session.capital_amount,
        v_total_gross_revenue
      ),
      'APPROVED',
      p_actor_id,
      p_actor_id,
      now()
    )
    RETURNING id INTO v_shortfall_tx_id;
  END IF;

  UPDATE public.danus_sessions
  SET total_gross_revenue = v_total_gross_revenue,
      capital_reimbursed = v_capital_reimbursed,
      capital_shortfall = v_capital_shortfall,
      status = 'CLOSED',
      closed_at = now()
  WHERE id = v_session.id;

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
    'CLOSE_DANUS_SESSION',
    'danus_sessions',
    v_session.id,
    jsonb_build_object(
      'status', 'OPEN',
      'capital_amount', v_session.capital_amount,
      'capital_source', v_session.capital_source
    ),
    jsonb_build_object(
      'status', 'CLOSED',
      'total_gross_revenue', v_total_gross_revenue,
      'capital_reimbursed', v_capital_reimbursed,
      'capital_shortfall', v_capital_shortfall,
      'net_profit', GREATEST(v_total_gross_revenue - v_session.capital_amount, 0),
      'debt_participants_count', v_debt_count,
      'late_fines_generated_count', v_late_fine_count,
      'shortfall_tx_id', v_shortfall_tx_id,
      'danus_account_new_balance', v_new_danus_balance,
      'capital_account_new_balance', v_new_capital_balance
    ),
    'Penutupan sesi Danus & rekonsiliasi modal: ' || v_session.title
  );

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'status', 'CLOSED',
    'total_gross_revenue', v_total_gross_revenue,
    'capital_reimbursed', v_capital_reimbursed,
    'capital_shortfall', v_capital_shortfall,
    'debt_participants_count', v_debt_count,
    'late_fines_generated_count', v_late_fine_count,
    'shortfall_tx_id', v_shortfall_tx_id
  );
END;
$$;

-- ============================================================================
-- 12. PERBARUI RPC PROCESS MEMBER EXIT:
--     - Tarif KAS_DIVISI per divisi
--     - Kelebihan bayar periode masa depan (non-refundable) memotong Exit Settlement
--     - Membebaskan kewajiban kas periode setelah keluar via member_waivers
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_process_member_exit(
  p_member_id UUID,
  p_exit_month INT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_member public.members%ROWTYPE;
  v_division public.divisions%ROWTYPE;
  v_period_months INT := 7;
  v_kas_pleno_default BIGINT := 0;
  v_kas_divisi_default BIGINT := 0;
  v_seragam_default BIGINT := 0;
  v_month INT;
  v_expected BIGINT;
  v_paid BIGINT;
  v_kas_pleno_arrears BIGINT := 0;
  v_kas_divisi_arrears BIGINT := 0;
  v_kas_pleno_accelerated BIGINT := 0;
  v_future_prepaid_credit BIGINT := 0;
  v_seragam_remaining BIGINT := 0;
  v_unpaid_fines_total BIGINT := 0;
  v_merged_fines_count INT := 0;
  v_raw_total BIGINT := 0;
  v_credit_applied BIGINT := 0;
  v_grand_total BIGINT := 0;
  v_exit_settlement_id UUID := NULL;
  v_summary_notes TEXT;
BEGIN
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat memproses anggota keluar.';
  END IF;

  SELECT COALESCE(NULLIF(trim(value), '')::INT, 7)
  INTO v_period_months
  FROM public.app_settings WHERE key = 'period_months';

  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 0)
  INTO v_kas_pleno_default
  FROM public.app_settings WHERE key = 'kas_pleno_nominal';

  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 0)
  INTO v_kas_divisi_default
  FROM public.app_settings WHERE key = 'kas_divisi_nominal';

  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 0)
  INTO v_seragam_default
  FROM public.app_settings WHERE key = 'seragam_nominal';

  IF v_period_months IS NULL OR v_period_months < 1 THEN
    v_period_months := 7;
  END IF;

  IF p_exit_month IS NULL OR p_exit_month < 1 OR p_exit_month > v_period_months THEN
    RAISE EXCEPTION 'INVALID_EXIT_MONTH: Bulan keluar harus antara 1 sampai %.', v_period_months;
  END IF;

  SELECT * INTO v_member
  FROM public.members
  WHERE id = p_member_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: Anggota tidak ditemukan.';
  END IF;

  IF v_member.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'MEMBER_ALREADY_EXITED: Anggota ini sudah berstatus %.', v_member.status;
  END IF;

  SELECT * INTO v_division
  FROM public.divisions
  WHERE id = v_member.division_id;

  FOR v_month IN 1..v_period_months LOOP
    -- Tarif KAS_PLENO
    SELECT COALESCE(
      (
        SELECT mw.reduced_amount
        FROM public.member_waivers mw
        WHERE mw.member_id = p_member_id
          AND mw.fee_type = 'KAS_PLENO'
          AND mw.effective_from_month <= v_month
        ORDER BY mw.effective_from_month DESC, mw.created_at DESC
        LIMIT 1
      ),
      v_kas_pleno_default
    ) INTO v_expected;

    SELECT COALESCE(SUM(mp.amount), 0) INTO v_paid
    FROM public.member_payments mp
    WHERE mp.member_id = p_member_id
      AND mp.fee_type = 'KAS_PLENO'
      AND mp.period_month = v_month
      AND mp.status <> 'VOIDED';

    IF v_month <= p_exit_month THEN
      v_kas_pleno_arrears := v_kas_pleno_arrears + GREATEST(0, v_expected - v_paid);
    ELSE
      v_kas_pleno_accelerated := v_kas_pleno_accelerated + GREATEST(0, v_expected - v_paid);
    END IF;

    IF v_paid > v_expected THEN
      v_future_prepaid_credit := v_future_prepaid_credit + (v_paid - v_expected);
    END IF;

    -- Tarif KAS_DIVISI (per divisi)
    SELECT COALESCE(SUM(mp.amount), 0) INTO v_paid
    FROM public.member_payments mp
    WHERE mp.member_id = p_member_id
      AND mp.fee_type = 'KAS_DIVISI'
      AND mp.period_month = v_month
      AND mp.status <> 'VOIDED';

    IF v_month <= p_exit_month THEN
      SELECT COALESCE(
        (
          SELECT mw.reduced_amount
          FROM public.member_waivers mw
          WHERE mw.member_id = p_member_id
            AND mw.fee_type = 'KAS_DIVISI'
            AND mw.effective_from_month <= v_month
          ORDER BY mw.effective_from_month DESC, mw.created_at DESC
          LIMIT 1
        ),
        COALESCE(v_division.kas_divisi_nominal, v_kas_divisi_default)
      ) INTO v_expected;

      v_kas_divisi_arrears := v_kas_divisi_arrears + GREATEST(0, v_expected - v_paid);
      IF v_paid > v_expected THEN
        v_future_prepaid_credit := v_future_prepaid_credit + (v_paid - v_expected);
      END IF;
    ELSE
      -- Pembayaran KAS_DIVISI periode masa depan bersifat non-refundable,
      -- namun dapat memotong kewajiban Exit Settlement tanpa penarikan tunai.
      IF v_paid > 0 THEN
        v_future_prepaid_credit := v_future_prepaid_credit + v_paid;
      END IF;
    END IF;
  END LOOP;

  -- Sisa SERAGAM
  SELECT COALESCE(
    (
      SELECT mw.reduced_amount
      FROM public.member_waivers mw
      WHERE mw.member_id = p_member_id
        AND mw.fee_type = 'SERAGAM'
        AND mw.effective_from_month <= p_exit_month
      ORDER BY mw.effective_from_month DESC, mw.created_at DESC
      LIMIT 1
    ),
    v_seragam_default
  ) INTO v_expected;

  SELECT COALESCE(SUM(mp.amount), 0) INTO v_paid
  FROM public.member_payments mp
  WHERE mp.member_id = p_member_id
    AND mp.fee_type = 'SERAGAM'
    AND mp.status <> 'VOIDED';

  v_seragam_remaining := GREATEST(0, v_expected - v_paid);

  -- Gabungkan seluruh denda/piutang lama (UNPAID/PARTIAL)
  PERFORM 1
  FROM public.fines_and_settlements fs
  WHERE fs.member_id = p_member_id
    AND fs.type <> 'EXIT_SETTLEMENT'
    AND fs.status IN ('UNPAID', 'PARTIAL')
  ORDER BY fs.id
  FOR UPDATE;

  SELECT
    COALESCE(SUM(GREATEST(0, fs.adjusted_amount - fs.paid_amount)), 0),
    COUNT(*)
  INTO v_unpaid_fines_total, v_merged_fines_count
  FROM public.fines_and_settlements fs
  WHERE fs.member_id = p_member_id
    AND fs.type <> 'EXIT_SETTLEMENT'
    AND fs.status IN ('UNPAID', 'PARTIAL');

  IF v_merged_fines_count > 0 THEN
    UPDATE public.fines_and_settlements
    SET status = 'WRITTEN_OFF',
        notes = trim(COALESCE(notes, '') || ' [Digabung ke EXIT_SETTLEMENT bulan ' || p_exit_month::TEXT || ']')
    WHERE member_id = p_member_id
      AND type <> 'EXIT_SETTLEMENT'
      AND status IN ('UNPAID', 'PARTIAL');
  END IF;

  -- Hitung total & potong dengan kredit bayar di muka (non-refundable)
  v_raw_total :=
    v_kas_pleno_arrears
    + v_kas_divisi_arrears
    + v_kas_pleno_accelerated
    + v_seragam_remaining
    + v_unpaid_fines_total;

  v_credit_applied := LEAST(v_raw_total, v_future_prepaid_credit);
  v_grand_total := GREATEST(0, v_raw_total - v_credit_applied);

  -- Ubah status anggota menjadi EXITED
  UPDATE public.members
  SET status = 'EXITED',
      exited_at = now()
  WHERE id = p_member_id;

  -- Bebaskan kewajiban kas periode setelah keluar via member_waivers
  IF p_exit_month < v_period_months THEN
    FOR v_month IN (p_exit_month + 1)..v_period_months LOOP
      INSERT INTO public.member_waivers (
        member_id,
        fee_type,
        reduced_amount,
        effective_from_month,
        reason,
        created_by
      )
      VALUES (
        p_member_id,
        'KAS_DIVISI',
        0,
        v_month,
        'Pembebasan otomatis Kas Divisi pasca-keluar (Exit bulan ' || p_exit_month::TEXT || ')',
        p_actor_id
      )
      ON CONFLICT (member_id, fee_type, effective_from_month) DO NOTHING;

      INSERT INTO public.member_waivers (
        member_id,
        fee_type,
        reduced_amount,
        effective_from_month,
        reason,
        created_by
      )
      VALUES (
        p_member_id,
        'KAS_PLENO',
        0,
        v_month,
        'Pembebasan otomatis tagihan rutin Kas Pleno pasca-keluar (dialihkan ke Exit Settlement)',
        p_actor_id
      )
      ON CONFLICT (member_id, fee_type, effective_from_month) DO NOTHING;
    END LOOP;
  END IF;

  v_summary_notes := format(
    'Exit bulan %s/%s | Tunggakan Pleno: %s, Divisi: %s, Percepatan Pleno: %s, Sisa Seragam: %s, Denda/Piutang Lama (%s item): %s, Potongan Kredit Bayar Muka (non-refundable): -%s',
    p_exit_month,
    v_period_months,
    v_kas_pleno_arrears,
    v_kas_divisi_arrears,
    v_kas_pleno_accelerated,
    v_seragam_remaining,
    v_merged_fines_count,
    v_unpaid_fines_total,
    v_credit_applied
  );

  IF v_grand_total > 0 THEN
    INSERT INTO public.fines_and_settlements (
      member_id,
      type,
      reference_id,
      original_amount,
      adjusted_amount,
      paid_amount,
      status,
      notes,
      created_by
    )
    VALUES (
      p_member_id,
      'EXIT_SETTLEMENT',
      NULL,
      v_grand_total,
      v_grand_total,
      0,
      'UNPAID',
      v_summary_notes,
      p_actor_id
    )
    RETURNING id INTO v_exit_settlement_id;
  END IF;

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
    'PROCESS_MEMBER_EXIT',
    'members',
    p_member_id,
    jsonb_build_object(
      'status', 'ACTIVE',
      'full_name', v_member.full_name,
      'nim', v_member.nim
    ),
    jsonb_build_object(
      'status', 'EXITED',
      'exit_month', p_exit_month,
      'period_months', v_period_months,
      'kas_pleno_arrears', v_kas_pleno_arrears,
      'kas_divisi_arrears', v_kas_divisi_arrears,
      'kas_pleno_accelerated', v_kas_pleno_accelerated,
      'seragam_remaining', v_seragam_remaining,
      'unpaid_fines_total', v_unpaid_fines_total,
      'merged_fines_count', v_merged_fines_count,
      'future_prepaid_credit', v_future_prepaid_credit,
      'credit_applied', v_credit_applied,
      'grand_total', v_grand_total,
      'exit_settlement_id', v_exit_settlement_id
    ),
    v_summary_notes
  );

  RETURN jsonb_build_object(
    'member_id', p_member_id,
    'status', 'EXITED',
    'exit_month', p_exit_month,
    'kas_pleno_arrears', v_kas_pleno_arrears,
    'kas_divisi_arrears', v_kas_divisi_arrears,
    'kas_pleno_accelerated', v_kas_pleno_accelerated,
    'seragam_remaining', v_seragam_remaining,
    'unpaid_fines_total', v_unpaid_fines_total,
    'merged_fines_count', v_merged_fines_count,
    'future_prepaid_credit', v_future_prepaid_credit,
    'credit_applied', v_credit_applied,
    'grand_total', v_grand_total,
    'exit_settlement_id', v_exit_settlement_id
  );
END;
$$;

-- ============================================================================
-- 13. HAK AKSES FUNGSI RPC FASE 5A (HANYA service_role)
-- ============================================================================
REVOKE ALL ON FUNCTION public.rpc_record_external_income(TEXT, TEXT, BIGINT, DATE, TEXT, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_approve_external_income(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_reject_external_income(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_record_multi_period_payment(UUID, TEXT, INT[], TEXT, UUID, TEXT, BOOLEAN, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_record_member_payment(UUID, TEXT, INT, BIGINT, TEXT, UUID, BOOLEAN, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_record_danus_participant(UUID, TEXT, BOOLEAN, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_close_danus_session(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_process_member_exit(UUID, INT, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_record_external_income(TEXT, TEXT, BIGINT, DATE, TEXT, TEXT, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_approve_external_income(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_reject_external_income(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_record_multi_period_payment(UUID, TEXT, INT[], TEXT, UUID, TEXT, BOOLEAN, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_record_member_payment(UUID, TEXT, INT, BIGINT, TEXT, UUID, BOOLEAN, TEXT, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_record_danus_participant(UUID, TEXT, BOOLEAN, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_close_danus_session(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_process_member_exit(UUID, INT, UUID) TO service_role;

-- ============================================================================
-- 14. EKSEKUSI OTOMATIS PENGELUARAN 2 ANGGOTA KELUAR (0 TRANSAKSI) — IDEMPOTEN
--     1) NAUFAL BARIQ S (divisi PRS)
--     2) Fathi Rizqullah Ramadhian (divisi DP)
-- ============================================================================
DO $$
DECLARE
  v_period_months INT := 7;
  v_target_names TEXT[] := ARRAY['naufal bariq s', 'fathi rizqullah ramadhian'];
  v_target_name TEXT;
  v_member RECORD;
  v_mp_count BIGINT;
  v_fs_paid_count BIGINT;
  v_month INT;
BEGIN
  SELECT COALESCE(NULLIF(trim(value), '')::INT, 7)
  INTO v_period_months
  FROM public.app_settings
  WHERE key = 'period_months';

  IF v_period_months IS NULL OR v_period_months < 1 THEN
    v_period_months := 7;
  END IF;

  FOREACH v_target_name IN ARRAY v_target_names LOOP
    SELECT m.id, m.full_name, m.nim, m.status, m.division_id, d.name AS division_name
    INTO v_member
    FROM public.members m
    JOIN public.divisions d ON d.id = m.division_id
    WHERE LOWER(TRIM(m.full_name)) = v_target_name
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE NOTICE 'Anggota "%" tidak ditemukan di tabel members; dilewati.', v_target_name;
      CONTINUE;
    END IF;

    -- Guard check: wajib 0 transaksi non-void di member_payments dan 0 transaksi PAID di fines_and_settlements
    SELECT COUNT(*)
    INTO v_mp_count
    FROM public.member_payments
    WHERE member_id = v_member.id
      AND status <> 'VOIDED';

    SELECT COUNT(*)
    INTO v_fs_paid_count
    FROM public.fines_and_settlements
    WHERE member_id = v_member.id
      AND (status = 'PAID' OR paid_amount > 0);

    IF v_mp_count > 0 OR v_fs_paid_count > 0 THEN
      RAISE EXCEPTION 'GUARD_CHECK_FAILED: Anggota "%" (%) memiliki % transaksi member_payments non-void dan % transaksi fines PAID. Pengeluaran otomatis dibatalkan.',
        v_member.full_name, v_member.division_name, v_mp_count, v_fs_paid_count;
    END IF;

    -- Ubah status keanggotaan menjadi EXITED (sesuai CHECK constraint members.status)
    IF v_member.status <> 'EXITED' THEN
      UPDATE public.members
      SET status = 'EXITED',
          exited_at = COALESCE(exited_at, now())
      WHERE id = v_member.id;

      -- Catat tindakan ke audit_logs hanya saat transisi status terjadi (idempoten)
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
        NULL,
        'AUTO_EXIT_ZERO_TX_MEMBER',
        'members',
        v_member.id,
        jsonb_build_object(
          'full_name', v_member.full_name,
          'nim', v_member.nim,
          'division', v_member.division_name,
          'status', v_member.status
        ),
        jsonb_build_object(
          'full_name', v_member.full_name,
          'nim', v_member.nim,
          'division', v_member.division_name,
          'status', 'EXITED',
          'waived_months', v_period_months
        ),
        'Eksekusi otomatis Fase 5A: pengeluaran anggota (0 transaksi) & pembebasan seluruh periode via member_waivers'
      );
    END IF;

    -- Buat baris member_waivers untuk seluruh periode kepanitiaan (ON CONFLICT DO NOTHING)
    FOR v_month IN 1..v_period_months LOOP
      INSERT INTO public.member_waivers (
        member_id,
        fee_type,
        reduced_amount,
        effective_from_month,
        reason,
        created_by
      )
      VALUES (
        v_member.id,
        'KAS_PLENO',
        0,
        v_month,
        'Pembebasan otomatis Fase 5A (anggota keluar dengan 0 transaksi)',
        NULL
      )
      ON CONFLICT (member_id, fee_type, effective_from_month) DO NOTHING;

      INSERT INTO public.member_waivers (
        member_id,
        fee_type,
        reduced_amount,
        effective_from_month,
        reason,
        created_by
      )
      VALUES (
        v_member.id,
        'KAS_DIVISI',
        0,
        v_month,
        'Pembebasan otomatis Fase 5A (anggota keluar dengan 0 transaksi)',
        NULL
      )
      ON CONFLICT (member_id, fee_type, effective_from_month) DO NOTHING;
    END LOOP;

    INSERT INTO public.member_waivers (
      member_id,
      fee_type,
      reduced_amount,
      effective_from_month,
      reason,
      created_by
    )
    VALUES (
      v_member.id,
      'SERAGAM',
      0,
      1,
      'Pembebasan otomatis Fase 5A (anggota keluar dengan 0 transaksi)',
      NULL
    )
    ON CONFLICT (member_id, fee_type, effective_from_month) DO NOTHING;
  END LOOP;
END $$;
