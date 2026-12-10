# ATURAN KERAS SISTEM KEUANGAN ORGANISASI (WAJIB DIPATUHI)

1. KEAMANAN, ENV & STORAGE:
   - Gunakan variabel server-only: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`, dan `JWT_SECRET`. DILARANG mengekspos kunci ini ke client atau memakai prefiks `NEXT_PUBLIC_`.
   - Semua query Supabase dan operasi Storage WAJIB berjalan di server (Server Actions / API Routes). Karena bucket `receipts` bersifat privat, tampilkan gambar hanya via Signed URL jangka pendek dari server.
   - Validasi PIN personal (bcrypt) dan role ('INTI' | 'DIVISI' | 'DANUS') wajib di server. Kunci akun 15 menit setelah 5x salah PIN. Sesi JWT wajib mengecek `pin_version` & `is_active` di database agar langsung mati saat PIN di-reset atau pengurus dinonaktifkan.

2. INTEGRITAS AKUNTANSI (ANTI-SELISIH):
   - DILARANG melakukan `DELETE` (hard delete) pada data transaksi keuangan. Gunakan status `VOIDED` beserta alasan dan catat ke `audit_logs`.
   - Mutasi saldo (approve setoran, reimburse, tutup sesi danus, pindah buku) WAJIB memakai transaksi PostgreSQL atomik (RPC) untuk mencegah race condition & double-submit.
   - Saldo `INTI_WALLET`, `DIVISI_WALLET`, dan `DANUS_WALLET` TIDAK BOLEH digabung menjadi satu angka total.
   - Saldo awal akun kas dicatat sebagai jurnal `OPENING_BALANCE`, bukan pemasukan iuran.

3. ATURAN OPERASIONAL:
   - Verifikasi Tahap 1 (anggota -> divisi/danus) tanpa upload gambar. Verifikasi Tahap 2 (divisi/danus -> Inti) WAJIB Transfer Bank Jago utuh (1 foto bukti terkompresi < 200 KB), kecuali tombol darurat "Terima Tunai Langsung" khusus role `INTI`. Foto bukti dari batch `REJECTED` wajib dihapus otomatis dari Storage.
   - Role `DANUS` tidak punya akses ke halaman Denda. Denda telat danus (Rp 30.000) digenerate otomatis saat lewat cutoff WIB atau saat sesi ditutup menjadi piutang Rp 60.000. Status pengambilan/hangus makanan dipisah dari status pembayaran.
   - Reimburse modal pribadi Danus dipotong dari Omzet Pokok (bukan laba kotor); jika sesi rugi (`Omzet < Modal`), selisih kurang masuk antrean kekurangan reimburse di Inti.
   - Anggota keluar memicu tagihan tunggal `EXIT_SETTLEMENT` (tunggakan lama + percepatan Kas Pleno s/d bulan akhir + denda belum lunas + piutang danus sesi lalu), menghentikan tagihan rutin baru, dan mendukung penyesuaian/write-off khusus `INTI`.