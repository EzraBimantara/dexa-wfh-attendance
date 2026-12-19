# Arsitektur frontend Dexa WFH

## 1. Tujuan

Satu aplikasi React dengan dua area berbasis role dan satu login. UI memanggil ApiClient yang sama untuk mock dan HTTP. Backend NestJS + MySQL memiliki siklus pengembangan tersendiri. Kontrak pada paket ini berstatus **DRAFT v0 - sinkron dengan kontrak**.

## 2. Struktur target apps/web

Daftar ini menunjukkan target setelah implementasi. Folder kosong disiapkan untuk slice berikutnya. Lihat [README](../../README.md) untuk cakupan paket.

| Path di apps/web | Tanggung jawab dan alasan |
|---|---|
| public/ | Ikon browser dengan URL stabil. |
| tailwind.config.ts | Pemetaan utility ke token sehingga tidak ada palet kedua. |
| src/main.tsx, App.tsx, vite-env.d.ts | Entry, provider dan typing environment saat S0. |
| src/api/client.ts | Interface tunggal yang diimpor feature. |
| src/api/index.ts, errors.ts, query-keys.ts | Pemilihan adapter, normalisasi error dan cache key terpusat. |
| src/api/mock/ | Clock, seed, persistence, session, RBAC dan adapter in-memory. |
| src/api/http/ | Request, multipart, DTO mapper dan adapter NestJS. |
| src/components/ui/ | Primitive custom lintas fitur tanpa akses endpoint. |
| src/components/layout/ | Shell, header, sidebar dan navigasi responsif. |
| src/features/auth/ | Login, sesi dan logout. |
| src/features/employee-dashboard/ | Komposisi dashboard, statistik dan chart. |
| src/features/attendance/ | Clock, kalender, submit, lokasi, foto, hasil dan bukti. |
| src/features/employee-history/ | Filter, tabel, export dan akses receipt. |
| src/features/profile/ | Data sendiri, jadwal dan foto profil. |
| src/features/monitoring/ | Ringkasan, tren, tabel dan detail view-only HRD. |
| src/features/employees/ | Master, form, detail, histori per karyawan dan soft delete. |
| src/features/demo/ | Login cepat, scenario dan simulasi kegagalan khusus dev/mock. |
| src/routes/ | router.tsx, guards.tsx, permissions.ts dan paths.ts. Satu matriks untuk guard dan menu. |
| src/lib/attendance/ | rules.ts, metrics.ts dan kelak rules.test.ts. Pure domain tanpa React. |
| src/lib/date-time/, formatting/, files/, validation/ | Konversi WIB, formatter id-ID, file dan validasi lintas feature. |
| src/styles/ | tokens.css dimuat sekali, global dan Tailwind saat S0. |
| src/types/ | common, auth, employee, attendance, dashboard dan barrel index type-only. |
| src/assets/ | fonts, mascot, avatars, illustrations. Aset diproses Vite. |

Setiap feature memakai components/ untuk presentasi dan pages/ untuk komposisi route bila diperlukan. queries.ts menyimpan integrasi Query, schemas.ts validasi form. Hapus direktori kosong yang tidak dibutuhkan saat implementasi. UI bersama tidak boleh mengimpor feature. Feature boleh menggunakan domain dan API, tanpa impor internal adapter.

## 3. Model akses

| Kemampuan | EMPLOYEE | ADMIN_HRD |
|---|---|---|
| Profil | Baca milik sendiri, ganti foto profil | Identitas sesi |
| Absensi | State, submit, kalender, riwayat dan bukti sendiri | Monitoring view-only |
| Foto check-in sesudah submit | Tidak | Detail HRD, lazy load |
| Master | Tidak | List, detail, create, update, soft delete |
| Histori per karyawan | Tidak | Summary dan history untuk detail master |

Role dan employeeId berasal dari session. Eligibility historis memakai interval aktif pada tanggal pilihan, termasuk masa sebelum soft delete. Rekam perubahan interval di adapter tanpa menebak dari active saat ini. Jangan masukkan tanggal sebelum eligibleFrom.

## 4. Route dan guard

| Route | Akses | Tujuan |
|---|---|---|
| / | Semua | Tunggu auth.me, arahkan ke login atau home role. |
| /login | Guest | Satu form. Session valid langsung ke home. |
| /employee/dashboard | EMPLOYEE | Dashboard dan dialog absensi. |
| /employee/history | EMPLOYEE | Riwayat dan receipt. |
| /employee/profile | EMPLOYEE | Profil dan foto profil. |
| /admin/monitoring | ADMIN_HRD | Home HRD, trend, daftar dan detail. |
| /admin/employees | ADMIN_HRD | Master dan dialog CRUD. |
| /403 | Session | Akses ditolak dan tautan ke home role sendiri. |
| * | Semua | 404 dan jalan kembali yang sesuai session. |

## 5. Siklus session

Bootstrap auth.me dengan skeleton tanpa kilatan konten lama. Tanpa session gunakan replace ke login. Simpan returnTo hanya jika internal dan diizinkan. Salah role menuju /403, tanpa request data terlarang. Jangan redirect berulang saat login gagal. Gangguan jaringan menampilkan retry. Guard memeriksa perubahan akun dan status aktif. Pada logout batalkan request, bersihkan cache dan preview, hentikan stream, kemudian replace ke /login. Tombol Back tidak boleh membuka data yang di-cache.

## 6. Pengelolaan state

| Jenis | Pemilik |
|---|---|
| Sesi, employee, calendar, list dan summary | TanStack Query, satu QueryClient per aplikasi |
| Date, month, divisionId, search, status, sort dan page | URL search params tervalidasi, reset page saat filter berubah |
| Input dan error validasi | react-hook-form + Zod, mapping fields dari ApiError |
| Popover, focused day, drawer, preview file dan stream | State lokal, cleanup saat unmount |
| Scenario dan dataset | Adapter mock. Revalidasi data saat berpindah scenario |
| Derived status dan metrik | lib/attendance, tanpa duplikasi global store |

## 7. Data fetching

Gunakan VITE_API_MODE=mock atau http. Pilih saat bootstrap dan gagal eksplisit bila tidak valid. Base URL wajib di HTTP. Gunakan import dinamis untuk mock. Demo tersedia hanya saat import.meta.env.DEV dan mode mock. Portal tidak boleh mengandalkan demo untuk autentikasi biasa. Forward AbortSignal. Gunakan query enabled setelah session diketahui. Jangan gabungkan cache user berbeda.

## 8. Query keys, freshness dan invalidasi

Prefix semua query domain dengan mode, scenario bila ada, role dan userId. Pakai objek filter yang ternormalisasi. Tabel berikut menunjukkan suffix.

| Key | staleTime | Catatan |
|---|---:|---|
| auth/me | 5 menit | Key bootstrap terpisah, clear saat akun berubah |
| divisions | 10 menit | Master HRD |
| employees/list + filter, employees/detail + id, employees/self | 60 detik | Invalidasi setelah mutasi profil atau master |
| attendance/state | 15 detik | Sinkron ulang saat focus, reconnect dan batas waktu |
| attendance/calendar + month, attendance/history + filter, receipt + id | 30 detik | Receipt tanpa foto |
| monitoring/list + filter, summary + scope, detail + attendanceId | 30 detik | Summary mencakup trend, scope terpisah dari page |
| monitoring/employeeHistory + employeeId + filter | 30 detik | Histori HRD |
| monitoring/employeeSummary + employeeId + month | 30 detik | Ringkasan HRD |
| monitoring/photo + attendanceId | 0 | gcTime 0, hanya selama detail terbuka |

Submit harus invalidasi state, kalender, riwayat, bukti, list, summary, employeeHistory dan employeeSummary relevan. Mutasi karyawan invalidasi list/detail/self, monitoring termasuk kedua query per karyawan dan eligibility terkait. Setelah ganti foto perbarui identitas session. Saat ganti scenario kosongkan cache domain. Jangan menaruh Blob ke persisted cache. Saat ganti tanggal WIB perbarui semua data bergantung tanggal.

## 9. Waktu dan domain

### 9.1 ClockCard

Gunakan serverNow dan delta monotonic untuk tampilan, sinkron ulang pada batas dan saat tab aktif. Saat submit, server melakukan keputusan akhir. Satu modul rules.ts digunakan UI serta mock. Lihat [matriks waktu](mock-api.md#matriks-waktu). State SUDAH_ABSEN menang saat ada record sah, termasuk setelah tutup.

### 9.2 Klasifikasi hari

Panggil classifyDay sekali per pasangan karyawan dan tanggal WIB. Record sah hanya menyimpan HADIR atau TERLAMBAT. Record sah menggunakan RECORDED dan status record. Untuk hari kosong gunakan urutan berikut.

| Kondisi | Kind | Status atau label |
|---|---|---|
| Masa depan | FUTURE | Tanpa status |
| Sabtu atau Minggu | LIBUR | Libur |
| Di luar masa aktif | INELIGIBLE | Tanpa status |
| Hari kerja lampau yang eligible | UNRECORDED | TANPA_CATATAN · Tidak ada catatan |
| Hari ini eligible sebelum 17.00, termasuk sebelum buka | UNRECORDED | BELUM_ABSEN · Belum Absen |
| Hari ini eligible mulai 17.00 | CLOSED_TODAY | Absensi ditutup, status presentasi null |

CLOSED_TODAY adalah keputusan sementara. Union tidak menyimpan field status untuk kind ini. Jangan insert status turunan. Hitung ulang saat hari berganti. Hari tanpa record tidak memiliki aksi bukti.

## 10. Ringkasan dan tabel

### 10.1 Metrik

metrics.ts menerima semua baris terklasifikasi di scope tanggal dan divisi sebelum pagination. checkedIn = onTime + late. pending hanya BELUM_ABSEN dan selalu 0 pada tanggal lampau. noRecord hanya TANPA_CATATAN. closedWithoutRecord hanya CLOSED_TODAY. Hari kerja memenuhi eligible = checkedIn + pending + noRecord + closedWithoutRecord. Tanpa denominator gunakan null dan tampilkan “—”. Lima kartu HRD adalah Sudah Absen, Hadir, Terlambat, Belum Absen dan Ketepatan Waktu (100 × onTime / checkedIn). Dua penghitung rekonsiliasi tidak mendapat kartu.

### 10.2 Filter dan export

Tanggal dan divisi memengaruhi summary, trend dan tabel. Search, status, pengurutan dan pagination milik tabel. Export seluruh hasil terfilter tanpa data sensitif. Detail HRD hanya memuat foto saat dibuka.

## 11. Loading dan error

Skeleton saat load pertama. Saat refetch dengan scope akun yang sama pertahankan data, beri aria-busy. Bedakan kosong, filter tanpa hasil, akses ditolak dan gagal jaringan. Retry GET sekali untuk jaringan atau 5xx sementara, kecuali 501. Jangan retry otomatis mutation. Tangani 401 dengan reset session, 403 dengan akses ditolak, 404 dengan state tidak tersedia, 409 dengan refetch, 413 dan 422 dengan error field. Abort tidak memunculkan toast. Error boundary di tingkat route menyediakan pemulihan.

## 12. Konvensi

PascalCase untuk komponen dan tipe, camelCase untuk fungsi dan props, useX untuk hook, kebab-case untuk folder feature dan utility file. Enum wire UPPER_SNAKE_CASE, label Bahasa Indonesia. Gunakan import type. Format tanggal id-ID, zona Asia/Jakarta, tanggal YYYY-MM-DD dan instant dengan offset. Satu sumber token CSS. Jangan salin warna dan jam ke komponen.
