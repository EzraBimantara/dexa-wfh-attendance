# Aset 04D

[HTML asli](reference/Dexa-Absensi-WFH-04D.html) memuat asetnya secara inline. Berkas di bawah merupakan salinan untuk porting. Tidak perlu mengganti URL di HTML. Folder aplikasi berada di [apps/web](../../apps/web/).

## src/assets

| File relatif | Penggunaan |
|---|---|
| fonts/plus-jakarta-sans.woff2 | Variable font lokal, dideklarasikan di tokens.css. |
| mascot/deka-peek.png | Login transparan, tangan pada tepi atas card. |
| mascot/deka-wave.webp | Sapaan, profil, panduan dan dashboard HRD. |
| mascot/deka-working.webp | ClockCard aktif dan pengingat. |
| mascot/deka-rest.webp | Di luar jam kerja dan hari libur. |
| mascot/deka-success.webp | Absensi berhasil. Untuk terlambat gunakan pose pengingat dan keterangan menit. |
| avatars/employees-sprite.webp | Sprite potret demo HRD 8 × 8. Gunakan mapping portrait di referensi 04D. |
| avatars/nadia-putri.webp | Potret contoh demo. Jangan dipakai menggantikan bukti riil. |
| avatars/portrait-placeholder.svg | Placeholder netral saat gambar tidak tersedia. |
| illustrations/login-botanical.svg | Ornamen login. Pertahankan mask, opacity dan aria-hidden sesuai spec. |
| illustrations/profile-skyline.svg | Siluet profil hasil ekstraksi cityArt, pisahkan dari Deka. |
| illustrations/location-pattern.svg, camera-pattern.svg, send-pattern.svg | Latar tile, atur opacity saat digunakan. |
| illustrations/location-symbol.svg, camera-symbol.svg, send-symbol.svg | Referensi ikon garis untuk tile. |
| illustrations/map-demo.svg, map-pin.svg | Peta simulasi dan pin. Tambahkan lingkaran akurasi dinamis. Tandai sebagai ilustrasi. |

SVG yang diekstrak dari template inline telah diberi namespace dan warna mandiri untuk pratinjau. Ikon navigasi Lucide dan grafik dinamis tetap ada dalam HTML. Gunakan lucide-react serta data domain untuk porting, hindari memuat bundle script dari prototype. Perlakukan motif dekoratif sebagai aria-hidden dan gunakan alt bermakna hanya pada gambar informatif.

## public

| Path publik | Rel atau penggunaan |
|---|---|
| /favicon.svg | icon, image/svg+xml, sizes any |
| /favicon.ico | icon fallback, 16×16, 32×32, 48×48 |
| /apple-touch-icon.png | apple-touch-icon, 180×180 |
| /icon-192.png | icon image/png 192×192 |
| /icon-512.png | icon image/png 512×512 |

Pasang referensi pada head saat membuat entry Vite. Gunakan theme-color #DF3131. Untuk deployment dalam subpath, ikuti base URL Vite. Periksa tampilan perisai-centang pada 16 px. Simpan atribusi yang ada di sumber dan verifikasi lisensi aset sebelum distribusi produksi.
