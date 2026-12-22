# B7 · Verifikasi E2E akhir (Karyawan → HRD, transaksi, persistensi, keamanan)

Tanggal uji: Selasa, 22 Desember 2026 (jam nyata ±01.05–01.50 WIB). Branch `feat/b7-final-e2e` di atas `main` `8480439`
(berisi `338aaeb` dan `5958da4`). Tidak ada perubahan kode aplikasi, kontrak, aturan jam atau dependency pada B7;
commit ini hanya menambahkan laporan.

**Verdict: READY FOR B8.** Alur inti terbukti pada HTTP nyata dengan COMMIT nyata dan persistensi lintas restart;
tidak ada defect aplikasi yang ditemukan. Catatan non-blocking ada di §9, batas pengujian di §10.

Legenda metode: **E2E** = browser Edge headless (profil temporer) ke Vite mode `http` → API B7 → Monitoring B7 → MySQL B7;
**HTTP** = request langsung Node `fetch` ke API B7; **DB** = koneksi MySQL independen akun `b7_verify` (SELECT saja);
**fixture** = data sintetis yang disisipkan helper uji; **simulasi** = respons direkayasa di halaman (ditandai `[simulasi]`).

## 1. Baseline dan pemeriksaan statis

| Pemeriksaan | Hasil |
|---|---|
| backend `typecheck`, `lint` | exit 0, exit 0 |
| backend `test` (build + node --test) | 63/63 PASS |
| web `typecheck`, `lint` | exit 0, exit 0 |
| web `test` | 264/264 PASS |
| web build `VITE_API_MODE=mock` dan `http` | keduanya berhasil (`✓ built`) |
| pemindaian bundle | tidak ada nilai `.env` di kedua bundle; bundle http tidak memuat `createMockClient`/`SIMULATED_FAILURE`; string statik "Mode demo"/"Akun Karyawan" masih ada di bundle http (kontrol demo tidak dirender pada mode http, diverifikasi B7-01) |
| mode mock di browser (kedua role) | 8/8 PASS (`b6b-mock`: Monitoring, detail, CRUD mock, dashboard Karyawan, tanpa request backend) |

## 2. Target uji terisolasi (dimasker)

| Komponen | Nilai |
|---|---|
| MySQL | instance **temporer** `mysqld` 8.4.13 dari biner MySQL 8.4 yang terpasang, `--no-defaults`, `127.0.0.1:3308`, datadir baru di direktori run temporer (hasil `--initialize-insecure`), tanpa Windows Service, `skip_name_resolve=1`, `log_bin=0`, `--mysqlx=OFF` |
| Skema | `dexawfh_b7` (`utf8mb4_0900_ai_ci`), satu-satunya skema non-sistem |
| Akun | `b7_admin` (bootstrap, verifikasi identitas, `SHUTDOWN`; bukan runtime), `b7_migrate` (hak migrasi README), `b7_api`, `b7_monitor` (hak runtime README diadaptasi ke `dexawfh_b7`), `b7_verify` (SELECT pada `dexawfh_b7.*`). Password acak per run, hanya di file run yang sudah dihapus |
| Hak monitor | `SELECT` hanya pada `divisions`, `employees`, `employee_active_periods`, `attendances`; `SELECT sessions` oleh `b7_monitor` ditolak (`ER_TABLEACCESS_DENIED_ERROR`) |
| Migrasi | jalur kode backend (`migrationPlan` + `runMigrations`, `migrationsTransactionMode: none`) dengan guard target B7 sendiri; diterapkan `InitialSchema1797811200000`; 6 tabel domain + `migrations` |
| Dataset | guard `seed:dev` tidak disentuh; fixture sintetis disisipkan helper uji memakai akun `b7_api` dalam satu transaksi (`syntheticEvidencePng`, `payloadSha256` dari dist backend) |
| Proses | API `127.0.0.1:3100` (`WEB_ORIGIN http://127.0.0.1:5174`, `API_BASE_URL http://127.0.0.1:3100/api`), Monitoring Nest TCP `127.0.0.1:3101`, Vite http `127.0.0.1:5174`, Vite mock `127.0.0.1:5173`; storage `storage/` di direktori run (`avatars/`, `attendance/`) |
| Bukti identitas | sebelum migrasi/seed/start setiap proses mencetak `VERSION() 8.4.13 · @@port 3308 · DATABASE() dexawfh_b7 · CURRENT_USER() b7_<peran>@127.0.0.1 · time_zone +00:00 · @@datadir di run dir: true · storage run B7: true` |
| Tidak disentuh | MySQL84 pengguna (3307, `dexawfhdev`), MariaDB XAMPP (3306), `.env`, grant, service, `my.ini`, storage asli, profil Edge pengguna. Kedua service terpantau tetap `Running` di akhir; tidak ada konfigurasi B7 yang menunjuk ke 3306/3307 |

Browser: Edge headless 1440×900, satu profil `--user-data-dir` temporer per skrip (dibuang setelah sesi), DevTools
untuk izin + koordinat geolokasi uji dan `DOM.setFileInputFiles`. Instrumen `fetch` di halaman hanya mencatat metadata
request (method, path, status, ada/tidaknya header) dan digest SHA-256 gambar; nilai header, cookie, koordinat dan isi foto
tidak pernah keluar dari halaman.

## 3. Jam

- **Jam nyata** saat uji: Selasa 22-12-2026 dini hari WIB → jendela absensi tertutup. Dipakai apa adanya untuk keadaan
  tertutup (§5, B7-06b) dan untuk validitas sesi (AuthGuard selalu memakai jam nyata).
- **Jam uji B4** hanya di proses API B7 lewat file kontrol (bukan OS, bukan endpoint, bukan Mode demo): berjalan dari
  anchor **2026-12-22 08:12:00 WIB** tepat sebelum submit B7-01; dinaikkan ke **08:30:00 WIB** untuk pembanding sesudah
  restart (§6). Monitoring tidak punya jam sendiri; `asOf` selalu dikirim API.
- Artefak jam campuran yang **diharapkan** dan dicatat: (a) `location_captured_at` = timestamp fix perangkat (jam nyata
  01:09 WIB) sedangkan `checked_in_at` = jam uji 08:12 WIB — server memang tidak membatasi usia lokasi; (b) kartu lokasi
  menampilkan "Diambil 08.12.06 WIB" dari jam tampilan yang disinkronkan ke server, sementara `capturedAt` yang dikirim
  adalah waktu perangkat (di produksi keduanya sama; lihat §9); (c) Monitoring memperlakukan record dengan `checked_in_at`
  setelah `asOf` sebagai belum terjadi (aturan B4) — terlihat saat `asOf` nyata 01.15 WIB (checkedIn 0) dan saat API
  restart kembali ke anchor 08:12 sementara record E2 pukul 08:17 (checkedIn 1 sampai jam uji dinaikkan).

## 4. Dataset sintetis (fixture)

Dua divisi (IT, Human Resources); 1 akun HRD; 4 karyawan `B7-001`…`B7-004` dengan nama/email sintetis domain uji,
password acak per run; semua periode aktif terbuka. Record fixture (11, foto PNG sintetis, koordinat uji, key
`attendance/YYYY/MM/<uuid>.png`):

| Karyawan | eligibleFrom | Record |
|---|---|---|
| E1 `B7-001` (IT) | 2026-11-01 | 23 Nov 07.05, 24 Nov 08.07 (Terlambat 7), 26 Nov 07.30, 14 Des 07.10, 16 Des 08.20 (Terlambat 20), 18 Des 07.45, 21 Des 07.00 |
| E2 `B7-002` (IT) | 2026-12-01 | 15 Des 07.20, 21 Des 08.03 (Terlambat 3) |
| E3 `B7-003` (HR) | 2026-12-01 | 21 Des 07.15 |
| E4 `B7-004` (HR) | 2026-12-01 | 21 Des 07.40 |

Tidak ada record pada hari uji. Peran: E1 submit normal, E2 uji paralel, E3 revokasi/soft delete, E4 keadaan tertutup dan
uji kebocoran receipt. Karyawan kelima `B7-005` dibuat lewat UI pada B7-04 (akun B3 tanpa password).

## 5. Hasil per skenario

| Kasus | Metode | Harapan | Aktual | Status |
|---|---|---|---|---|
| **B7-01** login E1 → dashboard | E2E | state server, tanpa kontrol demo | `GET /attendance/state` 200 `TERLAMBAT` canSubmit, serverNow 08.12 WIB, late 12; ClockCard `data-state=TERLAMBAT`; tidak ada "Mode demo"/login cepat | PASS |
| B7-01 lokasi + foto | E2E (GPS DevTools, unggah) | kartu lokasi siap, pratinjau foto, Konfirmasi aktif | kartu lokasi `ready` ("GPS perangkat · Akurasi ±12 m"), unggah PNG 640×480 → pratinjau, Konfirmasi aktif | PASS |
| B7-01 submit | E2E | multipart + Idempotency-Key + CSRF → 201 | parts `photo:file(729.532 B), latitude, longitude, accuracyMeters, capturedAt`; header Idempotency-Key & X-CSRF-Token; `credentials: include` → **201** id 12, `2026-12-22`, `08:12:07` WIB, `TERLAMBAT` 12, label "Lokasi perangkat · akurasi ±12 m" | PASS |
| B7-01 respons hanya metadata | E2E | tanpa foto/koordinat | keys `checkedInAt,date,employeeId,id,lateMinutes,locationLabel,status` | PASS |
| B7-01 dialog sukses | E2E | tanggal/jam WIB/status | "Selasa, 22 Desember 2026 · 08.12.07 WIB · Terlambat 12 menit" | PASS |
| B7-01 receipt | E2E | metadata, tanpa request foto | `GET /attendance/12/receipt` 200, keys sama, tanpa request foto; dialog menampilkan keterangan privasi, bukan gambar | PASS |
| B7-01 konsistensi tanpa reload | E2E | dashboard, kalender, Riwayat, Profil | state `SUDAH_ABSEN` record 12; kalender `2026-12-22:TERLAMBAT`; teks "Sudah absen · Terlambat"; Riwayat Desember memuat `22 Des Terlambat 12 menit` + 4 record fixture; Profil nama & NIK | PASS |
| B7-01 avatar | E2E + DB | PUT foto profil tersimpan | `PUT /employees/me/photo` 200 → `avatar_storage_key` + berkas 64.616 B PNG; `<img>` profil termuat dari `/api/employees/1/avatar`; SHA-256 unduhan browser = berkas storage | PASS |
| **B7-02** COMMIT terlihat koneksi lain | DB | 1 baris per employee+tanggal, 1 berkas | `b7_verify`: tepat 1 baris E1 `2026-12-22`, id 12, 08:12:07 WIB, TERLAMBAT 12; `photo_size_bytes` 729.532 = ukuran berkas di disk (byte identik dengan unggahan); berkas baru tepat 2 (bukti + avatar) | PASS |
| B7-02 logout → HRD → cari NIK | E2E | id/jam/status/menit = receipt | Monitoring default tanggal server 2026-12-22; cari `B7-001` → 1 baris, record id 12, `08.12 WIB`, Terlambat; detail: id/checkedInAt/status/late sama, `photoAvailable` true, lokasi ada | PASS |
| B7-02 foto bukti HRD | E2E | byte = berkas lokal | `GET /monitoring/12/photo` 200 `image/png` 729.532 B, SHA-256 = berkas storage; gambar dirender via object URL dan dicabut saat ditutup (2/2) | PASS |
| B7-02 KPI/tren vs baseline, filter divisi | E2E + HTTP baseline | hanya hari uji berubah | baseline (HTTP sebelum submit): eligible 4, checkedIn 0, pending 4, tren `2026-12-22:0:0` → sesudah: checkedIn 1, late 1, pending 3, tren hanya `2026-12-22:0:1` berubah; KPI UI = respons; label tren "Selasa, 22 Desember 2026: Hadir 0, Terlambat 1"; divisi IT: eligible 2, checkedIn 1, late 1, pending 1 (baseline IT 0), tabel `B7-001, B7-002`, URL `?division=1` | PASS |
| **B7-03** restart | lihat §6 | data & foto identik | semua pembanding identik; lihat §6 | PASS |
| **B7-04** tambah karyawan UI | E2E + DB | 201, tampil tanpa reload | form (NIK `B7-005`, nama, email kantor, divisi Human Resources, foto) → `POST /employees` multipart 201, notice "… berhasil ditambahkan.", baris tampil; DB: `eligible_from 2026-12-22`, periode aktif terbuka, user EMPLOYEE aktif, `password_hash NULL` | PASS |
| B7-04 detail karyawan baru via B5 | E2E | respons kosong valid, tanpa 404 | `GET /employees/5` 200; `…/employees/5/summary` 200 checkedIn 0; `…/history` 200 total 1 (`UNRECORDED:BELUM_ABSEN` hari uji); avatar tampil; tanpa pesan galat | PASS |
| B7-04 ubah divisi → roster | E2E | roster divisi berubah setelah refetch | `PATCH` 200 divisi IT → Monitoring divisi IT: 3 baris termasuk `B7-005` (eligible 3); Human Resources: 2 baris tanpa `B7-005` | PASS |
| B7-04 nonaktif E3 → sesi dicabut | E2E + HTTP + DB | sesi lama 401 | sesi E3 aktif (HTTP) → `PATCH active=false` 200 → cookie lama **401**; DB sesi E3 live 0/1; login E3 401; periode aktif ditutup 2026-12-22 | PASS |
| B7-04 aktifkan lagi | E2E + HTTP | login baru, riwayat utuh | `PATCH active=true` 200; cookie lama tetap 401; login baru 200; kalender E3 masih memuat 21 Des | PASS |
| B7-04 soft delete E3 | E2E + HTTP + DB | soft delete, riwayat tetap | `DELETE /employees/3` 204 + CSRF; `deleted_at` terisi, 1 baris `attendances` tetap, sesi dicabut, login 401; tab Semua 5→4; Monitoring 21 Des masih menampilkan `B7-003` RECORDED, hari uji tidak lagi | PASS |
| **B7-05** Desember (default) | E2E + DB | ringkasan & riwayat = DB | ringkasan `{checkedIn 5, onTime 3, late 2, 60%}` = DB; recorded = DB (5); total 16, hitungan UI 16; urutan terbaru→terlama, semua ≤ hari uji | PASS |
| B7-05 ganti ke November | E2E + DB | data bulan baru, tanpa sisa | ringkasan `{3, 2, 1}` = DB; recorded `26 Nov HADIR, 24 Nov TERLAMBAT 7, 23 Nov HADIR` = DB; total 21, hitungan UI 21; 8 baris/halaman; tanpa tanggal Desember; baris `24 Nov 08.07 WIB … Terlambat 7 menit`, `23 Nov 07.05 WIB … Tepat waktu` | PASS |
| B7-05 filter tabel | E2E | ringkasan tidak berubah | filter Terlambat → riwayat hanya `2026-11-24` (1 baris), **tanpa** request ringkasan, teks ringkasan sama | PASS |
| B7-05 kembali ke Desember | E2E | tanpa sisa bulan lama | filter tetap → `22 Des` & `16 Des` saja, tanpa baris November | PASS |
| **B7-06** tanpa sesi | HTTP | 401 | 7 GET terproteksi (state, me, monitoring, summary, employees, URL foto, URL avatar) → 401 `UNAUTHENTICATED`; POST absensi tanpa sesi 401 | PASS |
| B7-06 Karyawan → Monitoring/Master | HTTP | 403 termasuk URL foto | 10 GET HRD (monitoring, summary, detail 12, **foto 12**, history/summary karyawan, employees, employee 1, divisions, **avatar E1**) → 403 `FORBIDDEN` (JSON, tanpa byte gambar); POST/PATCH/DELETE Master 403 tanpa perubahan DB | PASS |
| B7-06 HRD → submit pribadi | HTTP | 403 | `POST /attendance` 403 `FORBIDDEN` tanpa baris/berkas; state/calendar/history/receipt/me 403; `PUT /employees/me/photo` 403 | PASS |
| B7-06 receipt orang lain | HTTP | tidak bocor | E4 → receipt record E1: 403 `FORBIDDEN` (kontrak #16) tanpa data E1; id tak dikenal 404 `RECEIPT_NOT_FOUND`; kalender E4 hanya record miliknya | PASS |
| B7-06 CSRF/Origin | HTTP + DB | 403 tanpa perubahan | 8 mutasi (absensi tanpa token/token salah/tanpa Origin/Origin asing; POST karyawan & PATCH nonaktif tanpa CSRF; DELETE Origin asing; PUT foto token salah) → 403 `CSRF_TOKEN_INVALID`; DB & storage tidak berubah; sesi tetap valid; login dari Origin asing 403 | PASS |
| B7-06 logout | HTTP + E2E | cookie lama ditolak, tanpa data lama | logout 204 → cookie lama 401; browser: logout → Back tetap `/login` tanpa data E1 dan tanpa request terproteksi 200; ganti akun E1→HRD: layar HRD tanpa data/avatar E1 | PASS |
| B7-06b keadaan tertutup | HTTP (jam nyata) | state tertutup, 422 | jam nyata 01.15 WIB: E4 `BELUM_DIBUKA` canSubmit false, opensAt 06.00 WIB; `POST` → **422 `ATTENDANCE_WINDOW_CLOSED`**, tanpa baris/berkas; Monitoring menjawab tanggal WIB hari ini dengan asOf nyata | PASS |
| **B7-07** paralel E2 | HTTP + DB | 1×201 + 1×409, 1 baris, 1 berkas | dua POST serentak (2 key, 2 foto) lewat pool API (2 koneksi) → **201** (id 13) dan **409 `ALREADY_CHECKED_IN`**; DB tepat 1 baris E2, `idempotency_key` = key pemenang; +1 `attendances`, +1 berkas (177.318 B = PNG terkirim = `photo_size_bytes`), tanpa berkas yatim | PASS |
| B7-07 replay key pemenang | HTTP + DB | record asli | payload identik (termasuk `capturedAt`) → 201 id 13, `Idempotency-Replayed: true`, tanpa baris/berkas baru | PASS |
| B7-07 key sama payload beda | HTTP | 409 | foto lain atau akurasi lain → 409 `IDEMPOTENCY_KEY_REUSED`; key kalah / key baru → 409 `ALREADY_CHECKED_IN`; berkas pemenang tetap; state `SUDAH_ABSEN` record 13 | PASS |
| **B7-08** cache fresh saat mati | E2E (proses Monitoring dihentikan) | tanpa request, bukan kegagalan | round trip <30 s: 0 request monitoring, tanpa notice, data sama | PASS |
| B7-08 refetch sah gagal | E2E | notice stale + data lama | >30 s round trip → 4×503 `MONITORING_UNAVAILABLE` → `.monitoring-stale` role=alert "Data belum dapat diperbarui. Menampilkan data terakhir yang berhasil dimuat." + Coba lagi; KPI & tabel lama tetap | PASS |
| B7-08 Coba lagi setelah menyala | E2E | 200, notice hilang | klik Coba lagi pada notice → summary & list 200, notice hilang, KPI/tabel = respons | PASS |
| B7-08 scope baru saat mati | E2E | galat + retry, tanpa angka palsu | tanggal 21 Des → 503 → "Daftar absensi belum dapat dimuat" + 5 kartu KPI "Coba lagi" tanpa angka; setelah menyala Coba lagi → 200 (checkedIn 4), URL tanggal tetap | PASS |
| B7-08 Detail absensi saat mati | E2E | galat + retry, metadata tidak palsu | 2×503 (1 retry) → catatan role=alert "Layanan monitoring sedang tidak menjawab. Coba lagi nanti." + Coba lagi; metadata baris tabel tetap, tanpa gambar/placeholder; menyala → Coba lagi → detail & foto 200 | PASS |
| B7-08 Master & Detail Karyawan saat mati | E2E | B3 tetap, galat Monitoring | Master (B3) 200; Detail Karyawan tanpa cache: identitas tampil, alert "Ringkasan belum dapat dimuat" & "Riwayat absensi belum dapat dimuat" + Coba lagi → setelah menyala 200, alert hilang | PASS |
| B7-08 stale tanpa peringatan | E2E (observasi) + tinjauan kode | dicatat; tidak tertukar antar karyawan | Detail Karyawan E1 dibuka saat Monitoring hidup (Desember 2026, 16 hari), ditutup, lalu dibuka lagi >30 s saat mati: refetch gagal (8×503) dan data lama tampil **tanpa** alert dan tanpa Coba lagi. Data lama itu milik **karyawan dan bulan yang sama** (identitas `B7-001`, hitungan 16 = Desember E1). Karyawan lain tanpa cache (`B7-005`) pada kondisi yang sama menampilkan alert, bukan data E1. Tinjauan kode `apps/web/src/features/employees/queries.ts`: cache ringkasan berkunci `employeeId + month`, riwayat berkunci `employeeId + filter` dengan placeholder hanya bila `employeeId` dan bulan sama, identitas memakai placeholder hanya bila `id` sama → data antar karyawan atau antar bulan tidak dapat tertukar. Ganti bulan saat mati tidak dieksekusi (menurut kode: alert, atau cache bulan itu sendiri bila pernah dimuat). Keterbatasan yang tersisa hanya notice yang tidak muncul; dicatat di §9 | INFO |
| B7-08 B3 gagal | `[simulasi]` | galat + retry | fetch `/api/employees` dipaksa 503 di halaman → "Daftar karyawan belum dapat dimuat" + Coba lagi, tetap login; simulasi dicabut → Coba lagi → 200 | PASS (simulasi) |

Ringkasan run skrip (semua FAIL pada run pertama adalah asumsi skrip, bukan defect, dan diverifikasi ulang):
A 27/32 → A2 19/20; B 18/24 → B rbac-only 13/13 (B7-07 lulus penuh di run pertama); C 23/25 → C2 2/2; restart before 1/1,
after 11/13 → 13/13 setelah jam uji dinaikkan; D 15/18 → D2 10/11 → D3 6/7 (sisa FAIL = cache hari uji masih fresh <30 s
setelah pemulihan, bukan kegagalan). Koreksi skrip: rute HRD `/admin/monitoring`, teks jam berdetik, avatar via `<img>`,
pembanding snapshot yang ikut menghitung sesi login uji, harapan receipt 403 sesuai kontrak, selector catatan galat detail.

## 6. Bukti sebelum/sesudah restart (B7-03)

Yang benar-benar di-restart: API B7 (pid 16524 → 4428), Monitoring B7 (pid 16908 → 14752) dan **MySQL temporer B7**
(pid 29280 → 11452, `SHUTDOWN` via `b7_admin`, log `Normal shutdown … Shutdown complete`, lalu dijalankan lagi dari datadir
yang sama tanpa `--init-file`). Port 3100/3101/3308 terbukti tertutup dan ketiga pid hilang sebelum start ulang. Tanpa
migrasi ulang, tanpa reseed. Vite dev server tidak di-restart (tanpa state). MySQL pengguna tidak terlibat.

| Pembanding | Sebelum | Sesudah |
|---|---|---|
| identitas server | 8.4.13 · 3308 · `dexawfh_b7` · datadir run | identik |
| hitungan tabel | users 6, employees 5, attendances 13, periods 5, divisions 2 | identik |
| seluruh baris `attendances` (id, tanggal, waktu, status, menit, key foto, ukuran) | 13 baris | identik |
| seluruh baris `employees` (divisi, eligible_from, avatar, deleted_at) | 5 baris | identik |
| berkas storage (nama + SHA-256) | 15 berkas | identik |
| HTTP E1 (login ulang): state, receipt 12, avatar (path + SHA-256) | `SUDAH_ABSEN` record 12 · 08:12:07 WIB · TERLAMBAT 12 | identik |
| HTTP HRD: detail 12, foto 12 (SHA-256, 729.532 B), karyawan `B7-005` + avatar, summary hari uji, detail 13 | — | identik (setelah jam uji 08:30; lihat §3c) |
| browser konteks baru E1 | dashboard `SUDAH_ABSEN` record 12, "Sudah absen", avatar profil SHA-256 sama | PASS |
| browser konteks baru HRD | detail E1 sama, foto SHA-256 sama; Master memuat `B7-005`, tanpa `B7-003`; avatar E1 & B7-005 termuat | PASS |

## 7. Keadaan akhir data uji

`users 6 · employees 5 (1 soft delete) · attendances 13 (2 pada hari uji: id 12 E1 08:12:07 TERLAMBAT 12, id 13 E2 08:17:57
TERLAMBAT 17) · periods 5 · sessions 30 (2 masih aktif, lihat §11) · migrations 1 · berkas storage 15`.

## 8. Perbaikan

Tidak ada perbaikan kode aplikasi: tidak ada defect aplikasi yang terbukti. Semua kegagalan run pertama berasal dari asumsi
skrip uji (§5) dan sudah diverifikasi ulang.

## 9. Catatan non-blocking (bahan backlog B8)

1. **Stale tanpa peringatan di Detail Karyawan**: bila ringkasan/riwayat sudah ter-cache (>30 s) lalu refetch gagal, data
   lama tampil tanpa notice/Coba lagi (Monitoring sudah punya notice sejak B6B; Detail absensi dan Master menampilkan galat).
   Data lama selalu milik karyawan dan bulan yang sama (kunci cache `employeeId + month`; diamati E1/Desember, karyawan lain
   tanpa cache mendapat alert), jadi bukan defect pertukaran data; yang kurang hanya penanda stale seperti di Monitoring.
2. **Saran NIK kosong** pada panel Tambah Karyawan untuk pola NIK `B7-00x` (field tetap dapat diisi manual).
3. **Waktu lokasi di kartu**: "Diambil hh.mm.ss WIB" memakai jam tampilan tersinkron server, sedangkan `capturedAt` yang
   dikirim adalah waktu perangkat; hanya terlihat saat jam perangkat dan server berbeda (jam uji).
4. **Semantik `asOf` Monitoring**: record setelah `asOf` dianggap belum terjadi (aturan B4); hanya relevan pada jam uji.
5. String statik "Mode demo"/"Akun Karyawan" masih ikut bundle http (tidak dirender; sama seperti B6B).

## 10. Belum teruji / batas pengujian

- Tidak ada perangkat fisik: GPS lewat override DevTools (timestamp fix = jam nyata browser), foto lewat **unggah**;
  jalur kamera langsung, izin ditolak, dan GPS tidak akurat tidak diuji di B7.
- Jalur sukses hanya dengan jam uji B4 (jendela nyata tertutup saat uji); submit pada jendela nyata terbuka tidak dijalankan.
- Paralel = dua request serentak ke **satu** proses API (dua koneksi pool, COMMIT nyata); bukan dua instance API/host.
- Login karyawan baru B3 tidak diuji (tanpa password). Soft delete karyawan yang sudah absen pada hari yang sama tidak diuji.
- Hanya PNG untuk bukti/avatar; JPEG tidak dipakai. Ekspor CSV di Detail Karyawan dan 390 px pada mode http tidak diuji di B7.
- Gangguan Monitoring diuji dengan menghentikan prosesnya (503 nyata); timeout 3 s/partisi jaringan dan 503 B3 hanya
  simulasi. HTTPS/cookie secure, multi-tab lintas akun (B6A) dan guard rute `/403` (B6B) tidak diulang.
- Batas hari/jendela (tengah malam, 17.00) dan beban tidak diuji.

## 11. Kebersihan

- Semua sesi uji di-logout lewat API kecuali **2 sesi HRD** dari run skrip yang berhenti karena exception (A pertama, D2
  pertama); cookie-nya hilang bersama profil Edge temporer sehingga tidak dapat di-logout; keduanya lenyap bersama
  instance B7 (lihat di bawah). Tidak ada sesi pada server pengguna.
- Proses yang dihentikan hanya milik B7: API, Monitoring, mysqld temporer (`SHUTDOWN`), dua Vite dev server.
- Direktori run (datadir, storage, `b7.env`, `secrets.json`) dihapus setelah bukti dicatat; skrip uji tetap di scratchpad
  sesi; screenshot di `.browser-artifacts/b7-*` (gitignored). Tidak ada `DROP/TRUNCATE` atau penulisan ke server pengguna.
- Password, cookie, token, koordinat, email dan isi foto tidak dicetak ke log, laporan maupun Git.
