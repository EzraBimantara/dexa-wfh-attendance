import { useState } from 'react'
import { Check, ArrowRight } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Badge } from '../components/ui/Badge'
import { Skeleton } from '../components/ui/Skeleton'

export default function Foundation() {
  const [name, setName] = useState('')
  const [density, setDensity] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('Siap untuk pemeriksaan keyboard.')
  return <main id="main" className="mx-auto max-w-6xl px-page-x py-page-y">
    <header className="mb-section flex flex-wrap items-start justify-between gap-4">
      <div>
        <div className="mb-4 flex items-center gap-3"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="Perisai centang Deka" width="32" height="32" /><span className="font-bold">Dexa WFH</span></div>
        <h1 className="text-title">Fondasi antarmuka</h1>
        <p className="mt-2 max-w-xl text-secondary">Pemeriksaan komponen, tipografi, dan aksesibilitas untuk Slice 0.</p>
      </div>
      <Badge intent="neutral" label="Development · S0" />
    </header>
    <div className="grid items-start gap-cards md:grid-cols-2">
      <section aria-labelledby="type-title" className="rounded-card bg-clock p-clock text-on-brand shadow-clock">
        <h2 id="type-title" className="mb-heading text-card">Tipografi & angka</h2>
        <p className="text-small">Contoh angka tabular · bukan waktu absensi</p>
        <p className="my-4 text-time tabular-nums">12:34:56</p>
        <p className="text-small">Plus Jakarta Sans lokal. Ukuran dan jarak mengikuti lebar layar.</p>
        <div className="mt-6"><Button variant="secondary" onClick={() => setMessage('Focus pada kartu gelap dapat diakses.')} icon={ArrowRight}>Periksa focus</Button></div>
      </section>
      <section aria-labelledby="field-title" className="space-y-5 rounded-card bg-surface p-card shadow-card">
        <h2 id="field-title" className="text-card">Input & pilihan</h2>
        <Input id="sample-name" label="Teks contoh" value={name} onChange={setName} hint="Coba berpindah dengan tombol Tab." />
        <Select id="sample-select" label="Tampilan contoh" value={density} onChange={setDensity}
          options={[{ value: 'comfortable', label: 'Nyaman' }, { value: 'compact', label: 'Ringkas' }, { value: 'disabled', label: 'Belum tersedia', disabled: true }]} />
        <Input id="sample-error" label="Contoh validasi" value="" onChange={() => {}} required error="Kolom ini wajib diisi." />
        <Input id="sample-password" type="password" label="Contoh kata sandi" value={password} onChange={setPassword} autoComplete="off" hint="Hanya contoh lokal; tidak dikirim atau disimpan." />
        <Input id="sample-disabled" label="Input nonaktif" value="Tidak dapat diubah" onChange={() => {}} disabled />
        <Select id="sample-empty" label="Pilihan kosong" value="" onChange={() => {}} options={[]} />
      </section>
      <section aria-labelledby="action-title" className="space-y-5 rounded-card bg-surface p-card shadow-card">
        <h2 id="action-title" className="text-card">Aksi & feedback</h2>
        <div className="flex flex-wrap gap-3">
          <Button icon={Check} onClick={() => setMessage('Tombol berhasil diaktifkan.')}>Coba tombol</Button>
          <Button variant="secondary" onClick={() => setMessage('Aksi sekunder berhasil.')}>Sekunder</Button>
          <Button variant="ghost" onClick={() => setMessage('Aksi ghost berhasil.')}>Ghost</Button>
          <Button variant="link" onClick={() => setMessage('Aksi tautan berhasil.')}>Tautan</Button>
          <Button disabled onClick={() => setMessage('ERROR: disabled activated')}>Nonaktif</Button>
          <Button loading onClick={() => setMessage('ERROR: loading activated')}>Memproses</Button>
        </div>
        <p role="status" className="text-small text-secondary">{message}</p>
        <div aria-busy="true" aria-label="Contoh konten sedang dimuat"><Skeleton variant="line" count={3} /></div>
      </section>
      <section aria-labelledby="palette-title" className="space-y-5 rounded-card bg-surface p-card shadow-card">
        <h2 id="palette-title" className="text-card">Warna & penanda</h2>
        <p className="text-small text-secondary">Pratinjau token. Bukan data karyawan atau laporan absensi.</p>
        <div className="flex flex-wrap gap-2">
          <Badge intent="hadir" label="Hadir" dot /><Badge intent="terlambat" label="Terlambat" dot />
          <Badge intent="belum" label="Belum Absen" dot /><Badge intent="tanpa-catatan" label="Tidak ada catatan" dot />
        </div>
        <ul className="space-y-3 text-small">
          <li className="flex items-center gap-3"><span className="h-5 w-12 rounded-sm bg-chart-present" aria-hidden="true" />Hadir · merah lembut</li>
          <li className="flex items-center gap-3"><span className="h-5 w-12 rounded-sm bg-chart-late" aria-hidden="true" />Terlambat · crimson</li>
          <li className="flex items-center gap-3"><span className="h-5 w-12 rounded-sm bg-chart-today bg-today-stripes" aria-hidden="true" />Hari ini · arsiran</li>
        </ul>
      </section>
    </div>
    <footer className="mt-section text-small text-secondary">Pemeriksaan sementara S0. Halaman ini tidak disertakan dalam build production.</footer>
  </main>
}
