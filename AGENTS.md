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

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->
