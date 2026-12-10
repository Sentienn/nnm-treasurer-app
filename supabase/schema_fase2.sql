-- ============================================================================
-- SISTEM MANAJEMEN KEUANGAN ORGANISASI (PERIODE 7 BULAN)
-- Fase 2: RPC Atomik (Iuran, Void, Setoran 2 Tahap, Exit Settlement) & Indeks
-- Idempoten: Aman dijalankan ulang di Supabase SQL Editor tanpa mengubah 13 tabel inti.
-- ============================================================================

-- ============================================================================
-- INDEKS TAMBAHAN FASE 2
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_member_payments_status
  ON public.member_payments (status);

CREATE INDEX IF NOT EXISTS idx_member_payments_member_fee_period
  ON public.member_payments (member_id, fee_type, period_month);

CREATE INDEX IF NOT EXISTS idx_fines_and_settlements_member_status
  ON public.fines_and_settlements (member_id, status);

CREATE INDEX IF NOT EXISTS idx_settlement_batches_division_status
  ON public.settlement_batches (division_id, status);

CREATE INDEX IF NOT EXISTS idx_member_waivers_member_fee_month
  ON public.member_waivers (member_id, fee_type, effective_from_month DESC, created_at DESC);

-- ============================================================================
-- 1. RPC ATOMIK: CATAT PEMBAYARAN ANGGOTA (IURAN / DENDA / EXIT SETTLEMENT)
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
  -- 1) Validasi dasar input
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Nominal pembayaran harus lebih dari Rp 0.';
  END IF;

  IF p_fee_type NOT IN ('KAS_PLENO', 'KAS_DIVISI', 'SERAGAM', 'FINE', 'EXIT_SETTLEMENT') THEN
    RAISE EXCEPTION 'INVALID_FEE_TYPE: Jenis iuran tidak valid.';
  END IF;

  IF p_payment_method NOT IN ('CASH', 'TRANSFER') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Metode pembayaran harus CASH atau TRANSFER.';
  END IF;

  -- Baca period_months dari app_settings
  SELECT COALESCE(NULLIF(trim(value), '')::INT, 7)
  INTO v_period_months
  FROM public.app_settings
  WHERE key = 'period_months';

  IF v_period_months IS NULL OR v_period_months < 1 THEN
    v_period_months := 7;
  END IF;

  -- 2) Validasi aktor (INTI atau DIVISI aktif)
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DIVISI aktif yang dapat mencatat pembayaran.';
  END IF;

  -- 3) Kunci baris anggota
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

  -- Anggota EXITED tidak boleh diberi tagihan rutin baru
  IF v_member.status = 'EXITED' AND p_fee_type IN ('KAS_PLENO', 'KAS_DIVISI', 'SERAGAM') THEN
    RAISE EXCEPTION 'MEMBER_EXITED: Anggota berstatus EXITED tidak boleh diberi tagihan rutin baru. Gunakan pelunasan EXIT_SETTLEMENT.';
  END IF;

  -- Validasi period_month
  IF p_fee_type IN ('KAS_PLENO', 'KAS_DIVISI') THEN
    IF p_period_month IS NULL OR p_period_month < 1 OR p_period_month > v_period_months THEN
      RAISE EXCEPTION 'INVALID_PERIOD_MONTH: Bulan periode wajib antara 1 sampai %.', v_period_months;
    END IF;
    v_clean_period_month := p_period_month;
  ELSE
    v_clean_period_month := NULL;
  END IF;

  -- 4) Jika melunasi FINE atau EXIT_SETTLEMENT, kunci & update baris fines_and_settlements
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
        status = v_new_fine_status
    WHERE id = v_fine.id;
  END IF;

  -- 5) Tentukan status & mutasi saldo akun kas
  IF COALESCE(p_is_historical, false) = true THEN
    v_status := COALESCE(NULLIF(trim(p_historical_status), ''), 'VERIFIED_INTI');
    IF v_status NOT IN ('VERIFIED_INTI', 'COLLECTED_DIVISI') THEN
      RAISE EXCEPTION 'INVALID_HISTORICAL_STATUS: Status historis harus VERIFIED_INTI atau COLLECTED_DIVISI.';
    END IF;

    IF v_actor.role = 'DIVISI' AND v_status = 'VERIFIED_INTI' THEN
      RAISE EXCEPTION 'FORBIDDEN_HISTORICAL_STATUS: Pengurus divisi hanya dapat mencatat data historis berstatus COLLECTED_DIVISI.';
    END IF;

    -- Validasi opsional akun kas jika disertakan pada data historis (tanpa mutasi saldo)
    IF p_cash_account_id IS NOT NULL THEN
      SELECT * INTO v_account
      FROM public.cash_accounts
      WHERE id = p_cash_account_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: Akun kas tidak ditemukan.';
      END IF;
    END IF;
  ELSE
    -- Non-historis: wajib akun kas aktif dan mutasi saldo atomik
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

  -- 6) Simpan baris member_payments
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

  -- 7) Catat ke audit_logs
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
-- 2. RPC ATOMIK: VOID PEMBAYARAN ANGGOTA (KHUSUS INTI, TANPA HARD DELETE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_void_member_payment(
  p_payment_id UUID,
  p_void_reason TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_payment public.member_payments%ROWTYPE;
  v_batch public.settlement_batches%ROWTYPE;
  v_account public.cash_accounts%ROWTYPE;
  v_fine public.fines_and_settlements%ROWTYPE;
  v_reason TEXT;
  v_target_account_id UUID := NULL;
  v_new_balance BIGINT := NULL;
  v_prev_balance BIGINT := NULL;
  v_new_fine_paid BIGINT;
  v_new_fine_status TEXT;
BEGIN
  v_reason := trim(COALESCE(p_void_reason, ''));
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'VOID_REASON_REQUIRED: Alasan void wajib diisi minimal 3 karakter.';
  END IF;

  -- Validasi aktor INTI aktif
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat melakukan void pembayaran.';
  END IF;

  -- Kunci baris member_payments
  SELECT * INTO v_payment
  FROM public.member_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYMENT_NOT_FOUND: Data pembayaran tidak ditemukan.';
  END IF;

  IF v_payment.status = 'VOIDED' THEN
    RAISE EXCEPTION 'ALREADY_VOIDED: Pembayaran ini sudah berstatus VOIDED.';
  END IF;

  -- Aturan keras: Tolak void jika sedang SUBMITTED_TO_INTI
  IF v_payment.status = 'SUBMITTED_TO_INTI' THEN
    RAISE EXCEPTION 'PAYMENT_IN_PENDING_BATCH: Pembayaran sedang berada di batch setoran PENDING. Tolak batch setoran terlebih dahulu sebelum melakukan void.';
  END IF;

  -- Koreksi saldo kas hanya jika is_historical = false
  IF NOT v_payment.is_historical THEN
    IF v_payment.status = 'COLLECTED_DIVISI' THEN
      v_target_account_id := v_payment.cash_account_id;
    ELSIF v_payment.status = 'VERIFIED_INTI' THEN
      IF v_payment.settlement_batch_id IS NOT NULL THEN
        SELECT * INTO v_batch
        FROM public.settlement_batches
        WHERE id = v_payment.settlement_batch_id
        FOR UPDATE;

        IF NOT FOUND OR v_batch.target_account_id IS NULL THEN
          RAISE EXCEPTION 'BATCH_TARGET_NOT_FOUND: Akun tujuan pada batch setoran tidak ditemukan.';
        END IF;

        v_target_account_id := v_batch.target_account_id;
      ELSE
        -- Pembayaran langsung ke INTI_WALLET tanpa batch
        v_target_account_id := v_payment.cash_account_id;
      END IF;
    END IF;

    IF v_target_account_id IS NOT NULL THEN
      SELECT * INTO v_account
      FROM public.cash_accounts
      WHERE id = v_target_account_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: Akun kas untuk koreksi saldo tidak ditemukan.';
      END IF;

      IF v_account.current_balance < v_payment.amount THEN
        RAISE EXCEPTION 'INSUFFICIENT_BALANCE_FOR_VOID: Saldo akun "%" (%) tidak mencukupi untuk mengoreksi void sebesar %.',
          v_account.name, v_account.current_balance, v_payment.amount;
      END IF;

      v_prev_balance := v_account.current_balance;
      v_new_balance := v_account.current_balance - v_payment.amount;

      UPDATE public.cash_accounts
      SET current_balance = v_new_balance
      WHERE id = v_account.id;
    END IF;
  END IF;

  -- Jika pembayaran untuk FINE atau EXIT_SETTLEMENT, kembalikan paid_amount & statusnya
  IF v_payment.fee_type IN ('FINE', 'EXIT_SETTLEMENT') THEN
    SELECT * INTO v_fine
    FROM public.fines_and_settlements
    WHERE member_id = v_payment.member_id
      AND (
        (v_payment.fee_type = 'EXIT_SETTLEMENT' AND type = 'EXIT_SETTLEMENT')
        OR (v_payment.fee_type = 'FINE' AND type IN ('DANUS_LATE', 'DANUS_DEBT', 'MANUAL_FINE'))
      )
      AND status IN ('PAID', 'PARTIAL')
      AND paid_amount > 0
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_new_fine_paid := GREATEST(0, v_fine.paid_amount - v_payment.amount);
      IF v_new_fine_paid = 0 THEN
        v_new_fine_status := 'UNPAID';
      ELSIF v_new_fine_paid < v_fine.adjusted_amount THEN
        v_new_fine_status := 'PARTIAL';
      ELSE
        v_new_fine_status := 'PAID';
      END IF;

      UPDATE public.fines_and_settlements
      SET paid_amount = v_new_fine_paid,
          status = v_new_fine_status
      WHERE id = v_fine.id;
    END IF;
  END IF;

  -- Ubah status pembayaran ke VOIDED (tanpa DELETE)
  UPDATE public.member_payments
  SET status = 'VOIDED',
      void_reason = v_reason
  WHERE id = v_payment.id;

  -- Tulis ke audit_logs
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
    'VOID_MEMBER_PAYMENT',
    'member_payments',
    v_payment.id,
    jsonb_build_object(
      'status', v_payment.status,
      'amount', v_payment.amount,
      'fee_type', v_payment.fee_type,
      'period_month', v_payment.period_month,
      'is_historical', v_payment.is_historical,
      'corrected_account_id', v_target_account_id,
      'previous_account_balance', v_prev_balance
    ),
    jsonb_build_object(
      'status', 'VOIDED',
      'void_reason', v_reason,
      'corrected_account_id', v_target_account_id,
      'new_account_balance', v_new_balance
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment.id,
    'status', 'VOIDED',
    'corrected_account_id', v_target_account_id,
    'new_account_balance', v_new_balance
  );
END;
$$;

-- ============================================================================
-- 3. RPC ATOMIK: BUAT BATCH SETORAN TAHAP 2 (DIVISI -> INTI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_settlement_batch(
  p_payment_ids UUID[],
  p_source_account_id UUID,
  p_target_account_id UUID,
  p_method TEXT,
  p_proof_image_path TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_source_account public.cash_accounts%ROWTYPE;
  v_target_account public.cash_accounts%ROWTYPE;
  v_unique_ids UUID[];
  v_expected_count INT;
  v_actual_count INT;
  v_invalid_count INT;
  v_division_count INT;
  v_division_id UUID;
  v_total_amount BIGINT;
  v_clean_proof TEXT;
  v_batch_id UUID;
BEGIN
  IF p_payment_ids IS NULL OR array_length(p_payment_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'EMPTY_PAYMENTS: Pilih minimal 1 item pembayaran untuk disetorkan.';
  END IF;

  SELECT array_agg(DISTINCT pid) INTO v_unique_ids
  FROM unnest(p_payment_ids) AS pid
  WHERE pid IS NOT NULL;

  v_expected_count := COALESCE(array_length(v_unique_ids, 1), 0);
  IF v_expected_count = 0 THEN
    RAISE EXCEPTION 'EMPTY_PAYMENTS: Daftar pembayaran tidak valid.';
  END IF;

  IF p_method NOT IN ('TRANSFER_JAGO', 'CASH_EMERGENCY_INTI') THEN
    RAISE EXCEPTION 'INVALID_METHOD: Metode setoran harus TRANSFER_JAGO atau CASH_EMERGENCY_INTI.';
  END IF;

  -- Validasi aktor (DIVISI atau INTI aktif)
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DIVISI aktif yang dapat membuat batch setoran.';
  END IF;

  v_clean_proof := NULLIF(trim(COALESCE(p_proof_image_path, '')), '');

  -- Aturan keras TRANSFER_JAGO vs CASH_EMERGENCY_INTI
  IF p_method = 'TRANSFER_JAGO' THEN
    IF v_clean_proof IS NULL THEN
      RAISE EXCEPTION 'PROOF_REQUIRED: Setoran Transfer Bank Jago wajib menyertakan 1 foto bukti transfer.';
    END IF;
  ELSIF p_method = 'CASH_EMERGENCY_INTI' THEN
    IF v_actor.role <> 'INTI' THEN
      RAISE EXCEPTION 'FORBIDDEN_EMERGENCY_CASH: Mode darurat Terima Tunai Langsung hanya boleh dilakukan oleh role INTI.';
    END IF;
  END IF;

  -- Validasi akun sumber (DIVISI_WALLET aktif)
  SELECT * INTO v_source_account
  FROM public.cash_accounts
  WHERE id = p_source_account_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_source_account.is_active OR v_source_account.wallet_group <> 'DIVISI_WALLET' THEN
    RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun sumber harus berupa akun DIVISI_WALLET yang aktif.';
  END IF;

  IF v_actor.role = 'DIVISI' AND v_source_account.division_id <> v_actor.division_id THEN
    RAISE EXCEPTION 'FORBIDDEN_DIVISION: Akun sumber bukan milik divisi Anda.';
  END IF;

  -- Validasi akun tujuan (INTI_WALLET aktif; wajib CASH untuk CASH_EMERGENCY_INTI)
  SELECT * INTO v_target_account
  FROM public.cash_accounts
  WHERE id = p_target_account_id;

  IF NOT FOUND OR NOT v_target_account.is_active OR v_target_account.wallet_group <> 'INTI_WALLET' THEN
    RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun tujuan harus berupa akun INTI_WALLET yang aktif.';
  END IF;

  IF p_method = 'CASH_EMERGENCY_INTI' AND v_target_account.account_type <> 'CASH' THEN
    RAISE EXCEPTION 'EMERGENCY_CASH_REQUIRES_CASH_ACCOUNT: Mode darurat Terima Tunai Langsung wajib diarahkan ke akun INTI_WALLET bertipe CASH.';
  END IF;

  -- Kunci seluruh baris member_payments yang dipilih dalam 1 langkah
  PERFORM 1
  FROM public.member_payments mp
  WHERE mp.id = ANY(v_unique_ids)
  ORDER BY mp.id
  FOR UPDATE;

  -- Validasi jumlah, status COLLECTED_DIVISI, belum punya settlement_batch_id, dan 1 divisi yang sama
  SELECT
    COUNT(*),
    COUNT(*) FILTER (
      WHERE mp.status <> 'COLLECTED_DIVISI'
         OR mp.settlement_batch_id IS NOT NULL
         OR m.division_id <> v_source_account.division_id
    ),
    COUNT(DISTINCT m.division_id),
    MIN(m.division_id::TEXT)::UUID,
    COALESCE(SUM(mp.amount), 0)
  INTO
    v_actual_count,
    v_invalid_count,
    v_division_count,
    v_division_id,
    v_total_amount
  FROM public.member_payments mp
  JOIN public.members m ON m.id = mp.member_id
  WHERE mp.id = ANY(v_unique_ids);

  IF v_actual_count <> v_expected_count THEN
    RAISE EXCEPTION 'PAYMENTS_NOT_FOUND: Sebagian item pembayaran tidak ditemukan.';
  END IF;

  IF v_invalid_count > 0 OR v_division_count <> 1 THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_SELECTION: Semua item harus berstatus COLLECTED_DIVISI, milik divisi yang sesuai, dan belum terikat batch setoran lain.';
  END IF;

  IF v_total_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_TOTAL_AMOUNT: Total nominal setoran harus lebih dari Rp 0.';
  END IF;

  -- Buat baris settlement_batches berstatus PENDING
  INSERT INTO public.settlement_batches (
    source_wallet,
    division_id,
    source_account_id,
    target_account_id,
    submitted_by,
    total_amount,
    admin_fee_deduction,
    net_received,
    method,
    proof_image_path,
    status
  )
  VALUES (
    'DIVISI_WALLET',
    v_division_id,
    v_source_account.id,
    v_target_account.id,
    p_actor_id,
    v_total_amount,
    0,
    v_total_amount,
    p_method,
    v_clean_proof,
    'PENDING'
  )
  RETURNING id INTO v_batch_id;

  -- Kaitkan seluruh member_payments ke batch & ubah ke SUBMITTED_TO_INTI
  UPDATE public.member_payments
  SET status = 'SUBMITTED_TO_INTI',
      settlement_batch_id = v_batch_id
  WHERE id = ANY(v_unique_ids);

  -- Catat ke audit_logs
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
    'CREATE_SETTLEMENT_BATCH',
    'settlement_batches',
    v_batch_id,
    NULL,
    jsonb_build_object(
      'division_id', v_division_id,
      'source_account_id', v_source_account.id,
      'target_account_id', v_target_account.id,
      'method', p_method,
      'payment_count', v_actual_count,
      'total_amount', v_total_amount,
      'has_proof', v_clean_proof IS NOT NULL
    ),
    'Pengajuan batch setoran Tahap 2 ke Inti'
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch_id,
    'total_amount', v_total_amount,
    'payment_count', v_actual_count,
    'status', 'PENDING'
  );
END;
$$;

-- ============================================================================
-- 4. RPC ATOMIK: SETUJUI BATCH SETORAN TAHAP 2 (KHUSUS INTI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_approve_settlement_batch(
  p_batch_id UUID,
  p_target_account_id UUID,
  p_admin_fee_deduction BIGINT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_batch public.settlement_batches%ROWTYPE;
  v_source_account public.cash_accounts%ROWTYPE;
  v_target_account public.cash_accounts%ROWTYPE;
  v_admin_fee BIGINT;
  v_net_received BIGINT;
  v_new_source_balance BIGINT;
  v_new_target_balance BIGINT;
  v_bank_fee_tx_id UUID := NULL;
  v_updated_payments INT := 0;
BEGIN
  -- 1) Validasi aktor INTI aktif
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat menyetujui setoran.';
  END IF;

  -- 2) Kunci baris settlement_batches
  SELECT * INTO v_batch
  FROM public.settlement_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BATCH_NOT_FOUND: Batch setoran tidak ditemukan.';
  END IF;

  IF v_batch.status <> 'PENDING' THEN
    RAISE EXCEPTION 'BATCH_NOT_PENDING: Batch setoran sudah berstatus %.', v_batch.status;
  END IF;

  v_admin_fee := COALESCE(p_admin_fee_deduction, 0);
  IF v_admin_fee < 0 OR v_admin_fee >= v_batch.total_amount THEN
    RAISE EXCEPTION 'INVALID_ADMIN_FEE: Potongan biaya admin harus >= 0 dan lebih kecil dari total setoran (%).', v_batch.total_amount;
  END IF;

  v_net_received := v_batch.total_amount - v_admin_fee;

  IF v_batch.source_account_id IS NULL THEN
    RAISE EXCEPTION 'SOURCE_ACCOUNT_MISSING: Batch tidak memiliki akun sumber.';
  END IF;

  IF v_batch.source_account_id = p_target_account_id THEN
    RAISE EXCEPTION 'SAME_ACCOUNT: Akun sumber dan akun tujuan tidak boleh sama.';
  END IF;

  -- 3) Kunci kedua akun kas secara konsisten berdasarkan urutan UUID (anti-deadlock)
  IF v_batch.source_account_id < p_target_account_id THEN
    SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = v_batch.source_account_id FOR UPDATE;
    SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = p_target_account_id FOR UPDATE;
  ELSE
    SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = p_target_account_id FOR UPDATE;
    SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = v_batch.source_account_id FOR UPDATE;
  END IF;

  IF v_source_account.id IS NULL OR NOT v_source_account.is_active OR v_source_account.wallet_group <> 'DIVISI_WALLET' THEN
    RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun sumber DIVISI_WALLET tidak ditemukan atau nonaktif.';
  END IF;

  IF v_target_account.id IS NULL OR NOT v_target_account.is_active OR v_target_account.wallet_group <> 'INTI_WALLET' THEN
    RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun tujuan INTI_WALLET tidak ditemukan atau nonaktif.';
  END IF;

  IF v_batch.method = 'CASH_EMERGENCY_INTI' AND v_target_account.account_type <> 'CASH' THEN
    RAISE EXCEPTION 'EMERGENCY_CASH_REQUIRES_CASH_ACCOUNT: Setoran darurat tunai wajib masuk ke akun INTI_WALLET bertipe CASH.';
  END IF;

  IF v_source_account.current_balance < v_batch.total_amount THEN
    RAISE EXCEPTION 'INSUFFICIENT_SOURCE_BALANCE: Saldo akun sumber "%" (%) tidak mencukupi untuk setoran sebesar %.',
      v_source_account.name, v_source_account.current_balance, v_batch.total_amount;
  END IF;

  -- 4) Mutasi saldo atomik
  v_new_source_balance := v_source_account.current_balance - v_batch.total_amount;
  v_new_target_balance := v_target_account.current_balance + v_net_received;

  UPDATE public.cash_accounts
  SET current_balance = v_new_source_balance
  WHERE id = v_source_account.id;

  UPDATE public.cash_accounts
  SET current_balance = v_new_target_balance
  WHERE id = v_target_account.id;

  -- 5) Jika ada potongan biaya admin bank, catat jurnal BANK_ADMIN_FEE
  IF v_admin_fee > 0 THEN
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
      'BANK_ADMIN_FEE',
      v_batch.division_id,
      v_source_account.id,
      v_target_account.id,
      v_admin_fee,
      'Potongan biaya admin bank setoran batch ' || v_batch.id::TEXT,
      'APPROVED',
      v_batch.submitted_by,
      p_actor_id,
      now()
    )
    RETURNING id INTO v_bank_fee_tx_id;
  END IF;

  -- 6) Ubah status batch menjadi APPROVED
  UPDATE public.settlement_batches
  SET target_account_id = v_target_account.id,
      admin_fee_deduction = v_admin_fee,
      net_received = v_net_received,
      status = 'APPROVED',
      verified_by = p_actor_id,
      verified_at = now()
  WHERE id = v_batch.id;

  -- 7) Ubah seluruh member_payments pada batch ini menjadi VERIFIED_INTI
  UPDATE public.member_payments
  SET status = 'VERIFIED_INTI'
  WHERE settlement_batch_id = v_batch.id
    AND status = 'SUBMITTED_TO_INTI';

  GET DIAGNOSTICS v_updated_payments = ROW_COUNT;

  -- 8) Catat ke audit_logs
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
    'APPROVE_SETTLEMENT_BATCH',
    'settlement_batches',
    v_batch.id,
    jsonb_build_object(
      'status', v_batch.status,
      'source_previous_balance', v_source_account.current_balance,
      'target_previous_balance', v_target_account.current_balance
    ),
    jsonb_build_object(
      'status', 'APPROVED',
      'source_account_id', v_source_account.id,
      'target_account_id', v_target_account.id,
      'total_amount', v_batch.total_amount,
      'admin_fee_deduction', v_admin_fee,
      'net_received', v_net_received,
      'source_new_balance', v_new_source_balance,
      'target_new_balance', v_new_target_balance,
      'bank_fee_tx_id', v_bank_fee_tx_id,
      'verified_payments_count', v_updated_payments
    ),
    'Persetujuan batch setoran Tahap 2 oleh Bendahara Inti'
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch.id,
    'status', 'APPROVED',
    'total_amount', v_batch.total_amount,
    'admin_fee_deduction', v_admin_fee,
    'net_received', v_net_received,
    'source_new_balance', v_new_source_balance,
    'target_new_balance', v_new_target_balance,
    'verified_payments_count', v_updated_payments
  );
END;
$$;

-- ============================================================================
-- 5. RPC ATOMIK: TOLAK BATCH SETORAN TAHAP 2 (KHUSUS INTI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_reject_settlement_batch(
  p_batch_id UUID,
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
  v_batch public.settlement_batches%ROWTYPE;
  v_reason TEXT;
  v_old_proof_path TEXT;
  v_reverted_count INT := 0;
BEGIN
  v_reason := trim(COALESCE(p_rejection_reason, ''));
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: Alasan penolakan wajib diisi minimal 3 karakter.';
  END IF;

  -- Validasi aktor INTI aktif
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat menolak setoran.';
  END IF;

  -- Kunci batch
  SELECT * INTO v_batch
  FROM public.settlement_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BATCH_NOT_FOUND: Batch setoran tidak ditemukan.';
  END IF;

  IF v_batch.status <> 'PENDING' THEN
    RAISE EXCEPTION 'BATCH_NOT_PENDING: Batch setoran sudah berstatus %.', v_batch.status;
  END IF;

  v_old_proof_path := v_batch.proof_image_path;

  -- Kembalikan semua member_payments terkait ke COLLECTED_DIVISI
  UPDATE public.member_payments
  SET status = 'COLLECTED_DIVISI',
      settlement_batch_id = NULL
  WHERE settlement_batch_id = v_batch.id
    AND status = 'SUBMITTED_TO_INTI';

  GET DIAGNOSTICS v_reverted_count = ROW_COUNT;

  -- Tandai batch REJECTED dan kosongkan proof_image_path (akan segera dihapus dari Storage oleh server)
  UPDATE public.settlement_batches
  SET status = 'REJECTED',
      rejection_reason = v_reason,
      verified_by = p_actor_id,
      verified_at = now(),
      proof_image_path = NULL
  WHERE id = v_batch.id;

  -- Catat ke audit_logs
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
    'REJECT_SETTLEMENT_BATCH',
    'settlement_batches',
    v_batch.id,
    jsonb_build_object(
      'status', v_batch.status,
      'proof_image_path', v_old_proof_path,
      'total_amount', v_batch.total_amount
    ),
    jsonb_build_object(
      'status', 'REJECTED',
      'rejection_reason', v_reason,
      'reverted_payments_count', v_reverted_count
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch.id,
    'status', 'REJECTED',
    'proof_image_path', v_old_proof_path,
    'reverted_payments_count', v_reverted_count
  );
END;
$$;

-- ============================================================================
-- 6. RPC ATOMIK: PROSES ANGGOTA KELUAR (EXIT SETTLEMENT)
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
  v_seragam_remaining BIGINT := 0;
  v_unpaid_fines_total BIGINT := 0;
  v_merged_fines_count INT := 0;
  v_grand_total BIGINT := 0;
  v_exit_settlement_id UUID := NULL;
  v_summary_notes TEXT;
BEGIN
  -- 1) Validasi aktor INTI aktif
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat memproses anggota keluar.';
  END IF;

  -- 2) Baca master nominal dari app_settings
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

  -- 3) Kunci baris anggota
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

  -- 4) Hitung tunggakan KAS_PLENO & KAS_DIVISI s/d p_exit_month, serta percepatan KAS_PLENO (p_exit_month+1..period_months)
  FOR v_month IN 1..v_period_months LOOP
    -- Tarif KAS_PLENO (cek waiver efektif terbaru <= v_month)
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

    -- Tarif KAS_DIVISI hanya dihitung sampai p_exit_month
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
        v_kas_divisi_default
      ) INTO v_expected;

      SELECT COALESCE(SUM(mp.amount), 0) INTO v_paid
      FROM public.member_payments mp
      WHERE mp.member_id = p_member_id
        AND mp.fee_type = 'KAS_DIVISI'
        AND mp.period_month = v_month
        AND mp.status <> 'VOIDED';

      v_kas_divisi_arrears := v_kas_divisi_arrears + GREATEST(0, v_expected - v_paid);
    END IF;
  END LOOP;

  -- 5) Hitung sisa kekurangan SERAGAM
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

  -- 6) Kunci & gabungkan seluruh denda/piutang lama (UNPAID/PARTIAL) agar tidak tertagih ganda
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

  -- 7) Total keseluruhan Exit Settlement
  v_grand_total :=
    v_kas_pleno_arrears
    + v_kas_divisi_arrears
    + v_kas_pleno_accelerated
    + v_seragam_remaining
    + v_unpaid_fines_total;

  -- 8) Ubah status anggota menjadi EXITED
  UPDATE public.members
  SET status = 'EXITED',
      exited_at = now()
  WHERE id = p_member_id;

  -- 9) Buat 1 tagihan tunggal EXIT_SETTLEMENT jika total > 0
  v_summary_notes := format(
    'Exit bulan %s/%s | Tunggakan Pleno: %s, Divisi: %s, Percepatan Pleno: %s, Sisa Seragam: %s, Denda/Piutang Lama (%s item): %s',
    p_exit_month,
    v_period_months,
    v_kas_pleno_arrears,
    v_kas_divisi_arrears,
    v_kas_pleno_accelerated,
    v_seragam_remaining,
    v_merged_fines_count,
    v_unpaid_fines_total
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

  -- 10) Tulis rincian perhitungan ke audit_logs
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
    'grand_total', v_grand_total,
    'exit_settlement_id', v_exit_settlement_id
  );
END;
$$;

-- ============================================================================
-- HAK AKSES FUNGSI RPC FASE 2 (HANYA service_role)
-- ============================================================================
REVOKE ALL ON FUNCTION public.rpc_record_member_payment(UUID, TEXT, INT, BIGINT, TEXT, UUID, BOOLEAN, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_void_member_payment(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_create_settlement_batch(UUID[], UUID, UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_approve_settlement_batch(UUID, UUID, BIGINT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_reject_settlement_batch(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_process_member_exit(UUID, INT, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_record_member_payment(UUID, TEXT, INT, BIGINT, TEXT, UUID, BOOLEAN, TEXT, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_void_member_payment(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_create_settlement_batch(UUID[], UUID, UUID, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_approve_settlement_batch(UUID, UUID, BIGINT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_reject_settlement_batch(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_process_member_exit(UUID, INT, UUID) TO service_role;
