-- ============================================================================
-- SISTEM MANAJEMEN KEUANGAN ORGANISASI (PERIODE 7 BULAN)
-- Fase 5B: Pembaruan Lengkap Modul Danus
--          - Jadwal Danus Harian (members.danus_day), Kuota per Divisi & Menu Harian
--          - Pengaturan danus_plotting_open (default false) & Metode Bayar CASH/QRIS
--          - Seed 124 Jadwal Aktif, Kuota 7 Divisi & 5 Menu Harian
--          - RPC Plotting Publik (row-level lock), Clear Semester Berproteksi Ganda,
--            Buka Sesi Berbasis Hari, Bayar/Ubah/Batal CASH/QRIS, Soft-Cancel &
--            Koreksi Cutoff Darurat INTI, serta Sinkronisasi Anggota Keluar
-- Idempoten: Aman dijalankan ulang di Supabase SQL Editor.
-- ============================================================================

-- ============================================================================
-- 1. KOLOM DANUS_DAY PADA TABEL MEMBERS
-- ============================================================================
ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS danus_day TEXT NULL;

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
      AND rel.relname = 'members'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%danus_day%'
  LOOP
    EXECUTE format('ALTER TABLE public.members DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.members
    ADD CONSTRAINT members_danus_day_check
    CHECK (danus_day IS NULL OR danus_day IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT'));
END $$;

CREATE INDEX IF NOT EXISTS idx_members_danus_day
  ON public.members (danus_day)
  WHERE status = 'ACTIVE';

-- ============================================================================
-- 2. TABEL DANUS_DAY_QUOTAS (KUOTA PER DIVISI PER HARI)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.danus_day_quotas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  division_id UUID NOT NULL REFERENCES public.divisions(id),
  day_of_week TEXT NOT NULL CHECK (day_of_week IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT')),
  quota INT NOT NULL DEFAULT 0 CHECK (quota >= 0),
  UNIQUE (division_id, day_of_week)
);

CREATE INDEX IF NOT EXISTS idx_danus_day_quotas_division
  ON public.danus_day_quotas (division_id, day_of_week);

ALTER TABLE public.danus_day_quotas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.danus_day_quotas FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.danus_day_quotas TO service_role;

-- ============================================================================
-- 3. TABEL DANUS_DAY_MENUS (MENU RENCANA HARIAN SENIN-JUMAT)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.danus_day_menus (
  day_of_week TEXT PRIMARY KEY CHECK (day_of_week IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT')),
  menu_name TEXT NOT NULL,
  notes TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.danus_day_menus ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.danus_day_menus FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.danus_day_menus TO service_role;

-- ============================================================================
-- 4. PENGATURAN APP_SETTINGS: DANUS_PLOTTING_OPEN (DEFAULT FALSE)
-- ============================================================================
INSERT INTO public.app_settings (key, value, description)
VALUES
  ('danus_plotting_open', 'false', 'Status buka/tutup halaman publik plotting jadwal Danus (/danus/plotting)')
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- 5. PEMBARUAN TABEL DANUS_SESSIONS & DANUS_PARTICIPANTS
-- ============================================================================
ALTER TABLE public.danus_sessions
  ADD COLUMN IF NOT EXISTS session_day TEXT NULL;

ALTER TABLE public.danus_sessions
  ADD COLUMN IF NOT EXISTS product_capital_amount BIGINT NOT NULL DEFAULT 0 CHECK (product_capital_amount >= 0);

ALTER TABLE public.danus_sessions
  ADD COLUMN IF NOT EXISTS packaging_capital_amount BIGINT NOT NULL DEFAULT 0 CHECK (packaging_capital_amount >= 0);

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
      AND rel.relname = 'danus_sessions'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%session_day%'
  LOOP
    EXECUTE format('ALTER TABLE public.danus_sessions DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.danus_sessions
    ADD CONSTRAINT danus_sessions_session_day_check
    CHECK (session_day IS NULL OR session_day IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT'));
END $$;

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
      AND rel.relname = 'danus_sessions'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.danus_sessions DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.danus_sessions
    ADD CONSTRAINT danus_sessions_status_check
    CHECK (status IN ('OPEN', 'CLOSED', 'CANCELLED'));
END $$;

ALTER TABLE public.danus_participants
  ADD COLUMN IF NOT EXISTS payment_method TEXT NULL;

ALTER TABLE public.danus_participants
  ADD COLUMN IF NOT EXISTS payment_account_id UUID NULL REFERENCES public.cash_accounts(id);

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
      AND rel.relname = 'danus_participants'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%payment_method%'
  LOOP
    EXECUTE format('ALTER TABLE public.danus_participants DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;

  ALTER TABLE public.danus_participants
    ADD CONSTRAINT danus_participants_payment_method_check
    CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'QRIS'));
END $$;

-- ============================================================================
-- 6. SEED DATA AWAL: 124 JADWAL AKTIF, KUOTA PER DIVISI & MENU HARIAN
-- ============================================================================
DO $$
DECLARE
  v_senin TEXT[] := ARRAY[
    'william',
    'abdul khalik esa perkasa',
    'muhammad sultan rifqy',
    'naila zahra khalimah',
    'muhammad reza firmansyah',
    'dafi abian',
    'zendy syahputra',
    'darrel okttya ramadhan',
    'linggar raga pratama',
    'dwi novita suciati',
    'maulidamar yunianto rakhmatullah',
    'daffa hafizh firdaus',
    'omar avicenna amansyah',
    'salsabila nastitihani',
    'muhammad farid pasha',
    'juwita arthagandi',
    'gebri fairuz chalisa',
    'athiqotul maula alfarihah',
    'emir ramadhan emeraldy',
    'nathanasius marcello hermawan',
    'nadhif ryan alvaro',
    'iurie muhamad farrel',
    'farel gian pratama',
    'mochammad gavin parisya hendarsyah',
    'muhammad ali valda'
  ];

  v_selasa TEXT[] := ARRAY[
    'fitria azzahro pramesti',
    'rayhandra althaf athaur rahman',
    'rangga harja kusumah',
    'asti ash shidqy',
    'm. edgar aji al-buchori',
    'nazwa annabila lubis',
    'cadid miftahul falah',
    'petrus morinho nababan',
    'hasna raihandini',
    'exshya riandika',
    'regina valid sekar kinanti',
    'muhammad arfa hamizan',
    'muhammad fauzan ibnu maulana',
    'nailatus sa''adah',
    'nadisha alya',
    'kristalina wulan sulistyo',
    'sarah ali ibrahim gadelkarim',
    'tantya supriadi queentasari rahman',
    'chevarel alfaro rezamudra',
    'nurulfista rizky kurniawati',
    'muhammad chepy pasya nugraha',
    'nafwal azmi arbuana',
    'diaz surya ramadhan',
    'aisyah khoerunnisaa',
    'muhammad sylva sadjandegi',
    'dean akmal'
  ];

  v_rabu TEXT[] := ARRAY[
    'mutiara khailla gyanissa putri',
    'raden daffa muhammad',
    'nayla nur salsabila',
    'fahreza praditya wahyudi',
    'nabila zahra khairuddin',
    'muhamad raffi pryatama',
    'muhammad raihan nashar',
    'putu nayaka indrasta ambara',
    'abyan khairul hadi susila',
    'randu suluh ilalang',
    'keisya salsyabila putri wibowo',
    'faiz zikri aprianolis',
    'kadek ferry hendrawan',
    'azmin rafie',
    'nadhiska naila arsy',
    'zahiya azra ferias',
    'siti rahma aisha nydia amaranti',
    'gusti ayu priska saraswati',
    'nandana rafi ramadhan',
    'aurelia anissa cantika',
    'rakha rifan ahmad',
    'helmi baslan firzana',
    'gema arif nufail amardin',
    'relian almava ash - seidqi'
  ];

  v_kamis TEXT[] := ARRAY[
    'ahmad fadhil',
    'adinda kamilatunnisa',
    'deven yuan febiano',
    'allifah nurul hasanah',
    'ahmad ammar salas',
    'reiga nararya abhipraya',
    'akeyla maghfira rasyaputri',
    'agrapanontya sandiarsa',
    'faqih ahmad alqatani fardizan',
    'raifan firdaus al farghani',
    'muhammad bilal at-thoriq safarullah',
    'halwa amali syazwina',
    'diaz leonard siampa',
    'chrisando maramba palinggi',
    'gandhiel messa allolinggi',
    'haikal bintang sanjaya',
    'michael sereno nugroho',
    'dede prayoga dinata',
    'putu arnita putri',
    'arsya maulana secaatmaja',
    'danish raiyan widyadhana',
    'vanessa shalom aventha suharly',
    'fasli adlan rahadiyan',
    'arvin diwangsa maulana'
  ];

  v_jumat TEXT[] := ARRAY[
    'muhammad faiz musyaffa',
    'agung priyambodo',
    'alisya zuhailuna',
    'revandica alfarrel',
    'raqilla haidar abrar',
    'rafa aizar andriapasha',
    'rahendra narends hendrata',
    'raka sidiq arsadiansyah',
    'rafie zulhilmi purwanto',
    'bilqis mufida',
    'safa tsabitah zahra',
    'muhammad aqil kemal',
    'ibrahim oneal r.',
    'muhammad khairul fatihin',
    'syifa talitha',
    'khalisha ayunda putri',
    'muhammad desto wildan alfitra',
    'cantik dian nugrahani',
    'muhammad rasyad al syifa widodo',
    'aqila azzahra',
    'akhdan daffa muhammad',
    'naufal yuava rasyadan',
    'muhammad farhan',
    'damar syahada kusuma',
    'brian muhamad ar-rafi'
  ];
BEGIN
  -- Pastikan seluruh anggota EXITED (termasuk NAUFAL BARIQ S & Fathi Rizqullah Ramadhian) memiliki danus_day = NULL
  UPDATE public.members
  SET danus_day = NULL
  WHERE status = 'EXITED'
     OR REGEXP_REPLACE(LOWER(TRIM(full_name)), '\s*\(xo\)\s*$', '') IN (
          'naufal bariq s',
          'fathi rizqullah ramadhian'
        );

  -- Isi awal danus_day untuk 124 anggota aktif (idempoten: hanya mengisi jika masih NULL)
  UPDATE public.members
  SET danus_day = 'SENIN'
  WHERE status = 'ACTIVE'
    AND danus_day IS NULL
    AND REGEXP_REPLACE(LOWER(TRIM(full_name)), '\s*\(xo\)\s*$', '') = ANY(v_senin);

  UPDATE public.members
  SET danus_day = 'SELASA'
  WHERE status = 'ACTIVE'
    AND danus_day IS NULL
    AND REGEXP_REPLACE(LOWER(TRIM(full_name)), '\s*\(xo\)\s*$', '') = ANY(v_selasa);

  UPDATE public.members
  SET danus_day = 'RABU'
  WHERE status = 'ACTIVE'
    AND danus_day IS NULL
    AND REGEXP_REPLACE(LOWER(TRIM(full_name)), '\s*\(xo\)\s*$', '') = ANY(v_rabu);

  UPDATE public.members
  SET danus_day = 'KAMIS'
  WHERE status = 'ACTIVE'
    AND danus_day IS NULL
    AND REGEXP_REPLACE(LOWER(TRIM(full_name)), '\s*\(xo\)\s*$', '') = ANY(v_kamis);

  UPDATE public.members
  SET danus_day = 'JUMAT'
  WHERE status = 'ACTIVE'
    AND danus_day IS NULL
    AND REGEXP_REPLACE(LOWER(TRIM(full_name)), '\s*\(xo\)\s*$', '') = ANY(v_jumat);
END $$;

-- Seed kuota per divisi (CO, ACARA, PRS, DP, DEKOR, DANUS, LP) — idempoten
INSERT INTO public.danus_day_quotas (division_id, day_of_week, quota)
SELECT d.id, q.day_of_week, q.quota
FROM (
  VALUES
    ('CO',    'SENIN',  1), ('CO',    'SELASA', 1), ('CO',    'RABU', 1), ('CO',    'KAMIS', 2), ('CO',    'JUMAT', 1),
    ('ACARA', 'SENIN',  4), ('ACARA', 'SELASA', 4), ('ACARA', 'RABU', 3), ('ACARA', 'KAMIS', 3), ('ACARA', 'JUMAT', 4),
    ('PRS',   'SENIN',  4), ('PRS',   'SELASA', 5), ('PRS',   'RABU', 3), ('PRS',   'KAMIS', 3), ('PRS',   'JUMAT', 3),
    ('DP',    'SENIN',  4), ('DP',    'SELASA', 4), ('DP',    'RABU', 4), ('DP',    'KAMIS', 3), ('DP',    'JUMAT', 4),
    ('DEKOR', 'SENIN',  5), ('DEKOR', 'SELASA', 5), ('DEKOR', 'RABU', 5), ('DEKOR', 'KAMIS', 5), ('DEKOR', 'JUMAT', 5),
    ('DANUS', 'SENIN',  3), ('DANUS', 'SELASA', 3), ('DANUS', 'RABU', 4), ('DANUS', 'KAMIS', 4), ('DANUS', 'JUMAT', 4),
    ('LP',    'SENIN',  4), ('LP',    'SELASA', 4), ('LP',    'RABU', 4), ('LP',    'KAMIS', 4), ('LP',    'JUMAT', 4)
) AS q(div_name, day_of_week, quota)
JOIN public.divisions d
  ON UPPER(TRIM(d.name)) = q.div_name
ON CONFLICT (division_id, day_of_week) DO NOTHING;

-- Seed awal menu harian Senin-Jumat — idempoten
INSERT INTO public.danus_day_menus (day_of_week, menu_name, notes)
VALUES
  ('SENIN',  'Roti Goreng Sosis', 'Menu rencana dapat menyesuaikan ketersediaan supplier'),
  ('SELASA', 'Soes Fla',          'Menu rencana dapat menyesuaikan ketersediaan supplier'),
  ('RABU',   'Lontong Ayam',      'Menu rencana dapat menyesuaikan ketersediaan supplier'),
  ('KAMIS',  'Lemper Kecil',      'Menu rencana dapat menyesuaikan ketersediaan supplier'),
  ('JUMAT',  'Bolu Kukus',        'Menu rencana dapat menyesuaikan ketersediaan supplier')
ON CONFLICT (day_of_week) DO NOTHING;

-- ============================================================================
-- 7. RPC ATOMIK: PILIH JADWAL PUBLIK (/danus/plotting) DENGAN ROW-LEVEL LOCK
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_public_select_danus_day(
  p_member_id UUID,
  p_nim TEXT,
  p_day_of_week TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plotting_open TEXT;
  v_member public.members%ROWTYPE;
  v_quota public.danus_day_quotas%ROWTYPE;
  v_assigned_count INT;
  v_clean_nim TEXT;
BEGIN
  -- 1) Pastikan periode plotting publik sedang dibuka
  SELECT LOWER(TRIM(value))
  INTO v_plotting_open
  FROM public.app_settings
  WHERE key = 'danus_plotting_open';

  IF COALESCE(v_plotting_open, 'false') <> 'true' THEN
    RAISE EXCEPTION 'PLOTTING_CLOSED: Periode plotting jadwal Danus saat ini sedang ditutup/terkunci.';
  END IF;

  -- 2) Validasi input dasar
  IF p_member_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_MEMBER: Anggota wajib dipilih.';
  END IF;

  v_clean_nim := LOWER(TRIM(COALESCE(p_nim, '')));
  IF length(v_clean_nim) < 3 THEN
    RAISE EXCEPTION 'INVALID_NIM: NIM wajib diisi dengan benar untuk verifikasi identitas.';
  END IF;

  IF p_day_of_week NOT IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT') THEN
    RAISE EXCEPTION 'INVALID_DAY: Hari Danus harus SENIN, SELASA, RABU, KAMIS, atau JUMAT.';
  END IF;

  -- 3) Kunci baris anggota (row-level lock)
  SELECT * INTO v_member
  FROM public.members
  WHERE id = p_member_id
  FOR UPDATE;

  IF NOT FOUND OR v_member.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: Anggota aktif tidak ditemukan.';
  END IF;

  -- 4) Verifikasi NIM
  IF LOWER(TRIM(v_member.nim)) <> v_clean_nim THEN
    RAISE EXCEPTION 'NIM_MISMATCH: NIM tidak sesuai dengan nama anggota yang dipilih.';
  END IF;

  -- 5) Cek apakah anggota sudah memilih hari sebelumnya (terkunci setelah tersimpan)
  IF v_member.danus_day IS NOT NULL THEN
    RAISE EXCEPTION 'ALREADY_LOCKED: Jadwal Anda sudah terkunci pada hari %. Hubungi pengurus Danus/Inti jika perlu perubahan.', v_member.danus_day;
  END IF;

  -- 6) Kunci baris kuota divisi + hari untuk mencegah race condition kuota minus
  SELECT * INTO v_quota
  FROM public.danus_day_quotas
  WHERE division_id = v_member.division_id
    AND day_of_week = p_day_of_week
  FOR UPDATE;

  IF NOT FOUND OR v_quota.quota <= 0 THEN
    RAISE EXCEPTION 'QUOTA_UNAVAILABLE: Kuota hari % untuk divisi Anda tidak tersedia.', p_day_of_week;
  END IF;

  SELECT COUNT(*)
  INTO v_assigned_count
  FROM public.members
  WHERE division_id = v_member.division_id
    AND status = 'ACTIVE'
    AND danus_day = p_day_of_week;

  IF v_assigned_count >= v_quota.quota THEN
    RAISE EXCEPTION 'QUOTA_FULL: Slot hari % untuk divisi Anda sudah penuh (%/%). Silakan pilih hari lain.',
      p_day_of_week, v_assigned_count, v_quota.quota;
  END IF;

  -- 7) Simpan danus_day
  UPDATE public.members
  SET danus_day = p_day_of_week
  WHERE id = v_member.id;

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
    NULL,
    'PUBLIC_SELECT_DANUS_DAY',
    'members',
    v_member.id,
    jsonb_build_object(
      'full_name', v_member.full_name,
      'danus_day', NULL
    ),
    jsonb_build_object(
      'full_name', v_member.full_name,
      'division_id', v_member.division_id,
      'danus_day', p_day_of_week,
      'division_slot_after', format('%s/%s', v_assigned_count + 1, v_quota.quota)
    ),
    'Pemilihan jadwal Danus mandiri via /danus/plotting'
  );

  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'full_name', v_member.full_name,
    'danus_day', p_day_of_week,
    'remaining_division_quota', v_quota.quota - (v_assigned_count + 1)
  );
END;
$$;

-- ============================================================================
-- 8. RPC ATOMIK: CLEAR / RESET PLOTTINGAN SEMESTER (KHUSUS INTI & DANUS)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_clear_danus_plotting(
  p_confirmation_phrase TEXT,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_open_sessions_count INT := 0;
  v_affected_count INT := 0;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('INTI', 'DANUS') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus INTI atau DANUS aktif yang dapat mereset plottingan semester.';
  END IF;

  IF TRIM(COALESCE(p_confirmation_phrase, '')) <> 'CLEAR JADWAL' THEN
    RAISE EXCEPTION 'INVALID_CONFIRMATION: Ketik frasa konfirmasi "CLEAR JADWAL" secara persis.';
  END IF;

  -- Blokir jika masih ada sesi Danus berstatus OPEN
  SELECT COUNT(*)
  INTO v_open_sessions_count
  FROM public.danus_sessions
  WHERE status = 'OPEN';

  IF v_open_sessions_count > 0 THEN
    RAISE EXCEPTION 'OPEN_SESSION_EXISTS: Reset jadwal diblokir karena masih ada % sesi Danus berstatus OPEN. Tutup atau batalkan sesi aktif terlebih dahulu.', v_open_sessions_count;
  END IF;

  -- Hitung anggota terdampak lalu reset danus_day menjadi NULL
  SELECT COUNT(*)
  INTO v_affected_count
  FROM public.members
  WHERE danus_day IS NOT NULL;

  UPDATE public.members
  SET danus_day = NULL
  WHERE danus_day IS NOT NULL;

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
    'CLEAR_DANUS_PLOTTING',
    'members',
    NULL,
    jsonb_build_object(
      'affected_members_count', v_affected_count
    ),
    jsonb_build_object(
      'danus_day', NULL,
      'affected_members_count', v_affected_count,
      'executed_by_role', v_actor.role,
      'executed_at', now()
    ),
    format('Clear / Reset plottingan jadwal Danus semester (%s anggota terdampak)', v_affected_count)
  );

  RETURN jsonb_build_object(
    'affected_members_count', v_affected_count,
    'executed_at', now()
  );
END;
$$;

-- ============================================================================
-- 9. PERBARUI RPC BUAT SESI DANUS: BERBASIS HARI (SENIN-JUMAT), CUTOFF & MODAL
-- ============================================================================
DROP FUNCTION IF EXISTS public.rpc_create_danus_session(TEXT, DATE, BIGINT, BIGINT, TEXT, UUID, BIGINT, TEXT, UUID[], UUID);

CREATE OR REPLACE FUNCTION public.rpc_create_danus_session(
  p_title TEXT,
  p_session_date DATE,
  p_session_day TEXT,
  p_cutoff_time TEXT DEFAULT NULL,
  p_unit_price BIGINT DEFAULT NULL,
  p_late_fine_amount BIGINT DEFAULT NULL,
  p_capital_source TEXT DEFAULT 'INTI_CASH',
  p_capital_account_id UUID DEFAULT NULL,
  p_capital_amount BIGINT DEFAULT 0,
  p_product_capital_amount BIGINT DEFAULT 0,
  p_packaging_capital_amount BIGINT DEFAULT 0,
  p_capital_owner_name TEXT DEFAULT NULL,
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
  v_default_unit_price BIGINT := 30000;
  v_default_late_fine BIGINT := 30000;
  v_cutoff_time TEXT := '10:00';
  v_unit_price BIGINT;
  v_late_fine BIGINT;
  v_cutoff_at TIMESTAMPTZ;
  v_day_member_ids UUID[];
  v_participant_count INT := 0;
  v_session_id UUID;
  v_effective_capital_account_id UUID := NULL;
  v_new_capital_balance BIGINT := NULL;
  v_effective_capital_amount BIGINT := 0;
  v_prod_capital BIGINT := GREATEST(COALESCE(p_product_capital_amount, 0), 0);
  v_pack_capital BIGINT := GREATEST(COALESCE(p_packaging_capital_amount, 0), 0);
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('DANUS', 'INTI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus DANUS atau INTI aktif yang dapat membuka sesi Danus.';
  END IF;

  v_clean_title := trim(COALESCE(p_title, ''));
  IF length(v_clean_title) < 2 THEN
    RAISE EXCEPTION 'INVALID_TITLE: Judul sesi Danus wajib diisi minimal 2 karakter.';
  END IF;

  IF p_session_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_SESSION_DATE: Tanggal sesi Danus wajib diisi.';
  END IF;

  IF p_session_day IS NULL OR p_session_day NOT IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT') THEN
    RAISE EXCEPTION 'INVALID_SESSION_DAY: Hari sesi Danus wajib dipilih (SENIN s/d JUMAT).';
  END IF;

  IF p_capital_source NOT IN ('INTI_CASH', 'PERSONAL_ADVANCE') THEN
    RAISE EXCEPTION 'INVALID_CAPITAL_SOURCE: Sumber modal harus INTI_CASH atau PERSONAL_ADVANCE.';
  END IF;

  IF p_capital_amount IS NULL OR p_capital_amount < 0 THEN
    RAISE EXCEPTION 'INVALID_CAPITAL_AMOUNT: Nominal modal harus >= Rp 0.';
  END IF;

  -- Jika rincian modal produk/packaging diisi, gunakan jumlahnya jika p_capital_amount = 0
  IF (v_prod_capital + v_pack_capital) > 0 AND p_capital_amount = 0 THEN
    v_effective_capital_amount := v_prod_capital + v_pack_capital;
  ELSE
    v_effective_capital_amount := p_capital_amount;
  END IF;

  -- Baca default konfigurasi dari app_settings
  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 30000)
  INTO v_default_unit_price
  FROM public.app_settings WHERE key = 'danus_unit_price';

  SELECT COALESCE(NULLIF(trim(value), '')::BIGINT, 30000)
  INTO v_default_late_fine
  FROM public.app_settings WHERE key = 'danus_late_fine';

  SELECT COALESCE(NULLIF(trim(value), ''), '10:00')
  INTO v_cutoff_time
  FROM public.app_settings WHERE key = 'danus_cutoff_time';

  IF p_cutoff_time IS NOT NULL AND trim(p_cutoff_time) ~ '^([01]\d|2[0-3]):[0-5]\d$' THEN
    v_cutoff_time := trim(p_cutoff_time);
  ELSIF v_cutoff_time !~ '^([01]\d|2[0-3]):[0-5]\d$' THEN
    v_cutoff_time := '10:00';
  END IF;

  v_unit_price := COALESCE(p_unit_price, v_default_unit_price);
  v_late_fine := COALESCE(p_late_fine_amount, v_default_late_fine);

  IF v_unit_price < 0 OR v_late_fine < 0 THEN
    RAISE EXCEPTION 'INVALID_PRICING: Harga paket dan nominal denda telat harus >= Rp 0.';
  END IF;

  -- Hitung cutoff presisi di zona waktu Asia/Jakarta (WIB)
  v_cutoff_at := ((p_session_date::TEXT || ' ' || v_cutoff_time)::TIMESTAMP AT TIME ZONE 'Asia/Jakarta');

  -- Ambil HANYA anggota ACTIVE yang memiliki danus_day = p_session_day
  SELECT array_agg(m.id ORDER BY m.full_name ASC)
  INTO v_day_member_ids
  FROM public.members m
  WHERE m.status = 'ACTIVE'
    AND m.danus_day = p_session_day;

  v_participant_count := COALESCE(array_length(v_day_member_ids, 1), 0);
  IF v_participant_count = 0 THEN
    RAISE EXCEPTION 'EMPTY_DAY_PARTICIPANTS: Tidak ada anggota aktif dengan jadwal Danus hari %.', p_session_day;
  END IF;

  -- Proses sumber modal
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

    IF v_capital_account.current_balance < v_effective_capital_amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_CAPITAL_BALANCE: Saldo akun "%" (%) tidak mencukupi untuk modal sebesar %.',
        v_capital_account.name, v_capital_account.current_balance, v_effective_capital_amount;
    END IF;

    v_new_capital_balance := v_capital_account.current_balance - v_effective_capital_amount;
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

  -- Simpan sesi Danus baru
  INSERT INTO public.danus_sessions (
    title,
    session_date,
    session_day,
    cutoff_at,
    unit_price,
    late_fine_amount,
    capital_source,
    capital_account_id,
    capital_amount,
    product_capital_amount,
    packaging_capital_amount,
    capital_owner_name,
    status,
    created_by
  )
  VALUES (
    v_clean_title,
    p_session_date,
    p_session_day,
    v_cutoff_at,
    v_unit_price,
    v_late_fine,
    p_capital_source,
    v_effective_capital_account_id,
    v_effective_capital_amount,
    v_prod_capital,
    v_pack_capital,
    v_clean_owner_name,
    'OPEN',
    p_actor_id
  )
  RETURNING id INTO v_session_id;

  -- Masukkan hanya peserta aktif hari tersebut
  INSERT INTO public.danus_participants (
    session_id,
    member_id,
    pickup_status,
    payment_status,
    payment_method,
    payment_account_id,
    amount_paid,
    fine_generated
  )
  SELECT
    v_session_id,
    mid,
    'PENDING',
    'UNPAID',
    NULL,
    NULL,
    0,
    false
  FROM unnest(v_day_member_ids) AS mid;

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
      'session_day', p_session_day,
      'cutoff_at', v_cutoff_at,
      'unit_price', v_unit_price,
      'late_fine_amount', v_late_fine,
      'capital_source', p_capital_source,
      'capital_account_id', v_effective_capital_account_id,
      'capital_amount', v_effective_capital_amount,
      'product_capital_amount', v_prod_capital,
      'packaging_capital_amount', v_pack_capital,
      'capital_owner_name', v_clean_owner_name,
      'capital_account_new_balance', v_new_capital_balance,
      'participant_count', v_participant_count
    ),
    format('Pembukaan sesi Danus hari %s: %s (%s peserta)', p_session_day, v_clean_title, v_participant_count)
  );

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'session_day', p_session_day,
    'cutoff_at', v_cutoff_at,
    'unit_price', v_unit_price,
    'late_fine_amount', v_late_fine,
    'participant_count', v_participant_count,
    'capital_amount', v_effective_capital_amount,
    'capital_account_new_balance', v_new_capital_balance
  );
END;
$$;

-- ============================================================================
-- 10. PERBARUI RPC PESERTA DANUS: DUKUNG METODE CASH / QRIS, UBAH & BATAL BAYAR
-- ============================================================================
DROP FUNCTION IF EXISTS public.rpc_record_danus_participant(UUID, TEXT, BOOLEAN, UUID, UUID);

CREATE OR REPLACE FUNCTION public.rpc_record_danus_participant(
  p_participant_id UUID,
  p_pickup_status TEXT DEFAULT NULL,
  p_record_payment BOOLEAN DEFAULT false,
  p_payment_method TEXT DEFAULT NULL,
  p_payment_action TEXT DEFAULT NULL,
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
  v_effective_action TEXT;
  v_next_pickup TEXT;
  v_next_payment_status TEXT;
  v_next_payment_method TEXT;
  v_next_payment_account_id UUID;
  v_next_amount_paid BIGINT;
  v_next_fine_generated BOOLEAN;
  v_new_balance BIGINT := NULL;
  v_generated_fine_id UUID := NULL;
  v_voided_fines_count INT := 0;
  v_audit_action TEXT;
  v_audit_reason TEXT;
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

  -- Tentukan aksi pembayaran efektif
  IF p_payment_action IS NOT NULL THEN
    v_effective_action := UPPER(TRIM(p_payment_action));
  ELSIF COALESCE(p_record_payment, false) THEN
    v_effective_action := 'PAY';
  ELSE
    v_effective_action := NULL;
  END IF;

  IF p_pickup_status IS NULL AND v_effective_action IS NULL THEN
    RAISE EXCEPTION 'NO_ACTION_SPECIFIED: Pilih perubahan status pengambilan atau aksi pembayaran.';
  END IF;

  IF p_pickup_status IS NOT NULL AND p_pickup_status NOT IN ('PENDING', 'TAKEN', 'FORFEITED') THEN
    RAISE EXCEPTION 'INVALID_PICKUP_STATUS: Status pengambilan harus PENDING, TAKEN, atau FORFEITED.';
  END IF;

  IF v_effective_action IS NOT NULL AND v_effective_action NOT IN ('PAY', 'SWITCH_METHOD', 'CANCEL_PAYMENT') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_ACTION: Aksi pembayaran harus PAY, SWITCH_METHOD, atau CANCEL_PAYMENT.';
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
    RAISE EXCEPTION 'SESSION_CLOSED: Sesi Danus sudah berstatus % dan tidak dapat diubah lagi.', v_session.status;
  END IF;

  v_next_pickup := COALESCE(p_pickup_status, v_participant.pickup_status);
  v_next_payment_status := v_participant.payment_status;
  v_next_payment_method := v_participant.payment_method;
  v_next_payment_account_id := v_participant.payment_account_id;
  v_next_amount_paid := v_participant.amount_paid;
  v_next_fine_generated := v_participant.fine_generated;

  IF v_effective_action = 'PAY' THEN
    IF v_participant.payment_status <> 'UNPAID' THEN
      RAISE EXCEPTION 'ALREADY_PAID: Pembayaran peserta ini sudah berstatus %.', v_participant.payment_status;
    END IF;

    IF p_payment_method IS NULL OR p_payment_method NOT IN ('CASH', 'QRIS') THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Metode pembayaran Danus wajib CASH atau QRIS.';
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
    v_next_payment_method := p_payment_method;
    v_next_payment_account_id := v_danus_account.id;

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

    v_audit_action := 'RECORD_DANUS_PAYMENT';
    v_audit_reason := format('Pencatatan pembayaran paket Danus via %s (%s)', p_payment_method, v_next_payment_status);

  ELSIF v_effective_action = 'SWITCH_METHOD' THEN
    IF v_participant.payment_status NOT IN ('PAID_ON_TIME', 'PAID_LATE') THEN
      RAISE EXCEPTION 'NOT_PAID: Hanya peserta yang sudah bayar yang dapat diubah metode pembayarannya.';
    END IF;

    IF p_payment_method IS NULL OR p_payment_method NOT IN ('CASH', 'QRIS') THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Metode pembayaran baru wajib CASH atau QRIS.';
    END IF;

    IF v_participant.payment_method = p_payment_method THEN
      RAISE EXCEPTION 'SAME_METHOD: Metode pembayaran peserta sudah %.', p_payment_method;
    END IF;

    v_next_payment_method := p_payment_method;
    v_audit_action := 'SWITCH_DANUS_PAYMENT_METHOD';
    v_audit_reason := format('Ubah metode bayar Danus dari %s ke %s', COALESCE(v_participant.payment_method, '-'), p_payment_method);

  ELSIF v_effective_action = 'CANCEL_PAYMENT' THEN
    IF v_participant.payment_status NOT IN ('PAID_ON_TIME', 'PAID_LATE') THEN
      RAISE EXCEPTION 'NOT_PAID: Pembayaran peserta belum tercatat atau tidak dapat dibatalkan.';
    END IF;

    -- Kembalikan saldo DANUS_WALLET dari akun asal (atau akun yang dipilih jika data lama belum punya payment_account_id)
    v_next_payment_account_id := COALESCE(v_participant.payment_account_id, p_danus_account_id);
    IF v_next_payment_account_id IS NULL THEN
      RAISE EXCEPTION 'DANUS_ACCOUNT_REQUIRED: Akun DANUS_WALLET asal diperlukan untuk membatalkan pembayaran.';
    END IF;

    SELECT * INTO v_danus_account
    FROM public.cash_accounts
    WHERE id = v_next_payment_account_id
    FOR UPDATE;

    IF NOT FOUND OR v_danus_account.wallet_group <> 'DANUS_WALLET' THEN
      RAISE EXCEPTION 'INVALID_DANUS_ACCOUNT: Akun DANUS_WALLET tidak ditemukan.';
    END IF;

    IF v_danus_account.current_balance < v_participant.amount_paid THEN
      RAISE EXCEPTION 'INSUFFICIENT_DANUS_BALANCE: Saldo akun "%" (%) kurang dari nominal pembatalan (%).',
        v_danus_account.name, v_danus_account.current_balance, v_participant.amount_paid;
    END IF;

    v_new_balance := v_danus_account.current_balance - v_participant.amount_paid;
    UPDATE public.cash_accounts
    SET current_balance = v_new_balance
    WHERE id = v_danus_account.id;

    -- Void denda telat yang masih UNPAID untuk peserta ini (DILARANG hard delete)
    IF v_participant.fine_generated THEN
      UPDATE public.fines_and_settlements
      SET status = 'VOIDED',
          notes = trim(COALESCE(notes, '') || ' [VOID: Pembayaran Danus dibatalkan saat sesi OPEN]')
      WHERE reference_id = v_participant.id
        AND type = 'DANUS_LATE'
        AND status = 'UNPAID'
        AND paid_amount = 0;

      GET DIAGNOSTICS v_voided_fines_count = ROW_COUNT;
    END IF;

    v_next_payment_status := 'UNPAID';
    v_next_payment_method := NULL;
    v_next_payment_account_id := NULL;
    v_next_amount_paid := 0;
    v_next_fine_generated := false;
    v_audit_action := 'CANCEL_DANUS_PAYMENT';
    v_audit_reason := format('Pembatalan pembayaran Danus (%s) saat sesi masih OPEN', COALESCE(v_participant.payment_method, '-'));
  ELSE
    v_audit_action := 'UPDATE_DANUS_PICKUP';
    v_audit_reason := 'Perubahan status pengambilan paket Danus ke ' || v_next_pickup;
  END IF;

  UPDATE public.danus_participants
  SET pickup_status = v_next_pickup,
      payment_status = v_next_payment_status,
      payment_method = v_next_payment_method,
      payment_account_id = v_next_payment_account_id,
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
    v_audit_action,
    'danus_participants',
    v_participant.id,
    jsonb_build_object(
      'pickup_status', v_participant.pickup_status,
      'payment_status', v_participant.payment_status,
      'payment_method', v_participant.payment_method,
      'payment_account_id', v_participant.payment_account_id,
      'amount_paid', v_participant.amount_paid,
      'fine_generated', v_participant.fine_generated
    ),
    jsonb_build_object(
      'session_id', v_session.id,
      'member_id', v_participant.member_id,
      'pickup_status', v_next_pickup,
      'payment_status', v_next_payment_status,
      'payment_method', v_next_payment_method,
      'payment_account_id', v_next_payment_account_id,
      'amount_paid', v_next_amount_paid,
      'fine_generated', v_next_fine_generated,
      'generated_fine_id', v_generated_fine_id,
      'voided_fines_count', v_voided_fines_count,
      'danus_account_new_balance', v_new_balance
    ),
    v_audit_reason
  );

  RETURN jsonb_build_object(
    'participant_id', v_participant.id,
    'pickup_status', v_next_pickup,
    'payment_status', v_next_payment_status,
    'payment_method', v_next_payment_method,
    'amount_paid', v_next_amount_paid,
    'fine_generated', v_next_fine_generated,
    'generated_fine_id', v_generated_fine_id,
    'danus_account_new_balance', v_new_balance
  );
END;
$$;

-- ============================================================================
-- 11. RPC ATOMIK: SOFT-CANCEL SESI DANUS (0 TRANSAKSI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_cancel_danus_session(
  p_session_id UUID,
  p_reason TEXT,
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
  v_capital_account public.cash_accounts%ROWTYPE;
  v_clean_reason TEXT;
  v_paid_count INT := 0;
  v_new_capital_balance BIGINT := NULL;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role NOT IN ('DANUS', 'INTI') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Hanya pengurus DANUS atau INTI aktif yang dapat membatalkan sesi Danus.';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));
  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Alasan pembatalan sesi wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_session
  FROM public.danus_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND: Sesi Danus tidak ditemukan.';
  END IF;

  IF v_session.status <> 'OPEN' THEN
    RAISE EXCEPTION 'SESSION_NOT_OPEN: Hanya sesi berstatus OPEN yang dapat dibatalkan.';
  END IF;

  SELECT COUNT(*)
  INTO v_paid_count
  FROM public.danus_participants
  WHERE session_id = p_session_id
    AND (payment_status <> 'UNPAID' OR amount_paid > 0);

  IF v_paid_count > 0 THEN
    RAISE EXCEPTION 'SESSION_HAS_TRANSACTIONS: Sesi tidak dapat dibatalkan karena sudah memiliki % transaksi pembayaran. Batalkan pembayaran peserta terlebih dahulu atau tutup sesi.', v_paid_count;
  END IF;

  -- Jika modal berasal dari INTI_CASH, kembalikan saldo ke akun modal asal
  IF v_session.capital_source = 'INTI_CASH' AND v_session.capital_amount > 0 AND v_session.capital_account_id IS NOT NULL THEN
    SELECT * INTO v_capital_account
    FROM public.cash_accounts
    WHERE id = v_session.capital_account_id
    FOR UPDATE;

    IF FOUND THEN
      v_new_capital_balance := v_capital_account.current_balance + v_session.capital_amount;
      UPDATE public.cash_accounts
      SET current_balance = v_new_capital_balance
      WHERE id = v_capital_account.id;
    END IF;
  END IF;

  UPDATE public.danus_sessions
  SET status = 'CANCELLED',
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
    'CANCEL_DANUS_SESSION',
    'danus_sessions',
    v_session.id,
    jsonb_build_object(
      'status', 'OPEN',
      'title', v_session.title,
      'capital_amount', v_session.capital_amount,
      'capital_source', v_session.capital_source
    ),
    jsonb_build_object(
      'status', 'CANCELLED',
      'capital_refunded_balance', v_new_capital_balance
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'status', 'CANCELLED',
    'capital_refunded', CASE WHEN v_session.capital_source = 'INTI_CASH' THEN v_session.capital_amount ELSE 0 END
  );
END;
$$;

-- ============================================================================
-- 12. RPC ATOMIK: KOREKSI DARURAT CUTOFF SESI DANUS (KHUSUS INTI BER-AUDIT LOG)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_update_danus_session_cutoff(
  p_session_id UUID,
  p_new_cutoff_time TEXT,
  p_reason TEXT,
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
  v_clean_time TEXT;
  v_clean_reason TEXT;
  v_new_cutoff_at TIMESTAMPTZ;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Aktor wajib disertakan.';
  END IF;

  SELECT * INTO v_actor
  FROM public.users
  WHERE id = p_actor_id;

  IF NOT FOUND OR NOT v_actor.is_active OR v_actor.role <> 'INTI' THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR: Koreksi darurat cutoff sesi Danus hanya diizinkan untuk pengurus INTI aktif.';
  END IF;

  v_clean_time := trim(COALESCE(p_new_cutoff_time, ''));
  IF v_clean_time !~ '^([01]\d|2[0-3]):[0-5]\d$' THEN
    RAISE EXCEPTION 'INVALID_CUTOFF_TIME: Format jam cutoff harus HH:MM (WIB, 24 jam).';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));
  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Alasan koreksi darurat cutoff wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_session
  FROM public.danus_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND: Sesi Danus tidak ditemukan.';
  END IF;

  IF v_session.status <> 'OPEN' THEN
    RAISE EXCEPTION 'SESSION_NOT_OPEN: Cutoff hanya dapat dikoreksi pada sesi berstatus OPEN.';
  END IF;

  v_new_cutoff_at := ((v_session.session_date::TEXT || ' ' || v_clean_time)::TIMESTAMP AT TIME ZONE 'Asia/Jakarta');

  UPDATE public.danus_sessions
  SET cutoff_at = v_new_cutoff_at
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
    'EMERGENCY_UPDATE_DANUS_CUTOFF',
    'danus_sessions',
    v_session.id,
    jsonb_build_object(
      'cutoff_at', v_session.cutoff_at
    ),
    jsonb_build_object(
      'cutoff_at', v_new_cutoff_at,
      'cutoff_time_wib', v_clean_time
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'cutoff_at', v_new_cutoff_at
  );
END;
$$;

-- ============================================================================
-- 13. PERBARUI RPC PROCESS MEMBER EXIT: OTOMATIS SET DANUS_DAY = NULL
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
      IF v_paid > 0 THEN
        v_future_prepaid_credit := v_future_prepaid_credit + v_paid;
      END IF;
    END IF;
  END LOOP;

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

  v_raw_total :=
    v_kas_pleno_arrears
    + v_kas_divisi_arrears
    + v_kas_pleno_accelerated
    + v_seragam_remaining
    + v_unpaid_fines_total;

  v_credit_applied := LEAST(v_raw_total, v_future_prepaid_credit);
  v_grand_total := GREATEST(0, v_raw_total - v_credit_applied);

  -- Ubah status anggota menjadi EXITED dan kosongkan jadwal danus_day secara otomatis
  UPDATE public.members
  SET status = 'EXITED',
      exited_at = now(),
      danus_day = NULL
  WHERE id = p_member_id;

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
      'nim', v_member.nim,
      'danus_day', v_member.danus_day
    ),
    jsonb_build_object(
      'status', 'EXITED',
      'danus_day', NULL,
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
-- 14. HAK AKSES FUNGSI RPC FASE 5B (HANYA service_role)
-- ============================================================================
REVOKE ALL ON FUNCTION public.rpc_public_select_danus_day(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_clear_danus_plotting(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_create_danus_session(TEXT, DATE, TEXT, TEXT, BIGINT, BIGINT, TEXT, UUID, BIGINT, BIGINT, BIGINT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_record_danus_participant(UUID, TEXT, BOOLEAN, TEXT, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_cancel_danus_session(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_update_danus_session_cutoff(UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_process_member_exit(UUID, INT, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_public_select_danus_day(UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_clear_danus_plotting(TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_create_danus_session(TEXT, DATE, TEXT, TEXT, BIGINT, BIGINT, TEXT, UUID, BIGINT, BIGINT, BIGINT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_record_danus_participant(UUID, TEXT, BOOLEAN, TEXT, TEXT, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_danus_session(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_update_danus_session_cutoff(UUID, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_process_member_exit(UUID, INT, UUID) TO service_role;
