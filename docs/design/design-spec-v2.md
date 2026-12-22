# Design spec v2 · Konsolidasi frontend

Acuan implementasi untuk Karyawan dan Admin HRD. [Prototype 04D](reference/Dexa-Absensi-WFH-04D.html) menunjukkan komposisi dan interaksi. Perubahan di bawah berlaku pada hasil porting. [Kontrak UI](../frontend/components.md) memetakan setiap fitur.

## 1. Identitas visual

Gunakan perisai crimson dengan centang putih, transparan tanpa kotak. Theme color #DF3131. Maksimum 10% area crimson, satu kartu ink dan satu kartu crimson per layar. Pakai ikon garis Lucide, label terbaca dan bayangan lembut. Ilustrasi latar tile memakai opacity sekitar 0.095. Status selalu tint dan teks kontras. Izin/Cuti dan Alpha hanya cadangan visual. Hindari token pink.

## 2. Geometri responsif

| Elemen | Desktop ≥640px | Mobile <640px |
|---|---|---|
| Page vertikal / horizontal | 32 / 40 | 24 / 16 |
| Gap grid, statistik dan tabel | 24 | 16 |
| Padding jam dan kalender | 28 | 20 |
| Padding statistik dan card biasa | 24 | 20 |
| Section / heading ke konten | 40 / 16 | 32 / 16 |
| Login padding | 40 | 24 |
| Radius login | 48 12 48 12 | 32 10 32 10 |

Semua ukuran pada tabel dalam px. Gunakan dua kolom seimbang untuk jam dan kalender bila muat. Pada layar sempit, tumpuk dan biarkan tinggi mengikuti konten. Ringkasan memakai grid 2 × 2 bila muat. Header dan aksi boleh wrap. Tabel mobile memakai stacked rows dengan label. Hindari overflow horizontal halaman di 320 px.

## 3A. Token final

Sumber [tokens.css](../../apps/web/src/styles/tokens.css) dan [ekstensi Tailwind](../../apps/web/tailwind.config.ts). Font Plus Jakarta Sans. Body 16 px, label 14 px, caption 12 px, heading card 18 px, judul 32/26 px dan jam 48–56 px. Jam dan metrik memakai tabular-nums. Batasi caption untuk keterangan singkat.

| Pasangan foreground / background | Rasio kontras sRGB |
|---|---:|
| #0F172A / #FFFFFF atau kebalikannya | 17.85:1 |
| #475569 / #FFFFFF | 7.58:1 |
| #334155 / #FFFFFF | 10.35:1 |
| #64748B / #FFFFFF | 4.76:1 |
| #FFFFFF / #DF3131 | 4.54:1 |
| #166534 / #DCFCE7 | 6.49:1 |
| #78450F / #FCF0DF | 7.03:1 |
| #475569 / #F1F5F9 | 6.92:1 |
| #A52823 / #FEF2F2 | 6.56:1 |

Nilai dihitung dari warna penuh tanpa opacity. Jangan menurunkan opacity teks tombol primary. Dot dan bar selalu dilengkapi informasi teks. Referensi 10: seri Hadir/Tepat waktu pada grafik memakai #EFA6A6 (--chart-present, --chart-arrival-normal, --chart-arrival-today, --hadir-dot) dan Sudah Absen #E08484 (--chart-checked-in); cincin Ketepatan Waktu memakai progres #A52823 di atas track #DEF0F4 (--dial-track); tanda status pada badge tetap #334155. Divisi IT violet, HR indigo, QA violet muda, R&D indigo muda. Finance sky, Operations teal. Gunakan fallback other bila divisi tidak dikenal.

## 3B. Tabel penggunaan utility

| Tujuan | Utility Tailwind |
|---|---|
| Latar halaman, teks utama | bg-canvas text-primary font-sans |
| Heading halaman | text-title |
| Jam dan angka | text-time tabular-nums |
| Card jam | bg-clock p-clock rounded-card shadow-clock |
| Kalender | bg-surface p-calendar rounded-card shadow-card |
| Statistik | p-stat rounded-stat text-stat |
| Layout | px-page-x py-page-y gap-cards mt-section mb-heading |
| Link | text-link hover:underline |
| Focus | focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus focus-visible:outline-offset-2 |
| Hadir, terlambat | bg-hadir text-hadir-fg, bg-terlambat text-terlambat-fg |
| Belum Absen | bg-belum text-belum-fg |
| Tidak ada catatan | bg-tanpa-catatan text-tanpa-catatan-fg |
| Tren HRD | bg-chart-present, bg-chart-late |
| Sparkline kartu monitoring (Sudah Absen, Hadir, Terlambat) | text-chart-checked-in, text-chart-present, text-chart-late |
| Jam masuk biasa, terlambat | bg-chart-normal, bg-chart-arrival-late |
| Jam masuk hari ini dengan record | bg-chart-today bg-today-stripes |
| Divisi | bg-div-it text-div-it-fg, bg-div-hr text-div-hr-fg, bg-div-qa text-div-qa-fg, bg-div-rnd text-div-rnd-fg |
| Banner profil | bg-banner |
| Login | max-w-login p-login rounded-login shadow-login |

Gunakan class literal lengkap pada mapping untuk pemindaian Tailwind. colors.canvas memakai --page. fontSize.title dan fontSize.time memakai --font-page dan --font-clock. colors.clock dan spacing.clock tetap untuk latar dan padding. Di dalam chart hanya --chart-arrival-today yang memakai crimson. --chart-present hijau #16A34A dan --chart-late sienna #D49341. Semua --terlambat-* mengarah ke palet sienna.

## 4. Layar

- Login satu card putih terpusat, maks 440 px di canvas polos tanpa split panel. Mobile margin 16 px. Deka 120 px mengintip 56 px di kanan atas, 88 px di mobile. Sisakan ruang logo. Botanical statis di tepi, 1.25 px ink opacity 0.07, mask radial dan dua sudut di mobile.
- Dashboard memakai ClockCard putih sesuai mockup 06: Deka kecil, tanggal, badge outline berisi status, angka utama kontekstual dan CTA. Countdown menjadi angka utama, bukan isi badge. Rail proporsional dari buka ke tutup dengan penanda sekarang selama absensi buka dan tidak pernah penuh setelah tutup. Pemeriksaan lokasi, foto dan kirim ada di modal absensi. Mode demo di popover sidebar atau bottom sheet mobile khusus dev/mock.
- Kalender bersih, status dot 6 px, hari ini lingkaran ink dan teks putih. Hari libur muted. Tooltip, filter legend dengan count dan perpindahan bulan 200 ms. Riwayat memakai hasil klasifikasi yang sama.
- Jam masuk tujuh hari memiliki garis 08.00, ujung atas membulat dan pill gelap untuk tooltip. Bar biasa #CBD5E1, terlambat sienna, hari ini dengan record diarsir crimson. Jangan buat bar untuk hari kosong. Ketepatan Waktu satu-satunya kartu solid crimson.
- Semua modal berbody putih dengan teks utama dan sekunder. Area gelap hanya viewport kamera. Header absensi memakai identitas, waktu, prediksi dan dua syarat. Setelah submit, foto hanya untuk HRD.
- Profil memakai banner flat #FEF2F2, siluet dan Deka tetap terlihat. Foto profil terpisah dari foto bukti.
- Monitoring HRD memakai lima metrik, trend dan tabel view-only. Master memakai filter, tabel dan modal detail, tambah, edit serta konfirmasi soft delete.

## 5. Interaksi

Hanya transform dan opacity 150–300 ms ease-out. Login card fade dan naik 8 px selama 240 ms. Deka naik 16 px selama 280 ms satu kali. Reduced motion langsung tampil, tanpa transisi atau loop. Gunakan urutan keyboard logis, label tertulis dan focus #334155 dengan offset putih pada ink. Target kontrol 44 px bila memungkinkan. Jangan mengandalkan warna sebagai satu-satunya penjelasan.
