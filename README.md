# NNM Treasurer App

Aplikasi web manajemen keuangan dan operasional kepanitiaan **Nihon no Matsuri (NNM)** untuk menggantikan pencatatan manual berbasis spreadsheet.

## Fitur Utama

- **Kas & Arus Keuangan**: Pencatatan kas masuk/keluar, setoran, pemasukan eksternal, pengeluaran/RAB, dan rekap laporan.
- **Denda & Penyelesaian**: Pengelolaan tagihan/denda serta status penyelesaian.
- **Modul Danus (`/danus`)**:
  - **Modal & Menu Harian**: Pengaturan master makanan/produk, packaging, dan harga modal per hari (Senin–Jumat) dengan *snapshot* saat sesi dibuka.
  - **Kuota Harian**: Pembatasan slot total per hari (Senin–Jumat).
  - **Sesi & Absensi**: Pembukaan sesi baru (default paket Rp30.000, dukungan skema *Talangan / Bayar di Akhir*), pencatatan absensi/pembayaran (QRIS/Cash), serta kalkulasi modal, laba kotor, dan profit otomatis.
  - **Responsif Mobile**: Mendukung tampilan mobile (*Card View*) dan *Night Mode*.

## Tech Stack

- **Framework**: Next.js (App Router, TypeScript)
- **Database & Auth**: Supabase
- **Deployment**: Vercel

## Konfigurasi & Infrastruktur

- **Region**: Sesuaikan *Function Region* Vercel dengan region proyek Supabase agar latensi tetap rendah (contoh: `ap-northeast-1` / `hnd1`).
- **Upload Bukti/Nota**: Batas ukuran file maksimal **200 KB**.

## Menjalankan di Lokal

1. Install dependensi:
   ```bash
   npm install
