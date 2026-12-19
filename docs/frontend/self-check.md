# Self-check · Tahap 1B

## Konsolidasi

- [x] AGENTS.md merujuk docs/design/reference/Dexa-Absensi-WFH-04D.html. Referensi HTML dipertahankan utuh.
- [x] Token aplikasi memakai link dan focus netral, banner flat serta pembeda divisi violet/indigo. Tidak ada token pink di CSS atau konfigurasi Tailwind.
- [x] Utility 3B memakai bg-canvas, text-title dan text-time. Warna serta spacing clock dipertahankan.
- [x] Trend Hadir hijau, Terlambat sienna. Bar jam masuk biasa slate, hari ini dengan record crimson berarsir.
- [x] Kontrak mencakup 8 komponen tambahan dan peta pemakaian.
- [x] Record hanya HADIR atau TERLAMBAT. TANPA_CATATAN untuk hari kerja eligible lampau yang kosong. BELUM_ABSEN hanya sebelum tutup hari ini.
- [x] Satu interface rules.ts untuk klasifikasi. metrics.ts menerima hasil klasifikasi. Rumus pending mengecualikan hari lalu.
- [x] Seluruh akses data dirancang melalui ApiClient. Foto sesudah submit hanya untuk HRD. Monitoring read-only, penghapusan soft delete.
- [x] Tidak ada implementasi komponen, halaman, hook atau fixture hardcode di source React. Fixture ada di dokumen dan HTML referensi.
- [x] Anggaran S0–S4 berjumlah 12 jam, di luar backend. Patch sudah diterapkan langsung.

## Verifikasi implementasi yang masih diperlukan

- [x] Saat S0, jalankan typecheck, lint, build dan boundary tests setelah dependency serta konfigurasi tersedia. Lihat [bukti S0](s0-verification.md).
- [ ] Uji API mock dan HTTP, RBAC, upload, konflik dua submit, midnight rollover, cache antar-role dan persistence.
- [ ] Uji keyboard, responsive, reduced motion dan alur penuh di browser pada port React.
- [ ] Sinkronkan seluruh tipe DRAFT v0 dengan kontrak resmi Tahap 2.

## Pertanyaan terbuka
1. Apakah CLOSED_TODAY diterima sampai tengah malam WIB?
2. Apakah keterlambatan memakai floor minimal satu menit atau ceil?
3. Apakah 14 hari berarti tanggal kalender atau hari kerja?
4. Apakah eligible historis dihitung dengan interval aktif harian atau snapshot pada jam tertentu?
5. Kapan kontrak Tahap 2 untuk auth, provisioning, payload multipart dan idempotency ditetapkan?

Untuk implementasi S0, prompt S0 menetapkan keputusan sementara bagi pertanyaan 1–3: CLOSED_TODAY sampai pergantian tanggal WIB, floor minimal satu menit, dan 14 tanggal kalender. Eligibility memakai interval aktif harian `[from, to)` serta eligibleFrom. Keputusan ini tetap DRAFT v0 untuk dikonfirmasi pada kontrak Tahap 2. Checklist alur penuh S1–S4 di atas belum ditandai selesai oleh pengujian foundation S0.
