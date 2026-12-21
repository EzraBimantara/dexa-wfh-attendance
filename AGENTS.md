# Dexa WFH · Panduan AI coding

Port prototype menjadi frontend React untuk Karyawan dan Admin HRD.
Backend NestJS + MySQL dikerjakan terpisah. Lingkup awal adalah mock yang dapat diganti HTTP.

## Urutan rujukan
1. Keputusan pengguna terbaru dan docs/design/design-spec-v2.md.
2. docs/api/contract.md untuk status kontrak Tahap 2. Tipe saat ini DRAFT v0.
3. docs/frontend/architecture.md untuk batas modul dan akses.
4. apps/web/src/styles/tokens.css dan apps/web/tailwind.config.ts untuk utility.
5. docs/frontend/components.md untuk kontrak UI dan aksesibilitas.
6. docs/frontend/mock-api.md, apps/web/src/types dan apps/web/src/api/client.ts untuk data.
7. docs/design/reference/Dexa-Absensi-WFH-04D.html untuk referensi visual dan interaksi.
Jika kontrak resmi bertentangan dengan keputusan produk, laporkan sebelum mengubah perilaku.
Pertahankan HTML referensi. Jangan embed iframe atau menyalin script demo ke aplikasi.

## Stack dan batas implementasi
- Vite, React, TypeScript strict, Tailwind 3.4, React Router, TanStack Query.
- Gunakan react-hook-form, Zod dan lucide-react. Bangun UI custom.
- Radix hanya usulan untuk Dialog, Popover dan Tooltip. Minta persetujuan sebelum memasang.
- Jangan menambah dependency di luar stack yang disetujui tanpa bertanya.
- Data domain, akun dan fixture hanya melalui src/api. Dilarang hardcode di komponen.
- Pilih adapter lewat VITE_API_MODE. HTTP tidak boleh fallback ke mock.
- Hanya DEV && mode mock boleh menyediakan kontrol demo dan login cepat.
- Gunakan serverNow WIB. Jangan memakai jam perangkat untuk keputusan absensi.
- UI dan mock memakai src/lib/attendance/rules.ts. metrics.ts menerima hasil klasifikasi.
- Satu check-in per hari kerja, lokasi dan foto wajib. Hitung ulang saat commit.
- Hanya HRD boleh membaca foto absensi setelah submit. Receipt karyawan hanya metadata.
- Monitoring read-only, penghapusan karyawan soft delete. Periksa role di router dan API.
- Validasi semua input. Jangan simpan foto bukti, token atau GPS presisi di localStorage.

## Desain
- Gunakan Plus Jakarta Sans lokal dan aset pada docs/design/assets.md.
- Crimson maksimal 10% area. Maksimal satu kartu ink dan satu kartu crimson per layar.
- Status tidak memakai merah solid. Jangan tambahkan token pink.
- Link dan focus #334155. Underline link saat hover. Gunakan offset kontras pada ink.
- Pakai skala responsif di tokens.css. Pertahankan jarak antarkartu dan hierarki heading.
- Countdown menjadi angka utama ClockCard sesuai mockup 06; badge hanya menyebut status. Mode demo ada di sidebar atau bottom sheet.
- Motion hanya opacity dan transform 150–300 ms ease-out. Hormati reduced motion.
- Dukung keyboard, focus visible, label, error, loading, empty dan retry.

## Alur kerja
- Baca README.md dan docs/frontend/slices.md. Susun rencana sebelum mengedit.
- Kerjakan satu slice per tugas. Jaga perubahan pengguna dan scope slice lain.
- Mulai dari S0 bila scaffold belum ada. Jangan menimpa kontrak atau aset.
- Jalankan typecheck, lint, build dan uji browser sesuai acceptance criteria.
- Jika pemeriksaan gagal atau belum bisa dijalankan, sebutkan dan jangan klaim selesai.
- Satu commit per slice. Laporkan perubahan, hasil verifikasi dan keputusan terbuka.
