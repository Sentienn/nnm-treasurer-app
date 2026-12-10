-- ============================================================================
-- SISTEM MANAJEMEN KEUANGAN ORGANISASI (PERIODE 7 BULAN)
-- Fase 3: RPC Atomik (Danus, Denda & Piutang, Pengeluaran RAB/Reimburse/Pindah Buku,
--         serta Setoran Profit Danus) & Indeks Tambahan
-- Idempoten: Aman dijalankan ulang di Supabase SQL Editor tanpa mengubah 13 tabel inti.
-- ============================================================================

-- ============================================================================
-- INDEKS TAMBAHAN FASE 3
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_danus_sessions_status_date
  ON public.danus_sessions (status, session_date DESC);

CREATE INDEX IF NOT EXISTS idx_danus_participants_session_payment
  ON public.danus_participants (session_id, payment_status);

CREATE INDEX IF NOT EXISTS idx_fines_and_settlements_type_status
  ON public.fines_and_settlements (type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_division_type_status
  ON public.expenses_and_transfers (division_id, tx_type, status);

CREATE INDEX IF NOT EXISTS idx_expenses_status_created
  ON public.expenses_and_transfers (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_settlement_batches_wallet_status
  ON public.settlement_batches (source_wallet, status, created_at DESC);

-- ============================================================================
-- 1. RPC ATOMIK: BUAT SESI DANUS BARU
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_danus_session(
  p_title TEXT,
  p_session_date DATE,
  p_unit_price BIGINT DEFAULT NULL,
  p_late_fine_amount BIGINT DEFAULT NULL,
  p_capital_source TEXT DEFAULT 'INTI_CASH',
  p_capital_account_id UUID DEFAULT NULL,
  p_capital_amount BIGINT DEFAULT 0,
  p_capital_owner_name TEXT DEFAULT NULL,
  p_member_ids UUID[] DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_capital_account public.cash_accounts%ROWTYPE;
  v_clean_title TEXT;
  v_clean_owner_name TEXT;
  v_default_unit_price BIGINT := 60000;
  v_default_late_fine BIGINT := 30000;
  v_cutoff_time TEXT := '10:00';
  v_unit_price BIGINT;
  v_late_fine BIGINT;
  v_cutoff_at TIMESTAMPTZ;
  v_unique_member_ids UUID[];
  v_expected_count INT;
  v_active_count INT;
  v_session_id UUID;
  v_effective_capital_account_id UUID := NULL;
  v_new_capital_balance BIGINT := NULL;
BEGIN
  -- 1) Validasi aktor (DANUS atau INTI aktif)
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('DANUS', 'INTI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus DANUS atau INTI aktif yang dapat membuka sesi Danus.';
  END IF;

  -- 2) Validasi input dasar
  v_clean_title := trim(COALESCE(p_title, ''));
  IF length(v_clean_title) < 2 THEN
    RAISE EXCEPTION 'INVALID_TITLE: Judul sesi Danus wajib diisi minimal 2 karakter.';
  END IF;

  IF p_session_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_SESSION_DATE: Tanggal sesi Danus wajib diisi.';
  END IF;

  IF p_capital_source NOT IN ('INTI_CASH', 'PERSONAL_ADVANCE') THEN
    RAISE EXCEPTION 'INVALID_CAPITAL_SOURCE: Sumber modal harus INTI_CASH atau PERSONAL_ADVANCE.';
  END IF;

  IF p_capital_amount IS NULL OR p_capital_amount < 0 THEN
    RAISE EXCEPTION 'INVALID_CAPITAL_AMOUNT: Nominal modal harus >= Rp 0.';
  END IF;

  -- 3) Baca default konfigurasi dari app_settings
  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 60000)
  INTO v_default_unit_price
  FROM public.app_settings WHERE key = 'danus_unit_price';

  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 30000)
  INTO v_default_late_fine
  FROM public.app_settings WHERE key = 'danus_late_fine';

  SELECT COALESCE(NULLIF(trim(value), ''), '10:00')
  INTO v_cutoff_time
  FROM public.app_settings WHERE key = 'danus_cutoff_time';

  IF v_cutoff_time !~ '^\d{2}:\d{2}$' THEN
    v_cutoff_time := '10:00';
  END IF;

  v_unit_price := COALESCE(p_unit_price, v_default_unit_price);
  v_late_fine := COALESCE(p_late_fine_amount, v_default_late_fine);

  IF v_unit_price < 0 OR v_late_fine < 0 THEN
    RAISE EXCEPTION 'INVALID_PRICING: Harga paket dan nominal denda telat harus >= Rp 0.';
  END IF;

  -- Hitung cutoff presisi di zona waktu Asia/Jakarta (WIB)
  v_cutoff_at := ((p_session_date::TEXT || ' ' || v_cutoff_time)::TIMESTAMP AT TIME ZONE 'Asia/Jakarta');

  -- 4) Validasi daftar anggota aktif terpilih
  IF p_member_ids IS NULL OR array_length(p_member_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'EMPTY_PARTICIPANTS: Pilih minimal 1 anggota aktif sebagai peserta sesi Danus.';
  END IF;

  SELECT array_agg(DISTINCT mid) INTO v_unique_member_ids
  FROM unnest(p_member_ids) AS mid
  WHERE mid IS NOT NULL;

  v_expected_count := COALESCE(array_length(v_unique_member_ids, 1), 0);
  IF v_expected_count = 0 THEN
    RAISE EXCEPTION 'EMPTY_PARTICIPANTS: Daftar peserta tidak valid.';
  END IF;

  SELECT COUNT(*) INTO v_active_count
  FROM public.members
  WHERE id = ANY(v_unique_member_ids)
    AND status = 'ACTIVE';

  IF v_active_count <> v_expected_count THEN
    RAISE EXCEPTION 'INVALID_PARTICIPANTS: Semua peserta sesi Danus wajib berstatus ACTIVE.';
  END IF;

  -- 5) Proses sumber modal
  IF p_capital_source = 'INTI_CASH' THEN
    IF p_capital_account_id IS NULL THEN
      RAISE EXCEPTION 'CAPITAL_ACCOUNT_REQUIRED: Akun kas INTI_WALLET wajib dipilih untuk sumber modal Kas Inti.';
    END IF;

    SELECT * INTO v_capital_account
    FROM public.cash_accounts
    WHERE id = p_capital_account_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_capital_account.is_active OR v_capital_account.wallet_group <> 'INTI_WALLET' THEN
      RAISE EXCEPTION 'INVALID_CAPITAL_ACCOUNT: Akun modal harus berupa akun INTI_WALLET yang aktif.';
    END IF;

    IF v_capital_account.current_balance < p_capital_amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_CAPITAL_BALANCE: Saldo akun "%" (%) tidak mencukupi untuk modal sebesar %.',
        v_capital_account.name, v_capital_account.current_balance, p_capital_amount;
    END IF;

    v_new_capital_balance := v_capital_account.current_balance - p_capital_amount;
    UPDATE public.cash_accounts
    SET current_balance = v_new_capital_balance
    WHERE id = v_capital_account.id;

    v_effective_capital_account_id := v_capital_account.id;
    v_clean_owner_name := NULL;
  ELSE
    v_clean_owner_name := trim(COALESCE(p_capital_owner_name, ''));
    IF length(v_clean_owner_name) < 2 THEN
      RAISE EXCEPTION 'CAPITAL_OWNER_REQUIRED: Nama pemilik modal talangan pribadi wajib diisi minimal 2 karakter.';
    END IF;
    v_effective_capital_account_id := NULL;
  END IF;

  -- 6) Simpan sesi Danus baru berstatus OPEN
  INSERT INTO public.danus_sessions (
    title,
    session_date,
    cutoff_at,
    unit_price,
    late_fine_amount,
    capital_source,
    capital_account_id,
    capital_amount,
    capital_owner_name,
    status,
    created_by
  )
  VALUES (
    v_clean_title,
    p_session_date,
    v_cutoff_at,
    v_unit_price,
    v_late_fine,
    p_capital_source,
    v_effective_capital_account_id,
    p_capital_amount,
    v_clean_owner_name,
    'OPEN',
    p_actor_id
  )
  RETURNING id INTO v_session_id;

  -- 7) Masukkan seluruh peserta aktif terpilih
  INSERT INTO public.danus_participants (
    session_id,
    member_id,
    pickup_status,
    payment_status,
    amount_paid,
    fine_generated
  )
  SELECT
    v_session_id,
    mid,
    'PENDING',
    'UNPAID',
    0,
    false
  FROM unnest(v_unique_member_ids) AS mid;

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
    'CREATE_DANUS_SESSION',
    'danus_sessions',
    v_session_id,
    CASE
      WHEN p_capital_source = 'INTI_CASH' THEN jsonb_build_object(
        'capital_account_id', v_capital_account.id,
        'capital_account_previous_balance', v_capital_account.current_balance
      )
      ELSE NULL
    END,
    jsonb_build_object(
      'title', v_clean_title,
      'session_date', p_session_date,
      'cutoff_at', v_cutoff_at,
      'unit_price', v_unit_price,
      'late_fine_amount', v_late_fine,
      'capital_source', p_capital_source,
      'capital_account_id', v_effective_capital_account_id,
      'capital_amount', p_capital_amount,
      'capital_owner_name', v_clean_owner_name,
      'capital_account_new_balance', v_new_capital_balance,
      'participant_count', v_expected_count
    ),
    'Pembukaan sesi Danus baru: ' || v_clean_title
  );

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'cutoff_at', v_cutoff_at,
    'unit_price', v_unit_price,
    'late_fine_amount', v_late_fine,
    'participant_count', v_expected_count,
    'capital_amount', p_capital_amount,
    'capital_account_new_balance', v_new_capital_balance
  );
END;
$$;

-- ============================================================================
-- 2. RPC ATOMIK: UPDATE PENGAMBILAN &/ATAU PEMBAYARAN PESERTA DANUS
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

  -- Kunci baris peserta & sesi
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

  -- Catatan aturan: status FORFEITED tetap mewajibkan pembayaran unit_price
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

-- ============================================================================
-- 3. RPC ATOMIK: TUTUP SESI DANUS & REKONSILIASI MODAL
-- ============================================================================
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
  -- 1) Validasi aktor (DANUS atau INTI aktif)
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('DANUS', 'INTI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus DANUS atau INTI aktif yang dapat menutup sesi Danus.';
  END IF;

  -- 2) Kunci sesi Danus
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

  -- 3) Kunci seluruh peserta sesi & konversi peserta UNPAID menjadi DEBT + piutang/denda
  FOR v_participant IN
    SELECT *
    FROM public.danus_participants
    WHERE session_id = p_session_id
    ORDER BY id
    FOR UPDATE
  LOOP
    IF v_participant.payment_status = 'UNPAID' THEN
      -- Buat piutang DANUS_DEBT sebesar unit_price
      IF v_session.unit_price > 0 THEN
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
          v_participant.member_id,
          'DANUS_DEBT',
          v_participant.id,
          v_session.unit_price,
          v_session.unit_price,
          0,
          'UNPAID',
          'Piutang paket Danus sesi "' || v_session.title || '" (belum dibayar saat sesi ditutup)',
          p_actor_id
        );
      END IF;

      -- Jika lewat cutoff WIB dan belum kena denda telat, buat juga DANUS_LATE
      IF v_is_past_cutoff AND NOT v_participant.fine_generated AND v_session.late_fine_amount > 0 THEN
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
          v_participant.member_id,
          'DANUS_LATE',
          v_participant.id,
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

  -- 4) Hitung omzet kotor & rekonsiliasi modal
  SELECT COALESCE(SUM(amount_paid), 0)
  INTO v_total_gross_revenue
  FROM public.danus_participants
  WHERE session_id = p_session_id;

  v_capital_reimbursed := LEAST(v_total_gross_revenue, v_session.capital_amount);
  v_capital_shortfall := GREATEST(v_session.capital_amount - v_total_gross_revenue, 0);

  -- 5) Mutasi saldo pengembalian modal jika capital_reimbursed > 0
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

      -- Kunci kedua akun kas secara konsisten berdasarkan urutan UUID (anti-deadlock)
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

      UPDATE public.cash_accounts
      SET current_balance = v_new_danus_balance
      WHERE id = v_danus_account.id;

      UPDATE public.cash_accounts
      SET current_balance = v_new_capital_balance
      WHERE id = v_capital_account.id;
    ELSE
      -- PERSONAL_ADVANCE: potong saldo DANUS_WALLET untuk dikembalikan ke pemilik talangan pribadi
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
      UPDATE public.cash_accounts
      SET current_balance = v_new_danus_balance
      WHERE id = v_danus_account.id;
    END IF;
  END IF;

  -- 6) Jika sesi rugi (Omzet < Modal), catat jurnal DANUS_CAPITAL_SHORTFALL berstatus APPROVED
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

  -- 7) Tutup sesi Danus
  UPDATE public.danus_sessions
  SET total_gross_revenue = v_total_gross_revenue,
      capital_reimbursed = v_capital_reimbursed,
      capital_shortfall = v_capital_shortfall,
      status = 'CLOSED',
      closed_at = now()
  WHERE id = v_session.id;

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
-- 4. RPC ATOMIK: BUAT DENDA MANUAL (KHUSUS INTI AKTIF SESUAI AGENTS.MD)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_manual_fine(
  p_member_id UUID,
  p_amount BIGINT,
  p_notes TEXT,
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
  v_clean_notes TEXT;
  v_fine_id UUID;
BEGIN
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat membuat denda manual.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Nominal denda harus lebih dari Rp 0.';
  END IF;

  v_clean_notes := trim(COALESCE(p_notes, ''));
  IF length(v_clean_notes) < 3 THEN
    RAISE EXCEPTION 'NOTES_REQUIRED: Keterangan denda manual wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_member
  FROM public.members
  WHERE id = p_member_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: Anggota tidak ditemukan.';
  END IF;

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
    'MANUAL_FINE',
    NULL,
    p_amount,
    p_amount,
    0,
    'UNPAID',
    v_clean_notes,
    p_actor_id
  )
  RETURNING id INTO v_fine_id;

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
    'CREATE_MANUAL_FINE',
    'fines_and_settlements',
    v_fine_id,
    NULL,
    jsonb_build_object(
      'member_id', p_member_id,
      'member_name', v_member.full_name,
      'type', 'MANUAL_FINE',
      'amount', p_amount,
      'notes', v_clean_notes
    ),
    v_clean_notes
  );

  RETURN jsonb_build_object(
    'fine_id', v_fine_id,
    'member_id', p_member_id,
    'amount', p_amount,
    'status', 'UNPAID'
  );
END;
$$;

-- ============================================================================
-- 5. RPC ATOMIK: KERINGANAN (ADJUST) ATAU PENGHAPUSAN (WRITTEN_OFF) DENDA
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_adjust_or_writeoff_fine(
  p_fine_id UUID,
  p_action TEXT,
  p_adjusted_amount BIGINT,
  p_notes TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_fine public.fines_and_settlements%ROWTYPE;
  v_clean_notes TEXT;
  v_new_adjusted BIGINT;
  v_new_status TEXT;
  v_combined_notes TEXT;
BEGIN
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat mengubah atau menghapus denda/piutang.';
  END IF;

  IF p_action NOT IN ('ADJUST', 'WRITTEN_OFF') THEN
    RAISE EXCEPTION 'INVALID_ACTION: Aksi harus ADJUST atau WRITTEN_OFF.';
  END IF;

  v_clean_notes := trim(COALESCE(p_notes, ''));
  IF length(v_clean_notes) < 3 THEN
    RAISE EXCEPTION 'NOTES_REQUIRED: Alasan penyesuaian/penghapusan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_fine
  FROM public.fines_and_settlements
  WHERE id = p_fine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FINE_NOT_FOUND: Data denda/piutang tidak ditemukan.';
  END IF;

  IF v_fine.status NOT IN ('UNPAID', 'PARTIAL') THEN
    RAISE EXCEPTION 'FINE_ALREADY_CLOSED: Tagihan ini sudah berstatus % dan tidak dapat diubah.', v_fine.status;
  END IF;

  IF p_action = 'ADJUST' THEN
    IF p_adjusted_amount IS NULL OR p_adjusted_amount < v_fine.paid_amount THEN
      RAISE EXCEPTION 'INVALID_ADJUSTED_AMOUNT: Nominal penyesuaian tidak boleh kurang dari nominal yang sudah dibayar (%).', v_fine.paid_amount;
    END IF;

    v_new_adjusted := p_adjusted_amount;
    IF v_fine.paid_amount >= v_new_adjusted THEN
      v_new_status := 'PAID';
    ELSIF v_fine.paid_amount > 0 THEN
      v_new_status := 'PARTIAL';
    ELSE
      v_new_status := 'UNPAID';
    END IF;

    v_combined_notes := trim(COALESCE(v_fine.notes, '') || ' [Penyesuaian INTI: ' || v_clean_notes || ']');
  ELSE
    v_new_adjusted := v_fine.adjusted_amount;
    v_new_status := 'WRITTEN_OFF';
    v_combined_notes := trim(COALESCE(v_fine.notes, '') || ' [Write-off INTI: ' || v_clean_notes || ']');
  END IF;

  UPDATE public.fines_and_settlements
  SET adjusted_amount = v_new_adjusted,
      status = v_new_status,
      notes = v_combined_notes
  WHERE id = v_fine.id;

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
    CASE WHEN p_action = 'WRITTEN_OFF' THEN 'WRITEOFF_FINE' ELSE 'ADJUST_FINE' END,
    'fines_and_settlements',
    v_fine.id,
    jsonb_build_object(
      'adjusted_amount', v_fine.adjusted_amount,
      'paid_amount', v_fine.paid_amount,
      'status', v_fine.status
    ),
    jsonb_build_object(
      'adjusted_amount', v_new_adjusted,
      'paid_amount', v_fine.paid_amount,
      'status', v_new_status,
      'notes', v_clean_notes
    ),
    v_clean_notes
  );

  RETURN jsonb_build_object(
    'fine_id', v_fine.id,
    'adjusted_amount', v_new_adjusted,
    'status', v_new_status
  );
END;
$$;

-- ============================================================================
-- 6. RPC ATOMIK: PENGAJUAN PENGELUARAN RAB, REIMBURSE & PINDAH BUKU
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_expense_or_transfer(
  p_tx_type TEXT,
  p_division_id UUID,
  p_source_account_id UUID,
  p_target_account_id UUID,
  p_amount BIGINT,
  p_description TEXT,
  p_receipt_image_path TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_division public.divisions%ROWTYPE;
  v_source_account public.cash_accounts%ROWTYPE;
  v_target_account public.cash_accounts%ROWTYPE;
  v_clean_desc TEXT;
  v_clean_receipt TEXT;
  v_used_rab BIGINT := 0;
  v_remaining_rab BIGINT := 0;
  v_tx_id UUID;
BEGIN
  IF p_tx_type NOT IN ('RAB_EXPENSE', 'REIMBURSE_REQUEST', 'INTERNAL_TRANSFER') THEN
    RAISE EXCEPTION 'INVALID_TX_TYPE: Jenis transaksi harus RAB_EXPENSE, REIMBURSE_REQUEST, atau INTERNAL_TRANSFER.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Nominal transaksi harus lebih dari Rp 0.';
  END IF;

  v_clean_desc := trim(COALESCE(p_description, ''));
  IF length(v_clean_desc) < 3 THEN
    RAISE EXCEPTION 'DESCRIPTION_REQUIRED: Deskripsi transaksi wajib diisi minimal 3 karakter.';
  END IF;

  v_clean_receipt := NULLIF(trim(COALESCE(p_receipt_image_path, '')), '');

  -- Validasi aktor
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Akun pengurus tidak aktif atau tidak ditemukan.';
  END IF;

  IF p_tx_type IN ('RAB_EXPENSE', 'REIMBURSE_REQUEST') THEN
    IF v_actor.role NOT IN ('INTI', 'DIVISI') THEN
      RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DIVISI aktif yang dapat mengajukan pengeluaran RAB/Reimburse.';
    END IF;

    IF p_division_id IS NULL THEN
      RAISE EXCEPTION 'DIVISION_REQUIRED: Divisi wajib dipilih untuk pengeluaran RAB/Reimburse.';
    END IF;

    IF v_actor.role = 'DIVISI' AND v_actor.division_id <> p_division_id THEN
      RAISE EXCEPTION 'FORBIDDEN_DIVISION: Pengurus divisi hanya dapat mengajukan RAB/Reimburse untuk divisinya sendiri.';
    END IF;

    IF v_clean_receipt IS NULL THEN
      RAISE EXCEPTION 'RECEIPT_REQUIRED: Foto struk bukti terkompresi wajib diunggah untuk RAB/Reimburse.';
    END IF;

    -- Kunci baris divisi untuk mencegah race condition batas pagu RAB
    SELECT * INTO v_division
    FROM public.divisions
    WHERE id = p_division_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_division.is_active THEN
      RAISE EXCEPTION 'DIVISION_NOT_FOUND: Divisi tidak ditemukan atau nonaktif.';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_used_rab
    FROM public.expenses_and_transfers
    WHERE division_id = p_division_id
      AND tx_type IN ('RAB_EXPENSE', 'REIMBURSE_REQUEST')
      AND status IN ('PENDING', 'APPROVED');

    v_remaining_rab := v_division.rab_budget - v_used_rab;
    IF p_amount > v_remaining_rab THEN
      RAISE EXCEPTION 'RAB_BUDGET_EXCEEDED: Pengajuan (%) melebihi sisa pagu RAB divisi "%" (Sisa: %).',
        p_amount, v_division.name, GREATEST(0, v_remaining_rab);
    END IF;

    -- Validasi opsional source_account_id bila dipilih saat pengajuan
    IF p_source_account_id IS NOT NULL THEN
      SELECT * INTO v_source_account
      FROM public.cash_accounts
      WHERE id = p_source_account_id;

      IF NOT FOUND OR NOT v_source_account.is_active THEN
        RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun kas sumber tidak ditemukan atau nonaktif.';
      END IF;
    END IF;

    INSERT INTO public.expenses_and_transfers (
      tx_type,
      division_id,
      source_account_id,
      target_account_id,
      amount,
      description,
      receipt_image_path,
      status,
      requested_by
    )
    VALUES (
      p_tx_type,
      p_division_id,
      p_source_account_id,
      NULL,
      p_amount,
      v_clean_desc,
      v_clean_receipt,
      'PENDING',
      p_actor_id
    )
    RETURNING id INTO v_tx_id;

  ELSE
    -- INTERNAL_TRANSFER: khusus INTI aktif
    IF v_actor.role <> 'INTI' THEN
      RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat membuat pindah buku (INTERNAL_TRANSFER).';
    END IF;

    IF p_source_account_id IS NULL OR p_target_account_id IS NULL THEN
      RAISE EXCEPTION 'ACCOUNTS_REQUIRED: Akun sumber dan akun tujuan wajib dipilih untuk pindah buku.';
    END IF;

    IF p_source_account_id = p_target_account_id THEN
      RAISE EXCEPTION 'SAME_ACCOUNT: Akun sumber dan akun tujuan tidak boleh sama.';
    END IF;

    IF p_source_account_id < p_target_account_id THEN
      SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = p_source_account_id FOR UPDATE;
      SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = p_target_account_id FOR UPDATE;
    ELSE
      SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = p_target_account_id FOR UPDATE;
      SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = p_source_account_id FOR UPDATE;
    END IF;

    IF v_source_account.id IS NULL OR NOT v_source_account.is_active THEN
      RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun sumber tidak ditemukan atau nonaktif.';
    END IF;

    IF v_target_account.id IS NULL OR NOT v_target_account.is_active THEN
      RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun tujuan tidak ditemukan atau nonaktif.';
    END IF;

    IF v_source_account.current_balance < p_amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_SOURCE_BALANCE: Saldo akun sumber "%" (%) tidak mencukupi untuk pindah buku sebesar %.',
        v_source_account.name, v_source_account.current_balance, p_amount;
    END IF;

    INSERT INTO public.expenses_and_transfers (
      tx_type,
      division_id,
      source_account_id,
      target_account_id,
      amount,
      description,
      receipt_image_path,
      status,
      requested_by
    )
    VALUES (
      'INTERNAL_TRANSFER',
      NULL,
      p_source_account_id,
      p_target_account_id,
      p_amount,
      v_clean_desc,
      v_clean_receipt,
      'PENDING',
      p_actor_id
    )
    RETURNING id INTO v_tx_id;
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
    'CREATE_' || p_tx_type,
    'expenses_and_transfers',
    v_tx_id,
    NULL,
    jsonb_build_object(
      'tx_type', p_tx_type,
      'division_id', CASE WHEN p_tx_type = 'INTERNAL_TRANSFER' THEN NULL ELSE p_division_id END,
      'source_account_id', p_source_account_id,
      'target_account_id', CASE WHEN p_tx_type = 'INTERNAL_TRANSFER' THEN p_target_account_id ELSE NULL END,
      'amount', p_amount,
      'status', 'PENDING',
      'has_receipt', v_clean_receipt IS NOT NULL
    ),
    v_clean_desc
  );

  RETURN jsonb_build_object(
    'tx_id', v_tx_id,
    'tx_type', p_tx_type,
    'amount', p_amount,
    'status', 'PENDING'
  );
END;
$$;

-- ============================================================================
-- 7. RPC ATOMIK: SETUJUI PENGELUARAN RAB / REIMBURSE / PINDAH BUKU (KHUSUS INTI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_approve_expense_or_transfer(
  p_tx_id UUID,
  p_source_account_id UUID DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_tx public.expenses_and_transfers%ROWTYPE;
  v_source_account public.cash_accounts%ROWTYPE;
  v_target_account public.cash_accounts%ROWTYPE;
  v_effective_source_id UUID;
  v_new_source_balance BIGINT;
  v_new_target_balance BIGINT := NULL;
BEGIN
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat menyetujui pengeluaran atau pindah buku.';
  END IF;

  SELECT * INTO v_tx
  FROM public.expenses_and_transfers
  WHERE id = p_tx_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TX_NOT_FOUND: Data transaksi tidak ditemukan.';
  END IF;

  IF v_tx.status <> 'PENDING' THEN
    RAISE EXCEPTION 'TX_NOT_PENDING: Transaksi ini sudah berstatus %.', v_tx.status;
  END IF;

  IF v_tx.tx_type NOT IN ('RAB_EXPENSE', 'REIMBURSE_REQUEST', 'INTERNAL_TRANSFER') THEN
    RAISE EXCEPTION 'UNSUPPORTED_TX_TYPE: Jenis transaksi % tidak dapat disetujui melalui fungsi ini.', v_tx.tx_type;
  END IF;

  IF v_tx.tx_type = 'INTERNAL_TRANSFER' THEN
    v_effective_source_id := v_tx.source_account_id;
    IF v_effective_source_id IS NULL OR v_tx.target_account_id IS NULL THEN
      RAISE EXCEPTION 'ACCOUNTS_MISSING: Akun sumber atau tujuan pindah buku tidak lengkap.';
    END IF;
    IF v_effective_source_id = v_tx.target_account_id THEN
      RAISE EXCEPTION 'SAME_ACCOUNT: Akun sumber dan akun tujuan tidak boleh sama.';
    END IF;

    -- Kunci kedua akun kas dalam urutan UUID konsisten (anti-deadlock)
    IF v_effective_source_id < v_tx.target_account_id THEN
      SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = v_effective_source_id FOR UPDATE;
      SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = v_tx.target_account_id FOR UPDATE;
    ELSE
      SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = v_tx.target_account_id FOR UPDATE;
      SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = v_effective_source_id FOR UPDATE;
    END IF;

    IF v_source_account.id IS NULL OR NOT v_source_account.is_active THEN
      RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun sumber tidak ditemukan atau nonaktif.';
    END IF;
    IF v_target_account.id IS NULL OR NOT v_target_account.is_active THEN
      RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun tujuan tidak ditemukan atau nonaktif.';
    END IF;

    IF v_source_account.current_balance < v_tx.amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_SOURCE_BALANCE: Saldo akun sumber "%" (%) tidak mencukupi untuk nominal %.',
        v_source_account.name, v_source_account.current_balance, v_tx.amount;
    END IF;

    v_new_source_balance := v_source_account.current_balance - v_tx.amount;
    v_new_target_balance := v_target_account.current_balance + v_tx.amount;

    UPDATE public.cash_accounts SET current_balance = v_new_source_balance WHERE id = v_source_account.id;
    UPDATE public.cash_accounts SET current_balance = v_new_target_balance WHERE id = v_target_account.id;
  ELSE
    v_effective_source_id := COALESCE(p_source_account_id, v_tx.source_account_id);
    IF v_effective_source_id IS NULL THEN
      RAISE EXCEPTION 'SOURCE_ACCOUNT_REQUIRED: Pilih akun kas sumber pencairan dana.';
    END IF;

    SELECT * INTO v_source_account
    FROM public.cash_accounts
    WHERE id = v_effective_source_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_source_account.is_active THEN
      RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun kas sumber tidak ditemukan atau nonaktif.';
    END IF;

    IF v_source_account.current_balance < v_tx.amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_SOURCE_BALANCE: Saldo akun sumber "%" (%) tidak mencukupi untuk pengeluaran sebesar %.',
        v_source_account.name, v_source_account.current_balance, v_tx.amount;
    END IF;

    v_new_source_balance := v_source_account.current_balance - v_tx.amount;
    UPDATE public.cash_accounts SET current_balance = v_new_source_balance WHERE id = v_source_account.id;
  END IF;

  UPDATE public.expenses_and_transfers
  SET source_account_id = v_effective_source_id,
      status = 'APPROVED',
      approved_by = p_actor_id,
      approved_at = now()
  WHERE id = v_tx.id;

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
    'APPROVE_' || v_tx.tx_type,
    'expenses_and_transfers',
    v_tx.id,
    jsonb_build_object(
      'status', 'PENDING',
      'source_previous_balance', v_source_account.current_balance,
      'target_previous_balance', CASE WHEN v_tx.tx_type = 'INTERNAL_TRANSFER' THEN v_target_account.current_balance ELSE NULL END
    ),
    jsonb_build_object(
      'status', 'APPROVED',
      'tx_type', v_tx.tx_type,
      'source_account_id', v_effective_source_id,
      'target_account_id', v_tx.target_account_id,
      'amount', v_tx.amount,
      'source_new_balance', v_new_source_balance,
      'target_new_balance', v_new_target_balance
    ),
    'Persetujuan transaksi ' || v_tx.tx_type || ' oleh Bendahara Inti'
  );

  RETURN jsonb_build_object(
    'tx_id', v_tx.id,
    'tx_type', v_tx.tx_type,
    'status', 'APPROVED',
    'amount', v_tx.amount,
    'source_new_balance', v_new_source_balance,
    'target_new_balance', v_new_target_balance
  );
END;
$$;

-- ============================================================================
-- 8. RPC ATOMIK: TOLAK PENGELUARAN RAB / REIMBURSE / PINDAH BUKU (KHUSUS INTI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_reject_expense_or_transfer(
  p_tx_id UUID,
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
  v_tx public.expenses_and_transfers%ROWTYPE;
  v_reason TEXT;
  v_old_receipt_path TEXT;
BEGIN
  v_reason := trim(COALESCE(p_void_reason, ''));
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'REJECT_REASON_REQUIRED: Alasan penolakan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat menolak pengajuan.';
  END IF;

  SELECT * INTO v_tx
  FROM public.expenses_and_transfers
  WHERE id = p_tx_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TX_NOT_FOUND: Data transaksi tidak ditemukan.';
  END IF;

  IF v_tx.status <> 'PENDING' THEN
    RAISE EXCEPTION 'TX_NOT_PENDING: Transaksi ini sudah berstatus %.', v_tx.status;
  END IF;

  v_old_receipt_path := v_tx.receipt_image_path;

  UPDATE public.expenses_and_transfers
  SET status = 'REJECTED',
      void_reason = v_reason,
      approved_by = p_actor_id,
      approved_at = now(),
      receipt_image_path = NULL
  WHERE id = v_tx.id;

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
    'REJECT_' || v_tx.tx_type,
    'expenses_and_transfers',
    v_tx.id,
    jsonb_build_object(
      'status', 'PENDING',
      'amount', v_tx.amount,
      'receipt_image_path', v_old_receipt_path
    ),
    jsonb_build_object(
      'status', 'REJECTED',
      'void_reason', v_reason
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'tx_id', v_tx.id,
    'status', 'REJECTED',
    'receipt_image_path', v_old_receipt_path
  );
END;
$$;

-- ============================================================================
-- 9. RPC ATOMIK: SETORAN PROFIT DANUS (DANUS_WALLET -> INTI_WALLET)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_danus_settlement_batch(
  p_source_account_id UUID,
  p_target_account_id UUID,
  p_amount BIGINT,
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
  v_clean_proof TEXT;
  v_pending_total BIGINT := 0;
  v_available_balance BIGINT := 0;
  v_batch_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Nominal setoran profit Danus harus lebih dari Rp 0.';
  END IF;

  IF p_method NOT IN ('TRANSFER_JAGO', 'CASH_EMERGENCY_INTI') THEN
    RAISE EXCEPTION 'INVALID_METHOD: Metode setoran harus TRANSFER_JAGO atau CASH_EMERGENCY_INTI.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('DANUS', 'INTI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus DANUS atau INTI aktif yang dapat mengajukan setoran profit Danus.';
  END IF;

  v_clean_proof := NULLIF(trim(COALESCE(p_proof_image_path, '')), '');

  IF p_method = 'TRANSFER_JAGO' AND v_clean_proof IS NULL THEN
    RAISE EXCEPTION 'PROOF_REQUIRED: Setoran Transfer Bank Jago wajib menyertakan 1 foto bukti transfer.';
  END IF;

  IF p_method = 'CASH_EMERGENCY_INTI' AND v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_EMERGENCY_CASH: Mode darurat Terima Tunai Langsung hanya boleh dilakukan oleh role INTI.';
  END IF;

  SELECT * INTO v_source_account
  FROM public.cash_accounts
  WHERE id = p_source_account_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_source_account.is_active OR v_source_account.wallet_group <> 'DANUS_WALLET' THEN
    RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun sumber harus berupa akun DANUS_WALLET yang aktif.';
  END IF;

  SELECT * INTO v_target_account
  FROM public.cash_accounts
  WHERE id = p_target_account_id;

  IF NOT FOUND OR NOT v_target_account.is_active OR v_target_account.wallet_group <> 'INTI_WALLET' THEN
    RAISE EXCEPTION 'INVALID_TARGET_ACCOUNT: Akun tujuan harus berupa akun INTI_WALLET yang aktif.';
  END IF;

  IF p_method = 'CASH_EMERGENCY_INTI' AND v_target_account.account_type <> 'CASH' THEN
    RAISE EXCEPTION 'EMERGENCY_CASH_REQUIRES_CASH_ACCOUNT: Mode darurat Terima Tunai Langsung wajib diarahkan ke akun INTI_WALLET bertipe CASH.';
  END IF;

  -- Pastikan tidak melebihi saldo DANUS_WALLET dikurangi batch PENDING yang sedang berjalan
  SELECT COALESCE(SUM(total_amount), 0)
  INTO v_pending_total
  FROM public.settlement_batches
  WHERE source_account_id = p_source_account_id
    AND status = 'PENDING';

  v_available_balance := v_source_account.current_balance - v_pending_total;
  IF p_amount > v_available_balance THEN
    RAISE EXCEPTION 'INSUFFICIENT_DANUS_BALANCE: Nominal (%) melebihi saldo tersedia akun "%" (%).',
      p_amount, v_source_account.name, GREATEST(0, v_available_balance);
  END IF;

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
    'DANUS_WALLET',
    NULL,
    v_source_account.id,
    v_target_account.id,
    p_actor_id,
    p_amount,
    0,
    p_amount,
    p_method,
    v_clean_proof,
    'PENDING'
  )
  RETURNING id INTO v_batch_id;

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
    'CREATE_DANUS_SETTLEMENT_BATCH',
    'settlement_batches',
    v_batch_id,
    NULL,
    jsonb_build_object(
      'source_wallet', 'DANUS_WALLET',
      'source_account_id', v_source_account.id,
      'target_account_id', v_target_account.id,
      'method', p_method,
      'total_amount', p_amount,
      'has_proof', v_clean_proof IS NOT NULL
    ),
    'Pengajuan batch setoran profit bersih Danus ke Inti'
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch_id,
    'total_amount', p_amount,
    'status', 'PENDING'
  );
END;
$$;

-- ============================================================================
-- 10. PERBARUI RPC APPROVE SETTLEMENT BATCH (DUKUNG DIVISI_WALLET & DANUS_WALLET)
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
  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat menyetujui setoran.';
  END IF;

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

  -- Kunci kedua akun kas secara konsisten berdasarkan urutan UUID (anti-deadlock)
  IF v_batch.source_account_id < p_target_account_id THEN
    SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = v_batch.source_account_id FOR UPDATE;
    SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = p_target_account_id FOR UPDATE;
  ELSE
    SELECT * INTO v_target_account FROM public.cash_accounts WHERE id = p_target_account_id FOR UPDATE;
    SELECT * INTO v_source_account FROM public.cash_accounts WHERE id = v_batch.source_account_id FOR UPDATE;
  END IF;

  IF v_source_account.id IS NULL OR NOT v_source_account.is_active OR v_source_account.wallet_group <> v_batch.source_wallet THEN
    RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun sumber % tidak ditemukan atau nonaktif.', v_batch.source_wallet;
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

  v_new_source_balance := v_source_account.current_balance - v_batch.total_amount;
  v_new_target_balance := v_target_account.current_balance + v_net_received;

  UPDATE public.cash_accounts
  SET current_balance = v_new_source_balance
  WHERE id = v_source_account.id;

  UPDATE public.cash_accounts
  SET current_balance = v_new_target_balance
  WHERE id = v_target_account.id;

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

  UPDATE public.settlement_batches
  SET target_account_id = v_target_account.id,
      admin_fee_deduction = v_admin_fee,
      net_received = v_net_received,
      status = 'APPROVED',
      verified_by = p_actor_id,
      verified_at = now()
  WHERE id = v_batch.id;

  IF v_batch.source_wallet = 'DIVISI_WALLET' THEN
    UPDATE public.member_payments
    SET status = 'VERIFIED_INTI'
    WHERE settlement_batch_id = v_batch.id
      AND status = 'SUBMITTED_TO_INTI';

    GET DIAGNOSTICS v_updated_payments = ROW_COUNT;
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
    'APPROVE_SETTLEMENT_BATCH',
    'settlement_batches',
    v_batch.id,
    jsonb_build_object(
      'source_wallet', v_batch.source_wallet,
      'status', v_batch.status,
      'source_previous_balance', v_source_account.current_balance,
      'target_previous_balance', v_target_account.current_balance
    ),
    jsonb_build_object(
      'source_wallet', v_batch.source_wallet,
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
    'Persetujuan batch setoran Tahap 2 (' || v_batch.source_wallet || ') oleh Bendahara Inti'
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch.id,
    'source_wallet', v_batch.source_wallet,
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
-- HAK AKSES FUNGSI RPC FASE 3 (HANYA service_role)
-- ============================================================================
REVOKE ALL ON FUNCTION public.rpc_create_danus_session(TEXT, DATE, BIGINT, BIGINT, TEXT, UUID, BIGINT, TEXT, UUID[], UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_record_danus_participant(UUID, TEXT, BOOLEAN, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_close_danus_session(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_create_manual_fine(UUID, BIGINT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_adjust_or_writeoff_fine(UUID, TEXT, BIGINT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_create_expense_or_transfer(TEXT, UUID, UUID, UUID, BIGINT, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_approve_expense_or_transfer(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_reject_expense_or_transfer(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_create_danus_settlement_batch(UUID, UUID, BIGINT, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_approve_settlement_batch(UUID, UUID, BIGINT, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_create_danus_session(TEXT, DATE, BIGINT, BIGINT, TEXT, UUID, BIGINT, TEXT, UUID[], UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_record_danus_participant(UUID, TEXT, BOOLEAN, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_close_danus_session(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_create_manual_fine(UUID, BIGINT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_adjust_or_writeoff_fine(UUID, TEXT, BIGINT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_create_expense_or_transfer(TEXT, UUID, UUID, UUID, BIGINT, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_approve_expense_or_transfer(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_reject_expense_or_transfer(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_create_danus_settlement_batch(UUID, UUID, BIGINT, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_approve_settlement_batch(UUID, UUID, BIGINT, UUID) TO service_role;
