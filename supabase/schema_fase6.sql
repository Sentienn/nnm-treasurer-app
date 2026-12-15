-- ============================================================================
-- SISTEM MANAJEMEN KEUANGAN ORGANISASI (PERIODE 7 BULAN)
-- Fase 6: Perombakan Modul Pengeluaran RAB, Paket Reimburse Multi-Item Divisi,
--         Audit Parsial Item-by-Item INTI & Integritas Pagu RAB
-- Idempoten: Aman dijalankan ulang di Supabase SQL Editor.
-- ============================================================================

-- ============================================================================
-- 1. PASTIKAN KOLOM PLAFON PAGU RAB PADA TABEL DIVISIONS
-- ============================================================================
ALTER TABLE public.divisions
  ADD COLUMN IF NOT EXISTS rab_budget BIGINT NOT NULL DEFAULT 0 CHECK (rab_budget >= 0);

-- ============================================================================
-- 2. TABEL HEADER PAKET PENGELUARAN / REIMBURSE (EXPENSE_BATCHES)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.expense_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  division_id UUID NOT NULL REFERENCES public.divisions(id),
  submitted_by UUID NOT NULL REFERENCES public.users(id),
  title TEXT NOT NULL CHECK (length(trim(title)) >= 3),
  expense_type TEXT NOT NULL CHECK (expense_type IN ('RAB_EXPENSE', 'REIMBURSE_REQUEST')),
  payee_name TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'PARTIAL_APPROVED', 'APPROVED', 'REJECTED')
  ),
  requested_total BIGINT NOT NULL DEFAULT 0 CHECK (requested_total >= 0),
  approved_total BIGINT NOT NULL DEFAULT 0 CHECK (approved_total >= 0),
  source_account_id UUID NULL REFERENCES public.cash_accounts(id),
  override_budget_note TEXT NULL,
  approved_by UUID NULL REFERENCES public.users(id),
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. TABEL DETAIL ITEM PAKET PENGELUARAN (EXPENSE_BATCH_ITEMS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.expense_batch_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.expense_batches(id) ON DELETE RESTRICT,
  item_name TEXT NOT NULL CHECK (length(trim(item_name)) >= 2),
  description TEXT NULL,
  expense_date DATE NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  receipt_url TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  rejection_reason TEXT NULL,
  reviewed_by UUID NULL REFERENCES public.users(id),
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_expense_batch_items_rejection_reason CHECK (
    status <> 'REJECTED'
    OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) >= 3)
  )
);

-- ============================================================================
-- 4. INDEKS PERFORMA FASE 6
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_expense_batches_division_status
  ON public.expense_batches (division_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_expense_batches_status_created
  ON public.expense_batches (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_expense_batches_source_account
  ON public.expense_batches (source_account_id);

CREATE INDEX IF NOT EXISTS idx_expense_batch_items_batch_id
  ON public.expense_batch_items (batch_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_expense_batch_items_status
  ON public.expense_batch_items (status);

-- ============================================================================
-- 5. TRIGGER INTEGRITAS AKUNTANSI:
--    - DILARANG HARD DELETE PADA EXPENSE_BATCHES & EXPENSE_BATCH_ITEMS
--    - KUNCI ITEM BERSTATUS APPROVED AGAR TIDAK BISA DIUBAH KEMBALI
-- ============================================================================
CREATE OR REPLACE FUNCTION public.trg_prevent_expense_hard_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'HARD_DELETE_FORBIDDEN: Data transaksi pengeluaran tidak boleh dihapus permanen.';
END;
$$;

DROP TRIGGER IF EXISTS prevent_delete_expense_batches ON public.expense_batches;
CREATE TRIGGER prevent_delete_expense_batches
  BEFORE DELETE ON public.expense_batches
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_prevent_expense_hard_delete();

DROP TRIGGER IF EXISTS prevent_delete_expense_batch_items ON public.expense_batch_items;
CREATE TRIGGER prevent_delete_expense_batch_items
  BEFORE DELETE ON public.expense_batch_items
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_prevent_expense_hard_delete();

CREATE OR REPLACE FUNCTION public.trg_lock_approved_expense_item()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'APPROVED' THEN
    RAISE EXCEPTION 'ITEM_LOCKED_APPROVED: Item pengeluaran yang sudah berstatus APPROVED terkunci dan tidak dapat diubah tanpa transaksi pembalik.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lock_approved_expense_batch_items ON public.expense_batch_items;
CREATE TRIGGER lock_approved_expense_batch_items
  BEFORE UPDATE ON public.expense_batch_items
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_lock_approved_expense_item();

-- ============================================================================
-- 6. AKTIFKAN RLS & HAK AKSES (HANYA service_role)
-- ============================================================================
ALTER TABLE public.expense_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_batch_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.expense_batches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.expense_batch_items FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.expense_batches TO service_role;
GRANT ALL ON TABLE public.expense_batch_items TO service_role;

-- ============================================================================
-- 7. RPC ATOMIK: AJUKAN PAKET PENGELUARAN RAB / REIMBURSE MULTI-ITEM
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_expense_batch(
  p_division_id UUID,
  p_title TEXT,
  p_expense_type TEXT,
  p_payee_name TEXT,
  p_items JSONB,
  p_override_budget_note TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_division public.divisions%ROWTYPE;
  v_clean_title TEXT;
  v_clean_payee TEXT;
  v_clean_override TEXT;
  v_item JSONB;
  v_item_name TEXT;
  v_item_desc TEXT;
  v_item_date DATE;
  v_item_amount BIGINT;
  v_item_receipt TEXT;
  v_item_count INT := 0;
  v_requested_total BIGINT := 0;
  v_legacy_used BIGINT := 0;
  v_batch_used BIGINT := 0;
  v_total_committed BIGINT := 0;
  v_remaining_rab BIGINT := 0;
  v_is_budget_override BOOLEAN := false;
  v_batch_id UUID;
BEGIN
  -- 1) Validasi aktor (hanya INTI & DIVISI aktif; DANUS dilarang sesuai Opsi 1)
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DIVISI aktif yang dapat mengajukan paket pengeluaran/reimburse.';
  END IF;

  -- 2) Validasi header
  IF p_expense_type NOT IN ('RAB_EXPENSE', 'REIMBURSE_REQUEST') THEN
    RAISE EXCEPTION 'INVALID_EXPENSE_TYPE: Jenis pengajuan harus RAB_EXPENSE atau REIMBURSE_REQUEST.';
  END IF;

  IF p_division_id IS NULL THEN
    RAISE EXCEPTION 'DIVISION_REQUIRED: Divisi wajib dipilih.';
  END IF;

  IF v_actor.role = 'DIVISI' AND v_actor.division_id IS DISTINCT FROM p_division_id THEN
    RAISE EXCEPTION 'FORBIDDEN_DIVISION: Pengurus divisi hanya dapat mengajukan paket untuk divisinya sendiri.';
  END IF;

  v_clean_title := trim(COALESCE(p_title, ''));
  IF length(v_clean_title) < 3 THEN
    RAISE EXCEPTION 'INVALID_TITLE: Nama paket/kegiatan belanja wajib diisi minimal 3 karakter.';
  END IF;

  v_clean_payee := NULLIF(trim(COALESCE(p_payee_name, '')), '');
  IF p_expense_type = 'REIMBURSE_REQUEST' AND (v_clean_payee IS NULL OR length(v_clean_payee) < 2) THEN
    RAISE EXCEPTION 'PAYEE_REQUIRED: Nama anggota/penerima pencairan wajib diisi untuk pengajuan reimburse talangan.';
  END IF;

  v_clean_override := NULLIF(trim(COALESCE(p_override_budget_note, '')), '');

  -- 3) Validasi array item
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_ITEMS: Paket pengajuan wajib berisi minimal 1 item belanja.';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_name := trim(COALESCE(v_item->>'item_name', ''));
    IF length(v_item_name) < 2 THEN
      RAISE EXCEPTION 'INVALID_ITEM_NAME: Nama setiap item belanja wajib diisi minimal 2 karakter.';
    END IF;

    BEGIN
      v_item_date := (v_item->>'expense_date')::DATE;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INVALID_ITEM_DATE: Tanggal nota untuk item "%" tidak valid.', v_item_name;
    END;

    IF v_item_date IS NULL THEN
      RAISE EXCEPTION 'INVALID_ITEM_DATE: Tanggal nota untuk item "%" wajib diisi.', v_item_name;
    END IF;

    BEGIN
      v_item_amount := (v_item->>'amount')::BIGINT;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INVALID_ITEM_AMOUNT: Nominal untuk item "%" harus berupa bilangan bulat Rupiah.', v_item_name;
    END;

    IF v_item_amount IS NULL OR v_item_amount <= 0 THEN
      RAISE EXCEPTION 'INVALID_ITEM_AMOUNT: Nominal untuk item "%" harus lebih dari Rp 0.', v_item_name;
    END IF;

    v_item_receipt := NULLIF(trim(COALESCE(v_item->>'receipt_url', '')), '');
    IF v_item_receipt IS NULL THEN
      RAISE EXCEPTION 'ITEM_RECEIPT_REQUIRED: Foto nota terkompresi (< 200 KB) wajib diunggah untuk item "%".', v_item_name;
    END IF;

    v_requested_total := v_requested_total + v_item_amount;
    v_item_count := v_item_count + 1;
  END LOOP;

  -- 4) Kunci baris divisi untuk mencegah race condition pagu RAB
  SELECT * INTO v_division
  FROM public.divisions
  WHERE id = p_division_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_division.is_active THEN
    RAISE EXCEPTION 'DIVISION_NOT_FOUND: Divisi tidak ditemukan atau nonaktif.';
  END IF;

  -- Hitung pemakaian pagu RAB (gabungan legacy expenses_and_transfers + batch baru Fase 6)
  SELECT COALESCE(SUM(amount), 0)
  INTO v_legacy_used
  FROM public.expenses_and_transfers
  WHERE division_id = p_division_id
    AND tx_type IN ('RAB_EXPENSE', 'REIMBURSE_REQUEST')
    AND status IN ('PENDING', 'APPROVED');

  SELECT COALESCE(SUM(i.amount), 0)
  INTO v_batch_used
  FROM public.expense_batch_items i
  JOIN public.expense_batches b ON b.id = i.batch_id
  WHERE b.division_id = p_division_id
    AND (
      i.status = 'APPROVED'
      OR (b.status = 'PENDING' AND i.status = 'PENDING')
    );

  v_total_committed := v_legacy_used + v_batch_used;
  v_remaining_rab := v_division.rab_budget - v_total_committed;

  IF v_requested_total > v_remaining_rab THEN
    IF v_actor.role = 'DIVISI' THEN
      RAISE EXCEPTION 'RAB_BUDGET_EXCEEDED: Total pengajuan (%) melebihi sisa pagu RAB divisi "%" (Sisa: %).',
        v_requested_total, v_division.name, GREATEST(0, v_remaining_rab);
    ELSE
      -- INTI dapat memberi otorisasi khusus dengan catatan audit wajib
      IF v_clean_override IS NULL OR length(v_clean_override) < 5 THEN
        RAISE EXCEPTION 'OVERRIDE_NOTE_REQUIRED: Total pengajuan (%) melebihi sisa pagu RAB divisi "%" (Sisa: %). Role INTI wajib mengisi catatan otorisasi khusus minimal 5 karakter.',
          v_requested_total, v_division.name, GREATEST(0, v_remaining_rab);
      END IF;
      v_is_budget_override := true;
    END IF;
  END IF;

  -- 5) Simpan header paket
  INSERT INTO public.expense_batches (
    division_id,
    submitted_by,
    title,
    expense_type,
    payee_name,
    status,
    requested_total,
    approved_total,
    override_budget_note
  )
  VALUES (
    p_division_id,
    p_actor_id,
    v_clean_title,
    p_expense_type,
    v_clean_payee,
    'PENDING',
    v_requested_total,
    0,
    CASE WHEN v_is_budget_override THEN v_clean_override ELSE NULL END
  )
  RETURNING id INTO v_batch_id;

  -- 6) Simpan seluruh detail item
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_name := trim(v_item->>'item_name');
    v_item_desc := NULLIF(trim(COALESCE(v_item->>'description', '')), '');
    v_item_date := (v_item->>'expense_date')::DATE;
    v_item_amount := (v_item->>'amount')::BIGINT;
    v_item_receipt := trim(v_item->>'receipt_url');

    INSERT INTO public.expense_batch_items (
      batch_id,
      item_name,
      description,
      expense_date,
      amount,
      receipt_url,
      status
    )
    VALUES (
      v_batch_id,
      v_item_name,
      v_item_desc,
      v_item_date,
      v_item_amount,
      v_item_receipt,
      'PENDING'
    );
  END LOOP;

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
      WHEN v_is_budget_override THEN 'CREATE_EXPENSE_BATCH_OVERRIDDEN'
      ELSE 'CREATE_EXPENSE_BATCH'
    END,
    'expense_batches',
    v_batch_id,
    NULL,
    jsonb_build_object(
      'division_id', p_division_id,
      'division_name', v_division.name,
      'title', v_clean_title,
      'expense_type', p_expense_type,
      'payee_name', v_clean_payee,
      'item_count', v_item_count,
      'requested_total', v_requested_total,
      'budget_override', v_is_budget_override,
      'override_budget_note', CASE WHEN v_is_budget_override THEN v_clean_override ELSE NULL END,
      'remaining_rab_before', v_remaining_rab
    ),
    CASE
      WHEN v_is_budget_override THEN 'Otorisasi khusus INTI melampaui pagu RAB: ' || v_clean_override
      ELSE 'Pengajuan paket ' || p_expense_type || ': ' || v_clean_title
    END
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch_id,
    'item_count', v_item_count,
    'requested_total', v_requested_total,
    'status', 'PENDING',
    'budget_override', v_is_budget_override
  );
END;
$$;

-- ============================================================================
-- 8. RPC ATOMIK: AUDIT PARSIAL ITEM-BY-ITEM OLEH INTI & POTONG SALDO KAS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_audit_expense_batch(
  p_batch_id UUID,
  p_decisions JSONB,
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
  v_batch public.expense_batches%ROWTYPE;
  v_source_account public.cash_accounts%ROWTYPE;
  v_item public.expense_batch_items%ROWTYPE;
  v_decision JSONB;
  v_dec_status TEXT;
  v_dec_reason TEXT;
  v_approved_total BIGINT := 0;
  v_approved_count INT := 0;
  v_rejected_count INT := 0;
  v_total_items INT := 0;
  v_next_batch_status TEXT;
  v_prev_balance BIGINT := NULL;
  v_new_balance BIGINT := NULL;
  v_rejected_receipts TEXT[] := ARRAY[]::TEXT[];
  v_audit_items JSONB := '[]'::JSONB;
  v_decision_map JSONB := '{}'::JSONB;
BEGIN
  -- 1) Validasi aktor (khusus INTI aktif)
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI aktif yang dapat mengaudit paket pengeluaran.';
  END IF;

  IF p_decisions IS NULL OR jsonb_typeof(p_decisions) <> 'array' OR jsonb_array_length(p_decisions) = 0 THEN
    RAISE EXCEPTION 'EMPTY_DECISIONS: Keputusan audit untuk setiap item wajib disertakan.';
  END IF;

  -- Petakan keputusan per item_id untuk lookup cepat & anti-duplikasi
  FOR v_decision IN SELECT * FROM jsonb_array_elements(p_decisions) LOOP
    IF NULLIF(trim(COALESCE(v_decision->>'item_id', '')), '') IS NULL THEN
      RAISE EXCEPTION 'INVALID_DECISION: Setiap keputusan wajib menyertakan item_id.';
    END IF;
    v_decision_map := v_decision_map || jsonb_build_object(v_decision->>'item_id', v_decision);
  END LOOP;

  -- 2) Kunci header paket
  SELECT * INTO v_batch
  FROM public.expense_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BATCH_NOT_FOUND: Paket pengeluaran tidak ditemukan.';
  END IF;

  IF v_batch.status <> 'PENDING' THEN
    RAISE EXCEPTION 'BATCH_ALREADY_AUDITED: Paket ini sudah berstatus % dan tidak dapat diaudit ulang.', v_batch.status;
  END IF;

  -- 3) Kunci seluruh item & validasi setiap keputusan
  FOR v_item IN
    SELECT *
    FROM public.expense_batch_items
    WHERE batch_id = p_batch_id
    ORDER BY id
    FOR UPDATE
  LOOP
    v_total_items := v_total_items + 1;

    IF v_item.status <> 'PENDING' THEN
      RAISE EXCEPTION 'ITEM_NOT_PENDING: Item "%" sudah berstatus %.', v_item.item_name, v_item.status;
    END IF;

    v_decision := v_decision_map -> (v_item.id::TEXT);
    IF v_decision IS NULL THEN
      RAISE EXCEPTION 'MISSING_ITEM_DECISION: Keputusan untuk item "%" belum ditentukan.', v_item.item_name;
    END IF;

    v_dec_status := upper(trim(COALESCE(v_decision->>'status', '')));
    IF v_dec_status NOT IN ('APPROVED', 'REJECTED') THEN
      RAISE EXCEPTION 'INVALID_ITEM_STATUS: Keputusan item "%" harus APPROVED atau REJECTED.', v_item.item_name;
    END IF;

    v_dec_reason := NULLIF(trim(COALESCE(v_decision->>'rejection_reason', '')), '');
    IF v_dec_status = 'REJECTED' AND (v_dec_reason IS NULL OR length(v_dec_reason) < 3) THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: Alasan penolakan minimal 3 karakter wajib diisi untuk item "%".', v_item.item_name;
    END IF;

    IF v_dec_status = 'APPROVED' THEN
      v_approved_total := v_approved_total + v_item.amount;
      v_approved_count := v_approved_count + 1;

      UPDATE public.expense_batch_items
      SET status = 'APPROVED',
          rejection_reason = NULL,
          reviewed_by = p_actor_id,
          reviewed_at = now()
      WHERE id = v_item.id;
    ELSE
      v_rejected_count := v_rejected_count + 1;
      IF v_item.receipt_url IS NOT NULL THEN
        v_rejected_receipts := array_append(v_rejected_receipts, v_item.receipt_url);
      END IF;

      UPDATE public.expense_batch_items
      SET status = 'REJECTED',
          rejection_reason = v_dec_reason,
          receipt_url = NULL,
          reviewed_by = p_actor_id,
          reviewed_at = now()
      WHERE id = v_item.id;
    END IF;

    v_audit_items := v_audit_items || jsonb_build_array(
      jsonb_build_object(
        'item_id', v_item.id,
        'item_name', v_item.item_name,
        'amount', v_item.amount,
        'status', v_dec_status,
        'rejection_reason', CASE WHEN v_dec_status = 'REJECTED' THEN v_dec_reason ELSE NULL END
      )
    );
  END LOOP;

  IF v_total_items = 0 THEN
    RAISE EXCEPTION 'EMPTY_BATCH: Paket tidak memiliki item untuk diaudit.';
  END IF;

  -- 4) Tentukan status header akhir
  IF v_approved_count = v_total_items THEN
    v_next_batch_status := 'APPROVED';
  ELSIF v_approved_count > 0 THEN
    v_next_batch_status := 'PARTIAL_APPROVED';
  ELSE
    v_next_batch_status := 'REJECTED';
  END IF;

  -- 5) Jika approved_total > 0, validasi & potong saldo akun kas terpilih secara atomik
  IF v_approved_total > 0 THEN
    IF p_source_account_id IS NULL THEN
      RAISE EXCEPTION 'SOURCE_ACCOUNT_REQUIRED: Akun dompet sumber dana wajib dipilih untuk mencairkan nominal yang disetujui.';
    END IF;

    SELECT * INTO v_source_account
    FROM public.cash_accounts
    WHERE id = p_source_account_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_source_account.is_active THEN
      RAISE EXCEPTION 'INVALID_SOURCE_ACCOUNT: Akun dompet sumber dana tidak ditemukan atau nonaktif.';
    END IF;

    IF v_source_account.current_balance < v_approved_total THEN
      RAISE EXCEPTION 'INSUFFICIENT_SOURCE_BALANCE: Saldo akun "%" (%) tidak mencukupi untuk pencairan sebesar %.',
        v_source_account.name, v_source_account.current_balance, v_approved_total;
    END IF;

    v_prev_balance := v_source_account.current_balance;
    v_new_balance := v_source_account.current_balance - v_approved_total;

    UPDATE public.cash_accounts
    SET current_balance = v_new_balance
    WHERE id = v_source_account.id;
  END IF;

  -- 6) Perbarui header paket
  UPDATE public.expense_batches
  SET status = v_next_batch_status,
      approved_total = v_approved_total,
      source_account_id = CASE WHEN v_approved_total > 0 THEN v_source_account.id ELSE NULL END,
      approved_by = p_actor_id,
      approved_at = now()
  WHERE id = v_batch.id;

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
    'AUDIT_EXPENSE_BATCH_' || v_next_batch_status,
    'expense_batches',
    v_batch.id,
    jsonb_build_object(
      'status', 'PENDING',
      'requested_total', v_batch.requested_total,
      'source_account_previous_balance', v_prev_balance
    ),
    jsonb_build_object(
      'status', v_next_batch_status,
      'approved_total', v_approved_total,
      'approved_count', v_approved_count,
      'rejected_count', v_rejected_count,
      'source_account_id', CASE WHEN v_approved_total > 0 THEN v_source_account.id ELSE NULL END,
      'source_account_new_balance', v_new_balance,
      'items', v_audit_items
    ),
    format(
      'Audit parsial paket "%s": %s disetujui (%s), %s ditolak',
      v_batch.title,
      v_approved_count,
      v_approved_total,
      v_rejected_count
    )
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch.id,
    'status', v_next_batch_status,
    'approved_total', v_approved_total,
    'approved_count', v_approved_count,
    'rejected_count', v_rejected_count,
    'source_account_new_balance', v_new_balance,
    'rejected_receipt_paths', to_jsonb(v_rejected_receipts)
  );
END;
$$;

-- ============================================================================
-- 9. HAK AKSES FUNGSI RPC FASE 6 (HANYA service_role)
-- ============================================================================
REVOKE ALL ON FUNCTION public.rpc_create_expense_batch(UUID, TEXT, TEXT, TEXT, JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_audit_expense_batch(UUID, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_create_expense_batch(UUID, TEXT, TEXT, TEXT, JSONB, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_audit_expense_batch(UUID, JSONB, UUID, UUID) TO service_role;
