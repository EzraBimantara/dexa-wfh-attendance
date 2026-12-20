# Verifikasi Slice 3B

Tanggal: 20 Desember 2026 (Asia/Jakarta). Branch `feat/s3b-hrd-monitoring` dari `main` `6ce274a` (merge S3A `f04dcd9`). Cakupan hanya `/admin/monitoring` untuk ADMIN_HRD dalam mode mock, read-only. Tidak ada dependency baru. S4 belum dimulai.

## Ringkasan implementasi

- **Mock API** (`src/api/mock/monitoring.ts`).
  - Endpoint: `employees.divisions`, `monitoring.summary`, `list`, `detail` dan `photo`.
  - Transport memeriksa role sebelum lookup: 401 tanpa sesi, 403 untuk Karyawan.
  - Setiap baris adalah satu hasil `rules.classifyDay`, mencakup seluruh roster eligible pada tanggal itu. Hari libur dan karyawan di luar interval aktif tidak menjadi baris. Tanggal mendatang ditolak.
  - `metrics.dashboard` menghitung seluruh scope sebelum filter tabel dan pagination. Tren berisi hingga tujuh hari kerja sampai tanggal pilihan, tanpa melewati awal data.
  - `list` menjalankan scope, pencarian nama/NIK, status, urutan lalu halaman. Waktu kosong selalu di akhir; NIK menjadi tie-breaker.
  - Detail mengambil lokasi mentah dan Blob bukti hanya dari store in-memory.
- **UI** (`src/features/monitoring`).
  - Sapaan dari sesi, ringkasan satu kalimat dari summary, dan Deka dengan Overlay "Panduan Deka".
  - Judul dengan tanggal (native date input, batas min/max dari server) dan divisi.
  - Lima StatCard; hanya Ketepatan Waktu yang crimson.
  - Tren berupa grouped bars HTML (token `chart-present`/`chart-late`), dengan tooltip saat hover, focus atau tap, serta `aria-label` per hari.
  - Kartu "Daftar absensi" berisi toolbar (cari, status, urutan, reset, Ekspor CSV), `DataTable` 10 baris dan `Pagination`.
  - Modal "Detail absensi" read-only. Foto diambil hanya bila `photoAvailable`. Object URL dicabut saat modal ditutup, record berganti atau logout.
  - State tersimpan di URL (`date`, `division`, `q`, `status`, `sort`, `page`). Query key memakai `domainKey`; foto memakai `gcTime: 0`. Data di-refresh pada pukul 06.00, 08.00.01, 17.00 dan tengah malam WIB.
- **Reuse kecil.** `DataTable` mendapat `ariaSort` opsional. CSV S3A mendapat `csvDocument` yang juga dipakai `historyCsv`. `attendance.ts` mengekspor guard konteks yang sama untuk dipakai monitoring.

## Keputusan terbuka (kontrak DRAFT)

1. `monitoring.summary` menerima scope tanpa `date` (`MonitoringSummaryQuery`). Dalam kasus ini server memakai tanggal WIB hari ini dan mengembalikannya di `DashboardSummary.date`. Dengan begitu HRD tidak memakai jam perangkat maupun `attendance.state`.
2. `DashboardSummary.availableFrom` (opsional) menjadi batas bawah tanggal. Tanggal di luar rentang menghasilkan 422 `DATE_OUT_OF_RANGE`, lalu UI kembali ke hari ini.

Keduanya perlu dicocokkan dengan kontrak resmi.

## Hasil pemeriksaan

| Pemeriksaan | Hasil |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm test` | PASS 252/252: 245 lama, 7 baru di `tests/monitoring.test.ts`. Dua asersi 501 foto HRD yang usang diperbarui. Cakupan 501 tetap ada lewat endpoint S4. |
| `npm run build` | PASS |
| Integrasi lintas role (Edge headless, satu tab, ON_TIME, tanpa reload/reset) | PASS 19/20 pada run penuh, lalu 5/5 pada cek ulang terarah |
| `git diff --check` | PASS |

**Alur integrasi:**
1. Karyawan submit sekali pukul 07.30 dengan lokasi simulasi dan PNG sintetis.
2. Riwayat dan Profil langsung menampilkan record dengan jam yang sama. Tidak ada foto; bukti untuk karyawan hanya metadata.
3. Logout, login HRD, cari `EMP-001`: hanya satu baris, 07.30 WIB, status Hadir.
4. Summary 11 · 11 · 0 · 6 · 100,0%.
5. Detail menampilkan foto 160×160 yang sama. Setelah ditutup, object URL sudah dicabut.

**Satu kegagalan pada run penuh adalah artefak skrip, bukan bug data.** `element.click()` tidak memfokuskan tombol, sehingga Overlay mengembalikan fokus ke elemen yang terakhir difokus. Cek ulang memakai Enter pada tombol Detail, lalu Escape: fokus kembali ke Detail.

**Unit test baru mencakup:**
- filter global vs tabel;
- ekspor lintas halaman;
- tanggal lampau dan sesudah 17.00;
- denominator nol;
- foto hilang (404);
- penolakan foto untuk Karyawan.

**Checklist.** Checklist S3 di [slices.md](slices.md) diperbarui dan kelima butirnya terpenuhi. Butir boundary 16:59:59, 17:00 dan tengah malam bersandar pada test `rules`/kalender, ditambah skenario LATE/CLOSED monitoring. Butir S3A yang tertunda, Riwayat/Profil tanpa reload, kini tertutup oleh alur integrasi di atas.

## Perbandingan dengan 04D

**Urutan dan tata letak sama:** sapaan + Deka, judul + kontrol, kartu, tren, lalu tabel dengan toolbar di dalam kartu.

**Perbedaan, sesuai spesifikasi final:**
- Ada lima kartu tanpa sparkline atau dial, termasuk "Belum Absen".
- Toolbar mendapat tombol Ekspor CSV.
- Tabel memuat seluruh roster beserta status Belum absen, Tidak ada catatan dan Absensi ditutup.
- Di mobile, baris ditumpuk dan diberi label.
- Tombol "Detail Karyawan" ditunda ke S4.
- Radius kartu memakai token (24 px).

Screenshot lokal (tidak di-commit) ada di `apps/web/.browser-artifacts/s3b/`, berukuran 1440 dan 390 px:
- 01 monitoring desktop
- 02 monitoring mobile
- 03 detail desktop
- 04 detail mobile

## Reproduksi (CMD)

```
cd C:\Projects\Dexa-WFH\apps\web
set PATH=C:\Projects\Dexa-WFH\.s0-tools\node-v24.24.0-win-x64;%PATH%
npm run typecheck && npm run lint && npm test && npm run build
npm run dev
```
Lalu login "Akun HRD" (DEV mock) dan buka `/admin/monitoring`.
