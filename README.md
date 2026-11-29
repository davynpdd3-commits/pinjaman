# GADAI & PINJAMAN PRO — SISTEM INFORMASI OPERASIONAL PERUSAHAAN (PWA)

Sistem perangkat lunak internal enterprise yang dirancang khusus untuk mengelola operasional bisnis pegadaian dan pinjaman pribadi/perusahaan secara profesional, aman, dan tersinkronisasi antarperangkat secara real-time.

---

## 🏛️ STRUKTUR PENGGUNA & HAK AKSES (RBAC)

Aplikasi memiliki 4 tingkatan peran (role) yang dapat login bersamaan:
1. **Owner (`owner` / `owner123`)**: Akses penuh. Mengatur modal usaha, branding perusahaan, izin matriks peran, pembatalan/arsip transaksi, serta backup & restore database.
2. **Admin (`admin` / `admin123`)**: Mengelola operasional pinjaman harian, persetujuan kredit, perpanjangan tenor, dan lelang jaminan.
3. **Kasir (`kasir` / `kasir123`)**: Menerima angsuran/pembayaran (pokok, bunga, denda, pelunasan), penerbitan kuitansi resmi, dan pencatatan kas masuk.
4. **Staff (`staff` / `staff123`)**: Mengelola pendaftaran nasabah (KYC), penaksiran nilai barang jaminan, dan penempatan fisik agunan di brankas.

---

## ⚡ FITUR & PRIORITAS UTAMA

- **Database Permanen & ACID**: Menggunakan SQLite terintegrasi dengan mode **WAL (Write-Ahead Logging)** yang menjamin integritas data saat transaksi konkuren tinggi dan tidak ada data hilang saat refresh.
- **Sinkronisasi Multi-Perangkat (Real-time SSE)**: Setiap transaksi, pembayaran, atau perpanjangan langsung memicu siaran event (Server-Sent Events) ke seluruh layar kasir, admin, dan owner tanpa perlu refresh manual.
- **PWA (Progressive Web App)**: Dapat diinstal langsung di Android, iPhone (Safari "Add to Home Screen"), Windows, dan Mac. Memiliki splash screen, ikon resmi, offline shell, dan navigasi bottom bar mobile.
- **Kalkulasi Bunga & Denda Otomatis**:
  - Perhitungan bunga periodik (15 hari, 30 hari, harian, atau flat).
  - Penghitungan denda harian otomatis saat melewati tanggal jatuh tempo ditambah masa tenggang (*grace period*).
- **Pemisahan Finansial Yang Ketat**:
  - Modal Usaha (Setoran/Penarikan Owner)
  - Pokok Pinjaman Disalurkan (Piutang Usaha / Aset Kas keluar)
  - Pokok Dikembalikan (Pengembalian Piutang / BUKAN keuntungan)
  - Pendapatan Bunga, Denda & Admin (Pendapatan Murni / Laba)
  - Pengeluaran Operasional (Gaji, sewa, listrik, ATK)
  - Saldo Kas Riil (Uang fisik & rekening siap pakai)
  - Laba Bersih (Net Profit = Pendapatan Kotor - Beban Usaha)
- **WhatsApp Gateway Terintegrasi**:
  - Mendukung tautan langsung **wa.me** otomatis (gratis & instan tanpa setup server).
  - Mendukung API Gateway resmi (Fonnte, Meta Cloud API, Wablas, WAHA).
  - Pengingat jatuh tempo H-3, peringatan denda keterlambatan, dan pengiriman kuitansi digital.
- **Kalender Jatuh Tempo Visual**: Memetakan jadwal jatuh tempo bulanan, rekap tagihan, dan aksi cepat penagihan.
- **Bukti Digital & Dokumen Resmi**:
  - Kuitansi Pembayaran Digital (Print Thermal & A4)
  - Surat Bukti Kredit / Surat Perjanjian Gadai (SPK) resmi
  - Upload & pratinjau foto KTP dan barang agunan (emas, kendaraan, BPKB, laptop).
- **Audit Log Permanen**: Semua aktivitas tercatat (siapa, kapan, aksi, data lama, data baru, IP address).
- **Pencadangan & Pemulihan Database (Backup & Restore)**: Backup 1-klik, unduh berkas `.sqlite`, dan pemulihan otomatis.

---

## 🚀 CARA MENJALANKAN APLIKASI

### 1. Menjalankan Server & Aplikasi
```bash
npm start
```
Aplikasi akan aktif di:
- **URL**: `http://localhost:5000`

### 2. Menjalankan Mode Pengembangan (Development)
```bash
npm run dev
```

### 3. Menjalankan Uji Mutu (Quality Control Suite)
```bash
npm test
```

---

## 🧪 HASIL QUALITY CONTROL KOMPREHENSIF (14/14 POIN)

Semua 14 poin pengujian yang disyaratkan telah diuji secara otomatis dan lulus 100%:

1. ✅ **Login Semua Role**: Terverifikasi untuk Owner, Admin, Kasir, dan Staff dengan JWT token dan hak akses peran.
2. ✅ **Membuat Nasabah Baru**: Pendaftaran nasabah lengkap dengan KYC, kontak darurat, dan masking NIK untuk privasi.
3. ✅ **Membuat Transaksi Pinjaman**: Pencairan pinjaman gadai divalidasi dengan ketersediaan saldo kas riil.
4. ✅ **Menghitung Bunga Otomatis**: Akurat menghitung bunga berdasarkan persentase dan tenor.
5. ✅ **Menghitung Denda Otomatis**: Akurat menghitung denda harian setelah masa tenggang (*grace period*).
6. ✅ **Mengunggah & Menilai Jaminan**: Pencatatan nilai taksiran, plafon pinjaman maksimal (LTV), lokasi brankas, dan foto.
7. ✅ **Mencatat Pembayaran**: Pemisahan tegas antara pokok pinjaman kembali dengan pendapatan bunga/denda di buku kas.
8. ✅ **Memverifikasi Pembayaran**: Otorisasi kuitansi pembayaran oleh kasir/admin.
9. ✅ **Mengirim Notifikasi WhatsApp**: Pembuatan pesan otomatis berbasis template dan link `wa.me` internasional.
10. ✅ **Menguji Reminder Jatuh Tempo**: Reminder H-3 dan peringatan keterlambatan bekerja optimal.
11. ✅ **Mengekspor Laporan Excel & PDF**: Berkas `.xlsx` multi-sheet dan dokumen PDF tercetak rapi berlogo perusahaan.
12. ✅ **Tampilan Responsif HP & Desktop**: PWA manifest, service worker caching, dan mobile bottom navigation bar.
13. ✅ **Akses Bersamaan (Concurrency)**: 20 transaksi paralel dieksekusi tanpa error / deadlock berkat SQLite WAL mode.
14. ✅ **Backup dan Pemulihan Database**: Pembuatan berkas cadangan `.sqlite` dan pemulihan database terverifikasi sukses.
