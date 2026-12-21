# Frontend slices
Anggaran 12 jam efektif, 1,5 hari @ 8 jam. Asumsi aset 04D siap, kontrak draft diterima, tanpa integrasi backend nyata. Estimasi agresif untuk satu developer dengan AI coding. Setiap slice dimulai dengan rencana, diakhiri typecheck, lint, build, uji browser dan satu commit.

## S0 — Foundation dan kontrak · 2 jam
Deliverable: Vite, Tailwind, token, font, favicon, UI primitives minimum, ApiClient, mock store, clock, rules dan metrics beserta boundary tests.
- [x] Browser 390 dan 1440px menampilkan font, focus netral dan perisai-centang.
- [x] Dev/mock memuat seed sekali. Reload tidak menggandakan data.
- [x] Tes boundary mencakup 05:59:59, 06:00, 08:00:00, 08:00:01, 16:59:59, 17:00 dan pergantian tanggal WIB.

Bukti implementasi dan batas verifikasi: [s0-verification.md](s0-verification.md).

## S1 — Auth dan shell · 1,5 jam
Deliverable: login, sidebar, guard, session bootstrap, logout dan Mode demo.
- [x] Klik tiap role satu kali menuju dashboard sesuai role. Login salah menampilkan pesan.
- [x] Buka URL role lain menghasilkan 403. Logout lalu Back tidak memulihkan konten.
- [x] Mode demo muncul sebagai popover desktop dan bottom sheet mobile. Build production dan HTTP tidak menampilkan kontrol.

Bukti implementasi, keputusan draft dan batas verifikasi: [s1-verification.md](s1-verification.md).

## S2 — Dashboard dan submit karyawan · 3 jam
Deliverable: ClockCard, kalender, ArrivalChart, ringkasan, form lokasi dan foto, success dan receipt.
- [x] Coba enam preset. Countdown di badge (S4.1: dipindah ke angka utama ClockCard sesuai mockup 06). Hari libur, sebelum buka dan setelah tutup menonaktifkan submit.
- [x] Tolak izin kamera lalu upload JPEG valid. File terlalu besar ditolak. Lokasi atau foto kosong menonaktifkan konfirmasi.
- [x] Simulasikan 07:30 dan 08:12. Status sesuai. Klik ganda tidak menggandakan record.
- [x] Kalender filter dan tooltip bekerja. Setelah sukses, foto hilang dari UI karyawan. Akses photo sebagai karyawan ditolak 403.

Bukti implementasi, keputusan draft dan batas verifikasi: [s2-verification.md](s2-verification.md).

## S3 — Riwayat, profil dan monitoring · 2,5 jam
Deliverable: shared DataTable, pagination, Riwayat, Profil, statistik HRD, trend dan detail read-only.
- [x] Tanggal kerja lampau kosong tampil Tidak ada catatan di kalender dan tabel. Belum Absen HRD untuk tanggal itu nol.
- [x] Hari ini kosong 16:59:59 masih pending. Pukul 17:00 keluar dari pending. Setelah tengah malam menjadi TANPA_CATATAN.
- [x] Logout dari karyawan, masuk HRD pada scenario sama. Foto dapat dibuka hanya dari detail HRD.
- [x] Filter divisi memengaruhi lima metrik, pencarian tabel tidak. Ketepatan dengan penyebut nol tampil em dash.
- [x] Ubah foto profil memperbarui avatar. Export memuat seluruh hasil filter.

Bukti implementasi, keputusan draft dan batas verifikasi: [s3a-verification.md](s3a-verification.md) dan [s3b-verification.md](s3b-verification.md).

## S4 — Master dan regression · 3 jam
Deliverable: tambah, detail, ubah, soft delete, HTTP skeleton, audit akses dan responsivitas.
- [x] Tambah karyawan, duplikasi NIK/email ditolak. Edit divisi dan verifikasi hasil.
- [x] Soft delete menghilangkan akun dari daftar aktif, mempertahankan riwayat dan menolak login.
- [ ] Uji network error, timeout, empty state, retry, 401, 403 dan 409. Semua terbukti kecuali timeout, karena mock dan HTTP skeleton belum punya fasilitas timeout.
- [x] Uji 320, 390, 768, 1024, 1440px, keyboard, Escape, restore focus, reduced motion dan overflow.
- [x] Production build tidak membocorkan kontrol demo. HTTP gagal eksplisit tanpa fixture fallback.

Bukti implementasi, keputusan draft dan batas verifikasi: [s4-verification.md](s4-verification.md).

Total 12 jam. Bila hasil S2 melewati anggaran, laporkan deviasi dan minta keputusan prioritas. Jangan diam-diam menghapus fitur atau melewati verifikasi.
