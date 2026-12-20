# Verifikasi Slice 3A

Tanggal: 20 Desember 2026 (Asia/Jakarta). Branch `feat/s3a-employee-history-profile` dari `main` `82a95f0` (merge S2, termasuk perbaikan regresi S1 `fd94212`). Cakupan hanya S3A: Riwayat Absensi dan Profil Saya untuk Karyawan, mode mock. Tidak ada dependency baru dan S3B belum dimulai.

## Ringkasan implementasi

- **Mock API.** `attendance.history(filter)` memakai sesi aktif dan validasi Zod (422 `INVALID_MONTH` atau `VALIDATION_ERROR`). Hari diklasifikasikan oleh `rules.ts` seperti `calendar`, lalu difilter, diurutkan dan dipaginasi lewat `lib/attendance/history.ts`. Baris hanya hari kerja eligible sampai hari ini.
- **Foto profil.** `employees.updateOwnPhoto(file)` menerima JPG/PNG yang terbaca, maksimal 2 MB, memakai validator foto S2 (413 `PHOTO_TOO_LARGE`, 422 `INVALID_PHOTO`). Foto disimpan in-memory sebagai object URL per scenario dan karyawan, lalu ditimpakan ke `employees.self`, `auth.me` dan login berikutnya di tab yang sama. Dataset dan localStorage tetap `avatarUrl: null`.
- **UI bersama.**
  - `DataTable` minimal: caption, `th scope`, skeleton dan `aria-busy`.
  - `Pagination`: rentang hasil, tombol halaman dengan `aria-current`, prev/next nonaktif di ujung.
  - `Avatar` mendapat ukuran `fill`.
- **Riwayat** (`features/employee-history`):
  - Rekap "Rekap kehadiran" dihitung dari `calendar` dan `metrics.monthlyBreakdown` untuk satu bulan penuh.
  - Empat StatCard; hanya "Ketepatan waktu" yang crimson. Persentase tampil "—" bila belum ada hari hadir.
  - Kartu "Riwayat harian" berisi pencarian (debounce), status, urutan dan Reset. Bulan, filter, urutan dan halaman tersimpan di URL.
  - Tabel 8 baris per halaman. Di mobile baris ditumpuk dan header tetap tersedia untuk pembaca layar.
  - Ekspor CSV dan tombol "Lihat" yang membuka AttendanceReceipt S2 (metadata saja).
- **Profil** (`features/profile`):
  - Banner flat `#FEF2F2` dengan skyline dan Deka dari aset lokal.
  - "Data karyawan" (read-only, salin NIK dan email dengan fallback teks) dan "Jadwal kerja" dari `rules.ts`.
  - "Absensi terakhir": bulan ini, lalu bulan sebelumnya bila masih dalam periode; maksimal dua bulan.
  - Dialog "Ubah foto profil". Setelah simpan, cache `employees.self` dan sesi diperbarui sehingga avatar profil dan topbar berubah tanpa logout.

## Keputusan dan deviasi

1. h1 `#page-heading` tetap "Riwayat Absensi" dan "Profil Saya" (visually hidden, judul juga tampil di topbar). Judul visual 04D ditampilkan sebagai h2: "Rekap kehadiran" dan nama karyawan.
2. Label 04D "Tidak hadir" menjadi "Tidak ada catatan" sesuai spec. Status HADIR di Riwayat tampil "Tepat waktu", di Profil "Hadir" (sama seperti 04D).
3. Kolom CSV: Tanggal, Jam masuk (WIB), Lokasi, Status, Terlambat (menit). Kolom "Sumber foto" dari 04D dihapus. File memakai BOM UTF-8, CRLF, semua sel dikutip, dan sel yang diawali `= + - @`, tab atau CR diberi apostrof.
4. Toolbar Riwayat memakai kontrol native dengan label sr-only, seperti 04D. Select dan Input bersama tidak dipakai di sini karena label visual dan placeholder-nya berbeda dari mockup.
5. Saat kotak tanggal disembunyikan (≤ 51rem dan ≤ 25rem), nomor tanggal pindah ke baris bulan ("18 Desember"). Di 04D nomor tanggal hilang pada layar ≤ 400 px.
6. "Gunakan foto awal" tidak ditampilkan karena seed tidak punya foto awal (`avatarUrl: null`). Info "hanya berlaku di tab ini" hanya muncul di mode mock.
7. Test S2 yang mengharapkan `attendance.history` 501 diperbarui menjadi "EMPLOYEE-only": HRD tetap 403. Pemeriksaan role tidak dilemahkan.

## Hasil pemeriksaan

| Pemeriksaan | Hasil |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS (0 warning) |
| `npm test` | PASS 245/245 (8 test baru di `tests/history.test.ts`) |
| `npm run build` | PASS (diulang setelah perbaikan CSS mobile) |
| Smoke browser S3A (Edge headless, 1440 dan 390) | 23/24 pada run penuh. Satu kegagalan berasal dari race di skrip: pencarian dibaca sebelum render. Re-run terarah: pencarian dan filter PASS 3/3, layout mobile 390/360 PASS. |
| `git diff --check` | PASS |

Smoke test mencakup:
- login Karyawan, Riwayat (rekap, filter, Reset, pencarian, paging, CSV lintas halaman, receipt tanpa foto, Escape dan fokus kembali);
- Profil (salin NIK lewat fallback teks karena clipboard headless ditolak; foto invalid, foto > 2 MB, Batal; foto valid tersinkron ke avatar profil dan topbar; Tab tetap di dialog; "Lihat riwayat" ke bulan record);
- tidak ada overflow di 390/1440 dan tidak ada error console.

Gambar uji sintetis dibuat oleh skrip.

## Kriteria S3A

- [x] Riwayat: rekap bulan penuh, 4 StatCard, "—" tanpa penyebut, total menit terlambat.
- [x] Filter dan urutan diterapkan sebelum paginasi; URL menyimpan state; perubahan filter kembali ke halaman 1; Reset mempertahankan bulan.
- [x] CSV memuat semua hasil terfilter sesuai urutan, aman dari formula, nonaktif saat kosong, bernama `Riwayat-{NIK}-{YYYY-MM}.csv`.
- [x] Receipt dari Riwayat dan Profil hanya metadata (tanpa foto, URL bukti atau koordinat).
- [x] Profil: data read-only, salin dengan fallback, jadwal dari `rules.ts`, absensi terakhir dengan batas dua bulan.
- [x] Foto profil: validasi 2 MB/JPG/PNG, Batal tidak mengubah avatar, tersinkron tanpa logout, tidak disimpan ke localStorage.
- [x] Isolasi akun: foto dan riwayat tidak terbawa ke akun lain (unit test).
- [x] Absensi baru muncul di Riwayat dan Profil tanpa reload. Key `history` mengandung `attendance` sehingga ikut `invalidateAfterSubmit`. Diuji di browser pada alur integrasi S3B ([s3b-verification.md](s3b-verification.md)).

## Perbandingan visual dengan 04D

Screenshot ada di `apps/web/.browser-artifacts/s3a/` (01–06, tidak di-commit). Layout, ukuran kartu, tabel, toolbar, banner, panel dan dialog sesuai 04D pada 1440 dan 390. Selisih kecil:
- radius kartu memakai token 24 px (04D 22 px);
- skyline dari aset SVG lokal;
- tombol "Ekspor CSV" memakai Button standar.

## Reproduksi (CMD)

```
cd C:\Projects\Dexa-WFH\apps\web
set PATH=C:\Projects\Dexa-WFH\.s0-tools\node-v24.24.0-win-x64;%PATH%
npm run lint && npm test && npm run build
npm run dev
```
