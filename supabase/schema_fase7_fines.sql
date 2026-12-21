-- ============================================================================
-- NNM 18 TREASURER APP — FASE 7 MIGRATION
-- Denda Antar-Divisi, Kas Internal Divisi & Antrean Approval Transparan
-- Safe & Idempotent for Production (NO DROP TABLE, NO DATA DELETION)
-- ============================================================================

-- 1. Perluasan tabel fines_and_settlements
ALTER TABLE public.fines_and_settlements
  ALTER COLUMN member_id DROP NOT NULL;

ALTER TABLE public.fines_and_settlements
  ADD COLUMN IF NOT EXISTS target_type TEXT NOT NULL DEFAULT 'MEMBER',
  ADD COLUMN IF NOT EXISTS issuer_division_id UUID REFERENCES public.divisions(id),
  ADD COLUMN IF NOT EXISTS target_division_id UUID REFERENCES public.divisions(id),
  ADD COLUMN IF NOT EXISTS fund_destination TEXT NOT NULL DEFAULT 'INTI',
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS evidence_url TEXT,
  ADD COLUMN IF NOT EXISTS review_note TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

-- Tambahkan CHECK constraints secara idempoten
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_fines_target_type'
  ) THEN
    ALTER TABLE public.fines_and_settlements
      ADD CONSTRAINT chk_fines_target_type
      CHECK (target_type IN ('MEMBER', 'DIVISION'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_fines_fund_destination'
  ) THEN
    ALTER TABLE public.fines_and_settlements
      ADD CONSTRAINT chk_fines_fund_destination
      CHECK (fund_destination IN ('INTI', 'DIVISION_INTERNAL'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_fines_approval_status'
  ) THEN
    ALTER TABLE public.fines_and_settlements
      ADD CONSTRAINT chk_fines_approval_status
      CHECK (approval_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_fines_division_must_be_inti_dest'
  ) THEN
    ALTER TABLE public.fines_and_settlements
      ADD CONSTRAINT chk_fines_division_must_be_inti_dest
      CHECK (target_type <> 'DIVISION' OR fund_destination = 'INTI');
  END IF;
END $$;

-- Indeks untuk performa kueri /fines dan /reports
CREATE INDEX IF NOT EXISTS idx_fines_approval_status
  ON public.fines_and_settlements(approval_status);

CREATE INDEX IF NOT EXISTS idx_fines_target_type
  ON public.fines_and_settlements(target_type);

CREATE INDEX IF NOT EXISTS idx_fines_fund_destination
  ON public.fines_and_settlements(fund_destination);

CREATE INDEX IF NOT EXISTS idx_fines_target_division
  ON public.fines_and_settlements(target_division_id);

-- ============================================================================
-- 2. RPC: BUAT DENDA (MODE 1: MEMBER INTERNAL/PUSAT & MODE 2: ANTAR-DIVISI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_fine_v2(
  p_target_type TEXT,
  p_member_id UUID,
  p_target_division_id UUID,
  p_fund_destination TEXT,
  p_amount BIGINT,
  p_reason TEXT,
  p_evidence_url TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor RECORD;
  v_member RECORD;
  v_target_div RECORD;
  v_clean_reason TEXT;
  v_fund_dest TEXT;
  v_approval_status TEXT;
  v_fine_id UUID;
BEGIN
  SELECT id, role, division_id, is_active
  INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF v_actor IS NULL OR NOT v_actor.is_active THEN
    RAISE EXCEPTION 'Pengguna tidak aktif atau tidak ditemukan.';
  END IF;

  IF v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'Peran % tidak memiliki akses ke modul Denda.', v_actor.role;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal denda harus lebih dari Rp 0.';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));

  IF p_target_type = 'MEMBER' THEN
    IF p_member_id IS NULL THEN
      RAISE EXCEPTION 'Anggota wajib dipilih untuk denda anggota.';
    END IF;

    IF length(v_clean_reason) < 3 THEN
      RAISE EXCEPTION 'Keterangan denda wajib diisi minimal 3 karakter.';
    END IF;

    SELECT id, full_name, division_id
    INTO v_member
    FROM public.members
    WHERE id = p_member_id;

    IF v_member IS NULL THEN
      RAISE EXCEPTION 'Data anggota tidak ditemukan.';
    END IF;

    -- Bendahara Divisi hanya boleh mendenda anggota divisinya sendiri
    IF v_actor.role = 'DIVISI' AND v_member.division_id IS DISTINCT FROM v_actor.division_id THEN
      RAISE EXCEPTION 'Bendahara Divisi hanya dapat membuat denda anggota untuk divisinya sendiri.';
    END IF;

    IF p_fund_destination NOT IN ('INTI', 'DIVISION_INTERNAL') THEN
      RAISE EXCEPTION 'Tujuan dana tidak valid.';
    END IF;

    v_fund_dest := p_fund_destination;
    v_approval_status := 'APPROVED';

    INSERT INTO public.fines_and_settlements (
      member_id,
      type,
      target_type,
      issuer_division_id,
      target_division_id,
      fund_destination,
      approval_status,
      original_amount,
      adjusted_amount,
      paid_amount,
      status,
      notes,
      reason,
      evidence_url,
      created_by
    ) VALUES (
      v_member.id,
      'MANUAL_FINE',
      'MEMBER',
      v_actor.division_id,
      v_member.division_id,
      v_fund_dest,
      v_approval_status,
      p_amount,
      p_amount,
      0,
      'UNPAID',
      v_clean_reason,
      v_clean_reason,
      NULLIF(trim(COALESCE(p_evidence_url, '')), ''),
      v_actor.id
    )
    RETURNING id INTO v_fine_id;

  ELSIF p_target_type = 'DIVISION' THEN
    IF length(v_clean_reason) < 10 THEN
      RAISE EXCEPTION 'Alasan denda antar-divisi wajib diisi minimal 10 karakter.';
    END IF;

    IF p_target_division_id IS NOT NULL THEN
      SELECT id, name INTO v_target_div
      FROM public.divisions
      WHERE id = p_target_division_id AND is_active = true;

      IF v_target_div IS NULL THEN
        RAISE EXCEPTION 'Divisi target tidak ditemukan atau tidak aktif.';
      END IF;

      IF v_actor.role = 'DIVISI' AND v_actor.division_id = p_target_division_id THEN
        RAISE EXCEPTION 'Tidak dapat mengajukan denda antar-divisi ke divisi sendiri.';
      END IF;
    END IF;

    -- Denda antar-divisi SELALU masuk INTI (dilarang ke kas internal divisi & tidak memotong RAB)
    v_fund_dest := 'INTI';
    v_approval_status := 'PENDING_APPROVAL';

    INSERT INTO public.fines_and_settlements (
      member_id,
      type,
      target_type,
      issuer_division_id,
      target_division_id,
      fund_destination,
      approval_status,
      original_amount,
      adjusted_amount,
      paid_amount,
      status,
      notes,
      reason,
      evidence_url,
      created_by
    ) VALUES (
      NULL,
      'MANUAL_FINE',
      'DIVISION',
      v_actor.division_id,
      p_target_division_id,
      v_fund_dest,
      v_approval_status,
      p_amount,
      p_amount,
      0,
      'UNPAID',
      v_clean_reason,
      v_clean_reason,
      NULLIF(trim(COALESCE(p_evidence_url, '')), ''),
      v_actor.id
    )
    RETURNING id INTO v_fine_id;

  ELSE
    RAISE EXCEPTION 'Mode target denda tidak valid (%).', p_target_type;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    table_name,
    record_id,
    new_data
  ) VALUES (
    v_actor.id,
    CASE WHEN p_target_type = 'DIVISION' THEN 'CREATE_INTER_DIVISION_FINE' ELSE 'CREATE_MEMBER_FINE' END,
    'fines_and_settlements',
    v_fine_id,
    jsonb_build_object(
      'target_type', p_target_type,
      'member_id', p_member_id,
      'issuer_division_id', v_actor.division_id,
      'target_division_id', p_target_division_id,
      'fund_destination', v_fund_dest,
      'approval_status', v_approval_status,
      'amount', p_amount,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'id', v_fine_id,
    'approval_status', v_approval_status,
    'fund_destination', v_fund_dest
  );
END;
$$;

-- ============================================================================
-- 3. RPC: REVIEW DENDA ANTAR-DIVISI (APPROVE / REJECT — KHUSUS INTI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_review_division_fine(
  p_fine_id UUID,
  p_decision TEXT,
  p_review_note TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor RECORD;
  v_fine RECORD;
  v_note TEXT;
  v_new_status TEXT;
BEGIN
  SELECT id, role, is_active INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF v_actor IS NULL OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'Hanya Bendahara Inti (INTI) yang berhak meninjau denda antar-divisi.';
  END IF;

  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Keputusan review tidak valid (%).', p_decision;
  END IF;

  v_note := trim(COALESCE(p_review_note, ''));
  IF p_decision = 'REJECTED' AND length(v_note) < 3 THEN
    RAISE EXCEPTION 'Catatan alasan penolakan (review_note) wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_fine
  FROM public.fines_and_settlements
  WHERE id = p_fine_id
  FOR UPDATE;

  IF v_fine IS NULL THEN
    RAISE EXCEPTION 'Data pengajuan denda tidak ditemukan.';
  END IF;

  IF v_fine.approval_status <> 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION 'Pengajuan denda ini sudah ditinjau sebelumnya (%).', v_fine.approval_status;
  END IF;

  v_new_status := CASE WHEN p_decision = 'APPROVED' THEN 'UNPAID' ELSE 'VOIDED' END;

  UPDATE public.fines_and_settlements
  SET
    approval_status = p_decision,
    status = v_new_status,
    review_note = NULLIF(v_note, ''),
    reviewed_by = v_actor.id,
    reviewed_at = now()
  WHERE id = v_fine.id;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    table_name,
    record_id,
    old_data,
    new_data
  ) VALUES (
    v_actor.id,
    CASE WHEN p_decision = 'APPROVED' THEN 'APPROVE_INTER_DIVISION_FINE' ELSE 'REJECT_INTER_DIVISION_FINE' END,
    'fines_and_settlements',
    v_fine.id,
    jsonb_build_object(
      'approval_status', v_fine.approval_status,
      'status', v_fine.status
    ),
    jsonb_build_object(
      'approval_status', p_decision,
      'status', v_new_status,
      'review_note', NULLIF(v_note, '')
    )
  );

  RETURN jsonb_build_object(
    'id', v_fine.id,
    'approval_status', p_decision,
    'status', v_new_status
  );
END;
$$;

-- ============================================================================
-- 4. RPC: PELUNASAN DENDA INTERNAL DIVISI & DENDA ANTAR-DIVISI (ATOMIK)
--    - Denda MEMBER tujuan INTI tetap memakai rpc_record_member_payment
--    - Denda MEMBER tujuan DIVISION_INTERNAL dicatat di ledger internal divisi
--      (tidak masuk member_payments / settlements / INTI_WALLET)
--    - Denda DIVISION (member_id NULL) langsung mengkredit INTI_WALLET (khusus INTI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_pay_fine_v2(
  p_fine_id UUID,
  p_amount BIGINT,
  p_payment_method TEXT,
  p_cash_account_id UUID,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor RECORD;
  v_fine RECORD;
  v_account RECORD;
  v_remaining BIGINT;
  v_new_paid BIGINT;
  v_new_status TEXT;
BEGIN
  SELECT id, role, division_id, is_active INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF v_actor IS NULL OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DIVISI') THEN
    RAISE EXCEPTION 'Pengguna tidak memiliki izin mencatat pelunasan denda.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal pelunasan harus lebih dari Rp 0.';
  END IF;

  IF p_payment_method NOT IN ('CASH', 'QRIS', 'TRANSFER') THEN
    RAISE EXCEPTION 'Metode pembayaran tidak valid.';
  END IF;

  SELECT * INTO v_fine
  FROM public.fines_and_settlements
  WHERE id = p_fine_id
  FOR UPDATE;

  IF v_fine IS NULL THEN
    RAISE EXCEPTION 'Tagihan denda tidak ditemukan.';
  END IF;

  IF v_fine.approval_status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Tagihan denda belum berstatus APPROVED (saat ini: %).', v_fine.approval_status;
  END IF;

  IF v_fine.status NOT IN ('UNPAID', 'PARTIAL') THEN
    RAISE EXCEPTION 'Tagihan denda tidak lagi aktif untuk dilunasi (%).', v_fine.status;
  END IF;

  v_remaining := GREATEST(0, v_fine.adjusted_amount - v_fine.paid_amount);
  IF p_amount > v_remaining THEN
    RAISE EXCEPTION 'Nominal pelunasan (Rp %) melebihi sisa tagihan (Rp %).', p_amount, v_remaining;
  END IF;

  v_new_paid := v_fine.paid_amount + p_amount;
  v_new_status := CASE WHEN v_new_paid >= v_fine.adjusted_amount THEN 'PAID' ELSE 'PARTIAL' END;

  -- Kasus 1: Denda Internal Divisi (fund_destination = 'DIVISION_INTERNAL')
  -- Tidak memutasi INTI_WALLET maupun antrean /settlements
  IF v_fine.fund_destination = 'DIVISION_INTERNAL' THEN
    IF v_actor.role = 'DIVISI' AND v_fine.target_division_id IS DISTINCT FROM v_actor.division_id THEN
      RAISE EXCEPTION 'Bendahara Divisi hanya dapat melunasi denda internal divisinya sendiri.';
    END IF;

    UPDATE public.fines_and_settlements
    SET
      paid_amount = v_new_paid,
      status = v_new_status,
      payment_method = p_payment_method
    WHERE id = v_fine.id;

    INSERT INTO public.audit_logs (
      actor_id,
      action,
      table_name,
      record_id,
      old_data,
      new_data
    ) VALUES (
      v_actor.id,
      'PAY_DIVISION_INTERNAL_FINE',
      'fines_and_settlements',
      v_fine.id,
      jsonb_build_object('paid_amount', v_fine.paid_amount, 'status', v_fine.status),
      jsonb_build_object(
        'paid_amount', v_new_paid,
        'status', v_new_status,
        'payment_method', p_payment_method,
        'fund_destination', 'DIVISION_INTERNAL'
      )
    );

    RETURN jsonb_build_object(
      'id', v_fine.id,
      'status', v_new_status,
      'paid_amount', v_new_paid,
      'fund_destination', 'DIVISION_INTERNAL'
    );
  END IF;

  -- Kasus 2: Denda Antar-Divisi (target_type = 'DIVISION', member_id IS NULL) -> masuk INTI_WALLET
  IF v_fine.target_type = 'DIVISION' THEN
    IF v_actor.role <> 'INTI' THEN
      RAISE EXCEPTION 'Pelunasan denda antar-divisi hanya dapat dicatat oleh Bendahara Inti (INTI).';
    END IF;

    IF p_cash_account_id IS NULL THEN
      RAISE EXCEPTION 'Akun INTI_WALLET tujuan wajib dipilih.';
    END IF;

    SELECT * INTO v_account
    FROM public.cash_accounts
    WHERE id = p_cash_account_id AND is_active = true
    FOR UPDATE;

    IF v_account IS NULL OR v_account.wallet_group <> 'INTI_WALLET' THEN
      RAISE EXCEPTION 'Pelunasan denda antar-divisi wajib masuk ke akun INTI_WALLET aktif.';
    END IF;

    UPDATE public.cash_accounts
    SET current_balance = current_balance + p_amount
    WHERE id = v_account.id;

    UPDATE public.fines_and_settlements
    SET
      paid_amount = v_new_paid,
      status = v_new_status,
      payment_method = p_payment_method,
      cash_account_id = v_account.id
    WHERE id = v_fine.id;

    INSERT INTO public.audit_logs (
      actor_id,
      action,
      table_name,
      record_id,
      old_data,
      new_data
    ) VALUES (
      v_actor.id,
      'PAY_INTER_DIVISION_FINE',
      'fines_and_settlements',
      v_fine.id,
      jsonb_build_object('paid_amount', v_fine.paid_amount, 'status', v_fine.status),
      jsonb_build_object(
        'paid_amount', v_new_paid,
        'status', v_new_status,
        'payment_method', p_payment_method,
        'cash_account_id', v_account.id,
        'fund_destination', 'INTI'
      )
    );

    RETURN jsonb_build_object(
      'id', v_fine.id,
      'status', v_new_status,
      'paid_amount', v_new_paid,
      'fund_destination', 'INTI'
    );
  END IF;

  RAISE EXCEPTION 'Gunakan rpc_record_member_payment untuk pelunasan denda anggota tujuan INTI.';
END;
$$;

-- Hardening permissions: hanya service_role
REVOKE ALL ON FUNCTION public.rpc_create_fine_v2(TEXT, UUID, UUID, TEXT, BIGINT, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_review_division_fine(UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_pay_fine_v2(UUID, BIGINT, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_create_fine_v2(TEXT, UUID, UUID, TEXT, BIGINT, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_review_division_fine(UUID, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_pay_fine_v2(UUID, BIGINT, TEXT, UUID, UUID) TO service_role;
