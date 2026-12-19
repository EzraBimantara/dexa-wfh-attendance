# Status kontrak Tahap 2

**DRAFT v0 - sinkron dengan kontrak**. Backend NestJS + MySQL terpisah. Dokumen ini menandai lokasi sinkronisasi, tanpa menetapkan API production.

- [ApiClient](../../apps/web/src/api/client.ts) mendefinisikan port frontend.
- [Tipe domain](../../apps/web/src/types/index.ts) menjadi model internal.
- [Mock API](../frontend/mock-api.md) memuat method, path usulan, RBAC dan error.
- [Keputusan terbuka](../frontend/self-check.md) perlu diselesaikan sebelum integrasi.

Saat kontrak resmi tersedia, cocokkan autentikasi, session, serverNow, multipart, idempotency, status, pagination dan error. Petakan perbedaan DTO di adapter HTTP. Perbarui dokumen, tipe, mock dan tes dalam slice yang sama. Laporkan beda aturan bisnis kepada pemilik produk.
