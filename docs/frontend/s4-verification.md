# Verifikasi Slice 4

Tanggal: 20 Desember 2026 (Asia/Jakarta). Branch `feat/s4-employee-master` dari `main` `b87210f` (merge S3B). Cakupan: `/admin/employees` dan Detail Karyawan dari Monitoring, untuk ADMIN_HRD dalam mode mock. Tidak ada dependency baru. Backend tidak dimulai.

## Ringkasan implementasi

- **Mock API** (`src/api/mock/employees.ts`, `monitoring.ts`).
  - Endpoint: `employees.list`, `detail`, `create`, `update`, `softDelete`, `monitoring.employeeSummary` dan `employeeHistory`.
  - Hanya ADMIN_HRD. Role diperiksa sebelum lookup (401/403).
  - NIK dan email unik, termasuk email admin, tanpa membedakan huruf besar. Akun sendiri diabaikan saat edit. Bentrok menghasilkan 409 `EMPLOYEE_CONFLICT` dengan daftar `fields`.
  - Soft delete mengisi `deletedAt`, menutup interval aktif dan menolak login. Record dan bukti tidak dihapus.
  - Riwayat terikat ke `employeeId`, sehingga perubahan NIK tidak memutus riwayat.
  - Validasi memakai satu skema, `src/api/employee-schema.ts`, untuk form dan adapter.
- **UI** (`src/features/employees`).
  - Master: tab dengan jumlah dari API, pencarian, filter divisi, urutan, 10 baris per halaman, reset, state empty/error/retry, dan baris bertumpuk di layar sempit.
  - Satu `EmployeePanel` di sisi kanan mengikuti 04D. Panel melayani Tambah, Detail dan Ubah; Detail → Ubah terjadi di dialog yang sama.
  - Satu `EmployeeForm` dengan live preview dan foto profil.
  - Satu `EmployeeDetail`, dipakai Master dan Monitoring. Isinya: identitas, fakta, ringkasan per bulan dan riwayat read-only dengan filter status. Ekspor CSV mencakup semua halaman.
  - Konfirmasi hapus menyebut nama, NIK dan dampaknya.
- **Monitoring.** Detail absensi mendapat tombol "Detail Karyawan" yang membuka panel yang sama.
- **Reuse kecil.**
  - `Overlay` mendapat varian `panel` dan prop `view`.
  - `Select` mendapat ikon dan chevron; `Button` mendapat `form`; `Input` mendapat `autoFocus` dan `maxLength`.
  - `divisionIcons` dipindah ke `division-icons.ts`.
  - Helper attendance diekspor untuk dipakai ulang.

## Hasil pemeriksaan

| Pemeriksaan | Hasil |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm test` | PASS 257/257. Lima test baru di `tests/employees.test.ts`. Assertion 501 mock S4 di `api.test.ts` diganti uji perilaku nyata, ditambah cek bahwa HTTP gagal 501 tanpa fallback. |
| `npm run build` (mock) | PASS |
| Build HTTP (`VITE_API_MODE=http`) | PASS |
| Kontrol demo di build produksi | Tidak ditemukan di build mock maupun HTTP (grep "Simulasikan gangguan jaringan" dan "Akun HRD") |
| Smoke S4 (Edge headless, satu tab, data sintetis) | PASS 39/39 |
| Cek terarah error dan retry | PASS 4/4 |
| `git diff --check` | PASS |

**Integrasi yang terbukti** (B = browser, U = unit test):

| # | Persyaratan | Bukti |
| --- | --- | --- |
| 1 | Karyawan baru langsung muncul di baris pertama dan jumlah tab bertambah satu | B |
| 2 | Perubahan tampil tanpa reload | B |
| 3 | Email duplikat ditolak dengan 409 di field Email; nilai form tetap | B, U |
| 4 | NIK duplikat ditolak saat create dan edit | U |
| 5 | Edit tanpa mengubah NIK/email sendiri lolos | U |
| 6 | Perubahan divisi tampil di Monitoring | B, U |
| 7 | Akun nonaktif tidak bisa login; akun bisa diaktifkan ulang | B, U |
| 8 | Akun terhapus tidak bisa login | B, U |
| 9 | Soft delete mempertahankan riwayat | U |
| 10 | Detail Karyawan terbuka dari Monitoring | B |
| 11 | HRD tidak punya kontrol untuk mengubah riwayat | B |
| 12 | Foto profil terpisah dari foto bukti | U |

**Cakupan lain yang lulus:**
- Karyawan ditolak lewat route (/403) dan API (403).
- Filter, empty state dan CSV `Absensi-EMP-002-2026-12.csv` tanpa kolom foto.
- Gangguan simulasi pada form dan retry di Master maupun panel.
- Tab, Escape dan pengembalian fokus.
- Reduced motion.
- Tidak ada overflow pada 320/390/768/1024/1440 px.

**Perbaikan dari review screenshot dan cek retry:**
1. Di 390 px, panel Detail terbuka sudah tergulir ke bawah karena fokus awal ke Tutup di footer sticky. Kini fokus ke footer memakai `preventScroll`, dan `scrollTop` terbukti 0.
2. Select Divisi memakai panah native. Kini diganti chevron lucide seperti 04D.
3. Bila tanggal server gagal dimuat, Detail tertahan di "Memuat bulan…". Kini tampil pesan error dengan tombol Coba lagi.

## Penyimpangan dari 04D

- Aksi Hapus (ikon) ditambahkan ke tabel sesuai brief, dengan konfirmasi modal.
- Riwayat memakai tabel S3A, termasuk hari "Tidak ada catatan", dengan pilihan bulan sebagai pengganti teks periode "1–tanggal".
- Radius kartu memakai token 24. Kontrol dan tombol tutup berukuran 44 px.

## Batas dan keputusan terbuka

- **Timeout belum diuji.** Mock dan HTTP skeleton belum punya fasilitas timeout. Error jaringan diuji lewat toggle demo yang ada (500 simulasi) dan normalisasi status 0 di test klien.
- **Saran NIK** mengabaikan NIK milik karyawan terhapus. Bila bentrok, server menjawab 409.
- **Foto profil di mock** hanya tersimpan di memori tab.
- **HTTP.** Operasi S4 lewat HTTP tetap 501 `NOT_IMPLEMENTED`.
- **Kontrak DRAFT.** Hal berikut perlu dicocokkan dengan kontrak resmi:
  - kode `EMPLOYEE_CONFLICT` beserta `fields`;
  - kode `INVALID_DIVISION`;
  - domain email `@dexa.example`, yang saat ini hanya ditegakkan di mock.
- **Screenshot.** Enam file di `apps/web/.browser-artifacts/s4/` dan tidak di-commit.
