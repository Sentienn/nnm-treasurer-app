-- ============================================================================
-- NNM 18 TREASURER APP — SKRIP RESET DATA TRANSAKSI DANUS (SEMESTER BARU)
-- File: supabase/reset_danus_semester_baru.sql
--
-- INSTRUKSI PENGECEKAN SEBELUM EKSEKUSI (OPSIONAL — JALANKAN TERPISAH):
-- Jalankan 2 query SELECT di bawah ini secara terpisah (blok lalu Run) jika ingin
-- melihat jumlah baris dan daftar tipe denda sebelum melakukan penghapusan:
--
--   SELECT type, COUNT(*) AS jumlah
--   FROM public.fines_and_settlements
--   GROUP BY type
--   ORDER BY type;
--
--   SELECT
--     (SELECT COUNT(*) FROM public.fines_and_settlements
--      WHERE type ILIKE '%danus%'
--         OR danus_session_id IS NOT NULL
--         OR reference_id IN (SELECT id FROM public.danus_participants)) AS denda_danus,
--     (SELECT COUNT(*) FROM public.danus_participants)                   AS peserta_danus,
--     (SELECT COUNT(*) FROM public.danus_sessions)                       AS sesi_danus,
--     (SELECT COUNT(*) FROM public.members WHERE danus_day IS NOT NULL)  AS plotting_jadwal,
--     (SELECT COUNT(*) FROM public.settlement_batches
--      WHERE source_wallet ILIKE 'DANUS_WALLET')                         AS setoran_danus,
--     (SELECT COUNT(*) FROM public.expenses_and_transfers
--      WHERE tx_type ILIKE '%danus%')                                    AS selisih_modal_danus;
--
-- ============================================================================
-- DAFTAR DATA YANG DIBERSIHKAN (KHUSUS TRANSAKSI OPERASIONAL DANUS):
-- 1. public.fines_and_settlements
--      -> HANYA denda/piutang Danus (`type ILIKE '%danus%'`, `danus_session_id IS NOT NULL`,
--         atau `reference_id` yang merujuk ke `danus_participants.id`).
-- 2. public.danus_participants
--      -> Seluruh absensi, status ambil/hangus, order, dan catatan belum bayar sesi Danus.
-- 3. public.danus_sessions
--      -> Seluruh sesi Danus (`OPEN`, `CLOSED`, `CANCELLED`) beserta snapshot modal sesinya.
-- 4. public.members (kolom `danus_day` SAJA)
--      -> Mengosongkan plottingan/jadwal hari Danus (`SET danus_day = NULL`),
--         TANPA menghapus 1 pun baris master anggota.
-- 5. public.settlement_batches
--      -> HANYA batch setoran profit Danus (`source_wallet ILIKE 'DANUS_WALLET'`).
-- 6. public.expenses_and_transfers
--      -> HANYA catatan kekurangan modal Danus (`tx_type ILIKE '%danus%'`,
--         yaitu `DANUS_CAPITAL_SHORTFALL`).
-- 7. public.cash_accounts (`current_balance = 0` KHUSUS `DANUS_WALLET`)
--      -> Meng-nol-kan saldo akun dompet Danus uji coba agar mulai bersih di semester baru.
--
-- DAFTAR DATA YANG TETAP DIPERTAHANKAN (TIDAK DISENTUH):
-- - public.members                 (Master data anggota: nama, NIM, divisi, status)
-- - public.divisions               (Master divisi & Pagu RAB)
-- - public.users                   (Akun pengurus & PIN)
-- - public.app_settings            (Pengaturan tarif iuran, harga paket Danus, cutoff, kuota)
-- - public.danus_day_menus         (Master Modal & Menu Harian Senin–Jumat dari Fase 8)
-- - public.danus_day_quotas        (Data referensi kuota lama)
-- - public.member_payments         (Transaksi Kas Pleno, Kas Divisi, Seragam)
-- - public.member_waivers          (Keringanan iuran anggota)
-- - public.external_incomes        (Pemasukan Eksternal)
-- - public.expense_batches &       (Pengeluaran RAB & Reimburse Fase 6)
--   public.expense_batch_items
-- - public.expenses_and_transfers  (OPENING_BALANCE, RAB_EXPENSE, REIMBURSE_REQUEST,
--                                   INTERNAL_TRANSFER tetap utuh)
-- - public.settlement_batches      (Setoran Divisi `DIVISI_WALLET` tetap utuh)
-- - public.fines_and_settlements   (MANUAL_FINE, Denda Kas Pleno, Denda Antar-Divisi,
--                                   Kas Internal Divisi, dan EXIT_SETTLEMENT tetap utuh)
-- - public.cash_accounts           (Akun kas INTI_WALLET & DIVISI_WALLET tetap utuh)
-- - public.audit_logs              (Jejak audit historis tetap utuh)
-- ============================================================================

BEGIN;

-- 1. Hapus denda & piutang KHUSUS Danus (termasuk legacy via reference_id -> danus_participants)
--    Harus dijalankan SEBELUM hapus danus_participants & danus_sessions agar FK aman.
DELETE FROM public.fines_and_settlements
WHERE type ILIKE '%danus%'
   OR danus_session_id IS NOT NULL
   OR reference_id IN (SELECT id FROM public.danus_participants);

-- 2. Hapus seluruh catatan absensi, pembayaran & belum bayar peserta pada sesi Danus
DELETE FROM public.danus_participants;

-- 3. Hapus seluruh sesi Danus (termasuk snapshot modal sesi dari Fase 8)
DELETE FROM public.danus_sessions;

-- 4. Kosongkan plottingan/jadwal hari Danus pada anggota (TIDAK menghapus master anggota)
UPDATE public.members
SET danus_day = NULL
WHERE danus_day IS NOT NULL;

-- 5. Hapus batch setoran uji coba KHUSUS DANUS_WALLET (batch DIVISI_WALLET tetap aman)
DELETE FROM public.settlement_batches
WHERE source_wallet ILIKE 'DANUS_WALLET';

-- 6. Hapus catatan selisih kurang modal Danus (RAB, Reimburse, Saldo Awal, Pindah Buku tetap aman)
DELETE FROM public.expenses_and_transfers
WHERE tx_type ILIKE '%danus%';

-- 7. Nol-kan saldo akun kas KHUSUS DANUS_WALLET (INTI_WALLET & DIVISI_WALLET tidak disentuh)
UPDATE public.cash_accounts
SET current_balance = 0
WHERE wallet_group ILIKE 'DANUS_WALLET';

-- Verifikasi pasca-reset (semua kolom `sisa_*` harus 0, semua kolom `utuh_*` tetap aman)
SELECT
  (SELECT COUNT(*) FROM public.fines_and_settlements
   WHERE type ILIKE '%danus%' OR danus_session_id IS NOT NULL)     AS sisa_denda_danus,
  (SELECT COUNT(*) FROM public.danus_participants)                 AS sisa_peserta_danus,
  (SELECT COUNT(*) FROM public.danus_sessions)                     AS sisa_sesi_danus,
  (SELECT COUNT(*) FROM public.members WHERE danus_day IS NOT NULL) AS sisa_plotting_jadwal,
  (SELECT COUNT(*) FROM public.settlement_batches
   WHERE source_wallet ILIKE 'DANUS_WALLET')                       AS sisa_setoran_danus,
  (SELECT COUNT(*) FROM public.expenses_and_transfers
   WHERE tx_type ILIKE '%danus%')                                  AS sisa_selisih_modal_danus,
  -- Data master & non-Danus yang tetap utuh:
  (SELECT COUNT(*) FROM public.danus_day_menus)                    AS utuh_modal_menu_harian,
  (SELECT COUNT(*) FROM public.members)                            AS utuh_master_anggota,
  (SELECT COUNT(*) FROM public.member_payments)                    AS utuh_kas_pleno_divisi,
  (SELECT COUNT(*) FROM public.fines_and_settlements)              AS utuh_denda_non_danus,
  (SELECT COUNT(*) FROM public.settlement_batches)                 AS utuh_setoran_divisi;

COMMIT;
