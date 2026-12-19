# Implementasi Slice 0 · Dexa WFH

Kamu adalah senior frontend engineer yang bekerja langsung di repository yang terbuka di VS Code. Gunakan Bahasa Indonesia untuk laporan dan pertahankan istilah teknis English. Kerjakan **hanya S0 — Foundation dan kontrak** sampai implementasi dan verifikasi. Target awal 2 jam efektif. Laporkan deviasi bila perlu. Jangan mengurangi acceptance criteria untuk mengejar estimasi.

## 1. Audit sebelum mengedit

Pastikan root berisi AGENTS.md, README.md, apps/web dan docs. Periksa git status, versi Node dan npm, struktur aktual, package.json dan lockfile bila ada. Jangan menampilkan nilai secret. Jika ZIP menghasilkan folder bersarang, temukan root yang benar. Jangan membuat aplikasi kedua.

Baca berurutan dan ikuti prioritas AGENTS.md saat terjadi konflik.

- AGENTS.md, README.md, docs/frontend/slices.md dan docs/frontend/self-check.md
- docs/design/design-spec-v2.md, docs/design/assets.md dan docs/api/contract.md
- docs/frontend/architecture.md, docs/frontend/components.md dan docs/frontend/mock-api.md
- apps/web/src/types/*.ts, src/api/client.ts, src/lib/attendance/rules.ts, src/lib/attendance/metrics.ts, src/styles/tokens.css dan tailwind.config.ts relatif terhadap apps/web
- docs/design/reference/Dexa-Absensi-WFH-04D.html untuk referensi visual. Periksa bagian relevan saja. Hindari memasukkan data base64 ke konteks.

Tuliskan rencana singkat 4–6 langkah, risiko dan file yang akan disentuh. Langsung lanjutkan implementasi setelah rencana. Jangan menunggu balasan untuk pekerjaan rutin. Tanyakan hanya jika ada keputusan produk yang menghalangi pekerjaan, tindakan destruktif atau dependency tambahan yang membutuhkan izin menurut AGENTS.md.

## 2. Scaffold tanpa merusak handoff

- Gunakan npm dari apps/web dengan Node 24 LTS sebagai target. Sesuaikan dengan versi kompatibel yang sudah terpasang jika ada. Satu package.json dan package-lock.json di apps/web. Jangan menambah monorepo tooling.
- Buat file Vite + React + TypeScript strict secara selektif. Jika perlu template, generate di direktori sementara di luar working tree dan salin hanya file yang belum ada. Dilarang menjalankan create-vite dengan opsi overwrite, mengosongkan apps/web, atau mengganti src dan public.
- Pertahankan interface, nama tipe, token, mapping Tailwind, aset, favicon dan HTML asli. Tambahkan implementasi pada kontrak yang ada. Jangan embed prototype, menyalin bundle demo, atau membuat ulang aset.
- Gunakan Tailwind CSS 3.4.x dengan PostCSS, Autoprefixer dan konfigurasi yang sudah tersedia. Jangan migrasi ke Tailwind 4. Pakai React Router, TanStack Query, react-hook-form, Zod dan lucide-react sesuai kebutuhan. Siapkan toolchain Vite React, TypeScript, React type definitions dan ESLint yang kompatibel. Minta persetujuan dahulu untuk dependency di luar stack dan toolchain wajib. Hindari UI kit, Radix, library chart, animasi dan state manager tambahan pada S0.
- Sediakan scripts dev, typecheck, lint, test, build dan preview. Typecheck harus benar-benar memeriksa source strict. Gunakan node:test dengan node:assert/strict dan kompilasi test via TypeScript bila perlu agar tidak memerlukan test runner baru. Jangan mengakali lint atau typecheck dengan any massal, ts-ignore, exclude source aplikasi, atau scripts yang selalu sukses.
- Siapkan .gitignore yang melindungi node_modules, dist, file lokal .env, coverage, log dan cache. Pertahankan .env.example dalam Git. Tambahkan apps/web/.env.example berisi VITE_API_MODE=mock dan VITE_API_BASE_URL kosong. Siapkan .env.local untuk dev dari contoh hanya bila belum ada. Jangan overwrite konfigurasi pengguna. Jangan commit .env.local.
- Siapkan index.html, main.tsx, App.tsx, setup CSS dan provider minimal. Hapus tampilan serta logo bawaan Vite. Pastikan dev dan build dapat berjalan dalam mode mock.

## 3. Design system minimal

- Muat tokens.css sekali beserta Tailwind, font Plus Jakarta Sans lokal dan favicon perisai-centang Deka sesuai docs/design/assets.md. Pasang theme-color #DF3131. Periksa seluruh path icon, termasuk ICO dan apple-touch-icon.
- Pastikan utility bg-canvas, text-title, text-time, bg-clock dan p-clock tidak bertabrakan. Uji bg-chart-present hijau, bg-chart-late sienna, bg-chart-today berarsir dan bg-tanpa-catatan dengan foreground netral. Jangan menambahkan token pink.
- Sebagai batas UI minimum S0, implementasikan Button, Input, Select, Badge dan Skeleton custom sesuai props serta state di components.md. Pastikan keyboard, label, aria-describedby, disabled, loading, error, focus-visible #334155 dan prefers-reduced-motion berfungsi pada bagian yang relevan.
- Sediakan satu tampilan pemeriksaan S0 sederhana saat dev untuk menguji primitives, font, spacing dan angka tabular di 390 dan 1440 px. Gunakan data presentasi netral. Bila perlu menampilkan data domain, akses melalui src/api dan jangan bypass RBAC. Jangan sertakan alat diagnostik atau kontrol simulasi di production. Tampilan ini sementara dan akan diganti saat S1.

## 4. Kontrak, mock store dan waktu

- Pertahankan ApiClient sebagai port tunggal. Buat pemilih adapter yang memvalidasi VITE_API_MODE=mock|http, mendukung error konsisten dan tidak pernah fallback diam-diam dari HTTP ke mock. HTTP memerlukan VITE_API_BASE_URL. Kerangka HTTP lengkap dijadwalkan pada S4. Untuk operasi yang belum masuk scope dan harus ada agar kontrak valid, gunakan ApiError 501 NOT_IMPLEMENTED yang eksplisit. Jangan mengembalikan sukses fiktif. Catat operasi tertunda di laporan.
- Fokus S0 pada bootstrap store, seed, persistence, clock, klasifikasi hari, agregasi dan pengujian. Pisahkan kode mock di src/api/mock. Gunakan dynamic import dan batasi kemampuan demo pada import.meta.env.DEV && mode mock. Jangan tampilkan UI Mode demo pada S0.
- Gunakan 17 karyawan di enam divisi dan satu Admin HRD terpisah sesuai tabel mock-api.md. Nadia Putri EMP-001 di IT belum absen hari ini. Ratna Wulandari berperan ADMIN_HRD. Gunakan 14 tanggal kalender hingga hari scenario, tanpa check-in masa depan atau weekend. Abaikan jumlah 128 karyawan di prototype.
- Pastikan seed deterministik dan idempotent pada bootstrap berulang, React StrictMode dan reload. Gunakan key dexa.wfh.mock.v1, versi dataset dan isolasi per scenario. Simpan hanya data sintetis dan metadata yang diperbolehkan. Session, token, password, foto, base64 dan GPS presisi tidak boleh masuk localStorage. Sediakan fallback in-memory bila storage gagal.
- Buat virtual server clock yang dapat diinjeksi dan berjalan dalam WIB. Implementasikan BEFORE_OPEN 05:30, ON_TIME 07:30, LATE 08:12, CLOSED 17:30, WEEKEND dan REAL sesuai anchor dalam mock-api.md. Jangan menjadikan jam perangkat di UI sebagai sumber waktu resmi. Sediakan plumbing latency 300–700 ms, AbortSignal serta failure toggle default off sesuai spesifikasi. Clock dan sumber acak dapat diinjeksi agar test deterministik.
- Pertahankan batas data sejak awal. Session menentukan employeeId dan role. Karyawan tidak mendapat foto check-in sesudah submit. Monitoring HRD view-only. Jangan mengimplementasikan form login, shell, route guard lengkap, dashboard, modal absensi, kamera, riwayat, profil, master CRUD atau backend pada S0.

## 5. Aturan dan metrik yang harus benar-benar diimplementasikan

Pertahankan interface AttendanceRules dan AttendanceMetrics. Lengkapi runtime pure functions yang memenuhi interface tersebut. UI dan adapter mock kelak memanggil sumber yang sama. Jangan menyisakan stub untuk rules, metrics, seed, clock dan bootstrap mock.

- rules.ts satu-satunya sumber aturan. Gunakan tanggal Asia/Jakarta, hari kerja Senin–Jumat, jam kerja 08.00–17.00. Sebelum 06.00 BELUM_DIBUKA. Mulai 06:00:00 sampai 08:00:00 inklusif TEPAT_WAKTU. Mulai 08:00:01 hingga 16:59:59 TERLAMBAT. Mulai 17.00 DITUTUP. Weekend LIBUR. Record sah tanggal yang sama menghasilkan SUDAH_ABSEN termasuk sesudah tutup.
- Untuk mock sementara, menit terlambat adalah floor dari selisih detik dibagi 60, minimum 1 bila selisih positif. Catat sebagai keputusan draft.
- Bedakan state ClockCard dari status harian. HADIR dan TERLAMBAT adalah satu-satunya status record. Tanpa record pada hari kerja eligible hari ini sebelum tutup, termasuk sebelum buka, hasilnya BELUM_ABSEN. Hari ini mulai tutup gunakan CLOSED_TODAY tanpa status bisnis. Hari kerja eligible lampau tanpa record adalah TANPA_CATATAN dengan label “Tidak ada catatan”. FUTURE, LIBUR dan INELIGIBLE tidak dihitung. Jangan menyimpan record sintetis untuk status turunan.
- metrics.ts menghitung dashboard dan monthly dari data terklasifikasi. Gunakan scope sebelum pagination. checkedIn = onTime + late. pending hanya BELUM_ABSEN dan nol untuk tanggal lampau. noRecord dan closedWithoutRecord dipisahkan. eligible = checkedIn + pending + noRecord + closedWithoutRecord. Ketepatan Waktu = 100 × onTime / checkedIn atau null saat checkedIn nol. Bulatkan hanya pada presentasi.

## 6. Acceptance criteria dan bukti

Buat automated tests dan jalankan secara nyata.

1. Uji hari kerja 05:59:59, 06:00:00, 08:00:00, 08:00:01, 08:01:01, 08:12:00, 16:59:59 dan 17:00:00. Pastikan 08:00:01 memberi 1 menit, 08:01:01 memberi 1 menit dan 08:12:00 memberi 12 menit.
2. Uji weekend, record valid saat tutup, pergantian tanggal WIB, instant UTC ekuivalen, tanggal lampau, masa depan, sebelum masa aktif, dan perbedaan BELUM_ABSEN dengan CLOSED_TODAY serta TANPA_CATATAN.
3. Uji 17 eligible, 10 hadir, 2 terlambat dan 5 kosong. Hasil checkedIn 12 dan persentase sekitar 83,33%. Pindahkan waktu melewati penutupan lalu tengah malam, pastikan 5 kosong berubah kategori tanpa insert. Uji denominator nol dan metrik bulanan.
4. Uji seed dua kali, load ulang storage, isolasi scenario, batas data yang tidak boleh dipersist dan fallback ketika storage tidak tersedia. Mode invalid harus gagal jelas dan mode HTTP tidak memuat fixture.
5. Dari apps/web jalankan npm run typecheck, npm run lint, npm test dan npm run build. Perbaiki kegagalan dalam scope lalu ulangi. Jalankan dev server dan berikan URL aktual. Jika browser tersedia, periksa 390 dan 1440 px, font lokal, favicon, Tab focus, disabled/loading, overflow, console dan seed sesudah reload. Jika browser tidak tersedia, sebutkan pemeriksaan yang belum dijalankan beserta langkah manual. Jangan mengklaim PASS tanpa bukti.
6. Periksa git diff dan git status. Pastikan HTML 04D, aset dan file pengguna aman. Perbarui README seperlunya dengan setup aktual, environment serta cara menjalankan test. Tandai hanya checklist yang terverifikasi. Buat satu commit lokal untuk S0 bila pemeriksaan wajib lulus dan repository siap, dengan pesan “feat(web): implement slice 0 foundation and attendance rules”. Stage hanya perubahan S0. Jangan push.

## 7. Laporan akhir

Laporkan ringkasan perubahan, folder kerja, URL dev dan perintah restart, daftar file utama, hasil setiap pemeriksaan serta jumlah test, bukti browser atau keterbatasannya, asumsi draft, method tertunda, status commit dan keputusan apakah S0 siap untuk review. Jangan mulai S1 tanpa instruksi berikutnya.
