-- ============================================================================
-- NNM 18 TREASURER APP — FASE 8 MIGRATION
-- Master Modal & Menu Harian Danus, Snapshot Modal Sesi, Skema Talangan/Bayar di Akhir,
-- dan Link Nota/Bukti Sesi Danus.
-- Safe & Idempotent for Production (NO DROP TABLE, NO DATA DELETION)
-- ============================================================================

-- 1. Perluas tabel danus_day_menus untuk menyimpan master modal produk & packaging per hari
ALTER TABLE public.danus_day_menus
  ADD COLUMN IF NOT EXISTS product_default_qty INT NOT NULL DEFAULT 0 CHECK (product_default_qty >= 0),
  ADD COLUMN IF NOT EXISTS product_unit_cost BIGINT NOT NULL DEFAULT 0 CHECK (product_unit_cost >= 0),
  ADD COLUMN IF NOT EXISTS packaging_name TEXT NOT NULL DEFAULT 'Box',
  ADD COLUMN IF NOT EXISTS packaging_default_qty INT NOT NULL DEFAULT 0 CHECK (packaging_default_qty >= 0),
  ADD COLUMN IF NOT EXISTS packaging_unit_cost BIGINT NOT NULL DEFAULT 0 CHECK (packaging_unit_cost >= 0);

-- Pastikan 5 baris master Senin–Jumat konsisten dengan skema Fase 8 (tanpa menimpa data existing)
INSERT INTO public.danus_day_menus (
  day_of_week,
  menu_name,
  notes,
  product_default_qty,
  product_unit_cost,
  packaging_name,
  packaging_default_qty,
  packaging_unit_cost
)
VALUES
  ('SENIN',  'Roti Goreng Sosis', NULL, 0, 0, 'Box', 0, 0),
  ('SELASA', 'Soes Fla',          NULL, 0, 0, 'Box', 0, 0),
  ('RABU',   'Lontong Ayam',      NULL, 0, 0, 'Box', 0, 0),
  ('KAMIS',  'Lemper Kecil',      NULL, 0, 0, 'Box', 0, 0),
  ('JUMAT',  'Bolu Kukus',        NULL, 0, 0, 'Box', 0, 0)
ON CONFLICT (day_of_week) DO NOTHING;

-- Kosongkan catatan bawaan lama (tidak menyentuh catatan kustom yang diisi pengurus)
UPDATE public.danus_day_menus
SET notes = NULL
WHERE TRIM(COALESCE(notes, '')) = 'Menu rencana dapat menyesuaikan ketersediaan supplier';

-- Pastikan packaging_name tidak kosong
UPDATE public.danus_day_menus
SET packaging_name = 'Box'
WHERE TRIM(COALESCE(packaging_name, '')) = '';

-- 2. Perluas tabel danus_sessions untuk snapshot rincian modal, skema bayar, dan link nota/bukti
ALTER TABLE public.danus_sessions
  ADD COLUMN IF NOT EXISTS product_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS product_qty INT NOT NULL DEFAULT 0 CHECK (product_qty >= 0),
  ADD COLUMN IF NOT EXISTS product_unit_cost BIGINT NOT NULL DEFAULT 0 CHECK (product_unit_cost >= 0),
  ADD COLUMN IF NOT EXISTS packaging_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS packaging_qty INT NOT NULL DEFAULT 0 CHECK (packaging_qty >= 0),
  ADD COLUMN IF NOT EXISTS packaging_unit_cost BIGINT NOT NULL DEFAULT 0 CHECK (packaging_unit_cost >= 0),
  ADD COLUMN IF NOT EXISTS capital_payment_scheme TEXT NOT NULL DEFAULT 'TALANGAN_AKHIR',
  ADD COLUMN IF NOT EXISTS capital_settled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS receipt_url TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_danus_sessions_capital_payment_scheme'
  ) THEN
    ALTER TABLE public.danus_sessions
      ADD CONSTRAINT chk_danus_sessions_capital_payment_scheme
      CHECK (capital_payment_scheme IN ('BAYAR_LANGSUNG', 'TALANGAN_AKHIR'));
  END IF;
END $$;

-- Backfill sesi lama: INTI_CASH dianggap BAYAR_LANGSUNG & sudah lunas
UPDATE public.danus_sessions
SET
  capital_payment_scheme = CASE
    WHEN capital_source = 'INTI_CASH' THEN 'BAYAR_LANGSUNG'
    ELSE 'TALANGAN_AKHIR'
  END,
  capital_settled_at = CASE
    WHEN capital_source = 'INTI_CASH' THEN COALESCE(capital_settled_at, created_at)
    WHEN status = 'CLOSED' AND capital_shortfall = 0 THEN COALESCE(capital_settled_at, closed_at)
    ELSE capital_settled_at
  END
WHERE capital_settled_at IS NULL;
