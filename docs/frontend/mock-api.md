# Mock API — DRAFT v0 - sinkron dengan kontrak

ApiClient berada di apps/web/src/api/client.ts. Gunakan VITE_API_MODE=mock atau http. Hanya DEV && mock yang mengekspos demo. HTTP tidak memiliki fallback fixture. Base URL dari VITE_API_BASE_URL. Path berikut usulan relatif terhadap base URL.

| Akses | Method dan path | Hasil |
|---|---|---|
| Guest | POST /auth/login | User |
| Session | GET /auth/me, POST /auth/logout | User, 204 |
| HRD | GET /divisions | Division[] |
| HRD | GET /employees, GET /employees/:id | `Page<Employee>`, Employee |
| HRD | POST /employees, PATCH /employees/:id | Employee |
| HRD | DELETE /employees/:id | 204 soft delete |
| Karyawan | GET /employees/me, PUT /employees/me/photo | Employee |
| Karyawan | GET /attendance/state | AttendanceState |
| Karyawan | POST /attendance | 201 AttendanceRecord |
| Karyawan | GET /attendance/history, GET /attendance/calendar?month=YYYY-MM | `Page<AttendanceDay>`, AttendanceDay[] |
| Karyawan | GET /attendance/:id/receipt | AttendanceRecord milik sendiri |
| HRD | GET /monitoring, GET /monitoring/summary | `Page<MonitoringRow>`, DashboardSummary |
| HRD | GET /monitoring/:id, GET /monitoring/:id/photo | MonitoringDetailData, Blob |
| HRD | GET /monitoring/employees/:id/history, GET /monitoring/employees/:id/summary?month=YYYY-MM | `Page<AttendanceDay>`, EmployeeAttendanceSummary |

## Transport dan akses
- JSON untuk payload biasa. Employee create/update dengan foto dan PUT foto profil memakai multipart field profilePhoto, JPEG/PNG maksimal 2 MiB. PATCH minimal satu field. NIK dan email unik. Provisioning credential menunggu backend.
- Submit multipart berisi photo (JPEG/PNG, 5 MiB), latitude, longitude, accuracyMeters, capturedAt. Angka dikirim sebagai string desimal. Header Idempotency-Key dari input. Biarkan browser membuat boundary. Tolak koordinat di luar rentang, angka nonfinite, akurasi negatif dan tanggal invalid. Mock memvalidasi format, ukuran dan kemampuan file dibaca.
- Session menentukan employeeId. Server menentukan tanggal, jam, status dan keterlambatan pada saat commit. Jangan percaya timestamp perangkat sebagai waktu absen. Periksa ulang eligibility, jam dan duplikasi secara atomik setelah latency. Unique key employeeId + tanggal WIB. Replay identik dengan key sama mengembalikan hasil pertama. Key sama dengan payload berbeda atau key baru untuk tanggal sama menghasilkan 409.
- Periksa session dan role pada setiap method sebelum lookup. Tanpa session 401, salah role atau receipt orang lain 403, resource hilang 404, konflik 409, file terlalu besar 413, invalid input atau window tertutup 422. ApiError membawa status, code, message dan fields opsional. Network error 0. Abort bukan toast error.
- Karyawan hanya menerima metadata receipt. Jangan mengirim Blob, photo URL, atau koordinat mentah melalui response karyawan. HRD membaca Blob terpisah saat detail dibuka. Cache-Control no-store untuk evidence HTTP. Revoke object URL ketika ditutup. Tidak ada write endpoint monitoring.
- Soft delete mengisi deletedAt dan menonaktifkan akun. Pertahankan histori dan audit interval aktif. Blokir session akun yang nonaktif atau dihapus. Hilangkan dari master default. Jangan memasukkan karyawan baru ke hari kerja sebelum eligibleFrom.

## Waktu, fixture dan persistence
- Mock server memakai virtual clock WIB. REAL mengikuti waktu aktual melalui adapter. Preset terisolasi BEFORE_OPEN 05:30, ON_TIME 07:30, LATE 08:12, CLOSED 17:30, WEEKEND Sabtu 07:30. Gunakan Jumat 18 Desember 2026 dan Sabtu 19 Desember 2026 sebagai anchor preset. Jam terus berjalan. Reset eksplisit hanya untuk scenario aktif.
- Demo login satu klik melalui demo.login(role). Session dan validasi akun aktif tetap berlaku. Skenario dibagi antar-role dalam tab agar monitoring dapat memeriksa hasil submit. Perubahan scenario membersihkan cache terkait. Logout membersihkan session, Query cache dan preview, mempertahankan dataset mock.
- Latency acak 300–700 ms per request, dukung AbortSignal. Failure toggle default off, simulasi 500 dengan probabilitas 20% setelah auth sebelum mutasi. Kecualikan logout dan kontrol demo. Sediakan random source injeksi agar tes deterministik.
- Seed deterministik 17 karyawan Indonesia dan 1 admin terpisah. Nadia Putri EMP-001 di IT. Ratna Wulandari ADMIN_HRD. IT 4, HR 2, FINANCE 3, OPERATIONS 4, QA 2, RND 2. Seluruhnya eligible saat seed. Buat periode 14 tanggal kalender sampai hari ini. Hari kerja lampau memiliki campuran hadir, terlambat dan tanpa record. Weekend kosong. Nadia belum submit hari ini. Jangan seed check-in setelah waktu scenario.
- In-memory untuk session, foto upload dan GPS presisi. localStorage key dexa.wfh.mock.v1 menyimpan fixture sintetis, metadata record, interval aktif dan versi dataset. Pisahkan per scenario. Jangan simpan password, credential, token, Blob, base64 atau GPS mentah. Jika storage gagal, gunakan memory dan beri tahu pengguna. Reload tanpa evidence membuat photoAvailable=false dan photo mengembalikan 404. Jika GPS tidak tersedia setelah reload, detail mengembalikan location=null. Data contoh lokal tidak memberi jaminan keamanan production.
- Setelah submit, simpan bukti hanya di store HRD in-memory. Foto fixture boleh memakai asset sintetis. Jangan mencatat data sensitif ke console.

## Query dan agregasi
- page mulai 1, default 10, maksimum 100. Urutan operasi scope, filter, sort stabil dengan id sebagai tie-breaker, pagination. Gunakan sortBy dan direction pada HTTP. Search trim case-insensitive. Filter berubah mengembalikan page ke 1. Export seluruh hasil filter, bukan hanya halaman aktif.
- History memuat hari kerja eligible sampai hari ini, termasuk tanpa record. Calendar memuat seluruh tanggal dalam bulan. Monitoring memuat eligible roster pada tanggal pilihan, termasuk tanpa record. Weekend atau masa depan tidak memiliki denominator. Filter global date dan divisionId memengaruhi summary serta trend. Search, sort dan status hanya memengaruhi tabel.
- Gunakan rules.ts untuk klasifikasi. RECORDED mengambil record.status. UNRECORDED mengambil status turunan. Hari lampau kosong TANPA_CATATAN. Hari ini kosong sebelum 17.00 BELUM_ABSEN. Mulai 17.00 CLOSED_TODAY tanpa status bisnis, tetap tampil pada Semua, label Absensi ditutup. Tidak ada aksi bukti tanpa record. Refresh pada batas waktu dan pergantian hari WIB.
- metrics.ts menghitung seluruh scope sebelum pagination. checkedIn = onTime + late. pending hanya BELUM_ABSEN. noRecord hanya TANPA_CATATAN. closedWithoutRecord hanya CLOSED_TODAY. eligible = checkedIn + pending + noRecord + closedWithoutRecord. punctualityPct = checkedIn ? 100 * onTime / checkedIn : null. Bulatkan tampilan satu desimal. Trend tujuh hari kerja terakhir. Tidak ada kartu keenam.
- HTTP adapter kerangka harus memenuhi ApiClient. Endpoint yang belum siap melempar ApiError 501 NOT_IMPLEMENTED secara eksplisit. Jangan meniru keberhasilan.

## Matriks waktu

Jam server Asia/Jakarta memakai presisi detik. Tabel berikut adalah test vector untuk rules.ts, satu-satunya modul keputusan UI dan mock. Karyawan nonaktif ditolak sebelum klasifikasi state.

| Hari dan waktu WIB | ClockCard | Dapat submit | Hasil jika commit saat itu |
|---|---|---|---|
| Ada record valid hari ini | SUDAH_ABSEN | Tidak | Tampilkan receipt yang sudah ada |
| Sabtu atau Minggu | LIBUR | Tidak | Tidak ada record |
| Senin–Jumat 05:59:59 | BELUM_DIBUKA | Tidak | Buka pukul 06.00 |
| 06:00:00 sampai 08:00:00 | TEPAT_WAKTU | Ya | HADIR, 0 menit |
| 08:00:01 | TERLAMBAT | Ya | TERLAMBAT, minimum 1 menit |
| 08:12:00 | TERLAMBAT | Ya | TERLAMBAT, 12 menit |
| 16:59:59 | TERLAMBAT | Ya | TERLAMBAT |
| Mulai 17:00:00 | DITUTUP | Tidak | CLOSED_TODAY bila kosong |

Jam kerja 08.00–17.00, absensi masuk satu kali, tanpa check-out. Untuk mock gunakan sementara floor atas selisih detik dibagi 60 dan minimum 1 bila selisih positif. Contoh 08:01:01 memberi 1 menit. Konfirmasi rounding sebelum Tahap 2. Tampilkan “Terlambat N menit” dari nilai record pada semua layar. Jika melewati batas saat form terbuka, perbarui preview dan gunakan hasil saat commit. Peta, kamera, jam perangkat dan preset tidak pernah memasok waktu resmi ke adapter HTTP.

## Fixture awal

Nama selain Nadia dan Ratna di bawah merupakan usulan data sintetis untuk implementasi mock. Seed hanya di adapter. Jangan gunakan akun asli atau foto pribadi.

| Divisi | NIK dan nama | Jumlah |
|---|---|---:|
| IT | EMP-001 Nadia Putri, EMP-002 Arya Pratama, EMP-003 Dimas Saputra, EMP-004 Salsabila Rahma | 4 |
| HR | EMP-005 Rani Maharani, EMP-006 Bima Wicaksono | 2 |
| FINANCE | EMP-007 Melati Sari, EMP-008 Kevin Wijaya, EMP-009 Indra Nugraha | 3 |
| OPERATIONS | EMP-010 Rendy Kurniawan, EMP-011 Dian Lestari, EMP-012 Galih Santoso, EMP-013 Ayu Puspita | 4 |
| QA | EMP-014 Fajar Hidayat, EMP-015 Anisa Safitri | 2 |
| RND | EMP-016 Surya Aditya, EMP-017 Tiara Kusuma | 2 |

Admin Ratna Wulandari memiliki role ADMIN_HRD dan employeeId null. Gunakan domain dexa.example. OTHER hanya fallback. Saat seed menyediakan 14 tanggal, jangan menyimpulkan ketiadaan record di luar periode yang tersedia sebagai absensi kosong. Tetapkan eligibleFrom awal seed untuk data simulasi bila tidak ada riwayat lebih lama.

## Contoh rekonsiliasi

- Roster 17, Hadir 10, Terlambat 2 dan 5 kosong sebelum tutup menghasilkan checkedIn 12, pending 5 dan Ketepatan 83,3%.
- Pada 17.00 tanpa tambahan record, pending 0 dan closedWithoutRecord 5.
- Saat tanggal yang sama dilihat esok hari, pending 0 dan noRecord 5. Filter “Tidak ada catatan” mengembalikan 5 baris.
- Bila checkedIn 0, tampilkan “—”. Izin, Cuti dan Alpha tidak masuk filter domain.
