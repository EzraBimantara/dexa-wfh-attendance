import { Button } from '../../../components/ui/Button'
import { Overlay } from '../../../components/ui/Overlay'
import { scheduleTexts } from '../../attendance/clock-card-model'

// "Panduan Deka" (reference 09 guide): the schedule from rules.ts (via scheduleTexts), the two
// requirements, the confirmation and the metadata-only receipt. The demo sentence exists only
// where the page runs in DEV + mock (the caller decides).
export function DekaGuideDialog({ onClose, demo }: { onClose: () => void; demo: boolean }) {
  return <Overlay open title="Panduan Deka" onClose={onClose}
    description={`Cara absen WFH pada hari kerja ${scheduleTexts.workdays}.`}>
    <dl className="deka-guide">
      <div>
        <dt>Jam absensi</dt>
        <dd>Dibuka pukul {scheduleTexts.opens} WIB dan ditutup pukul {scheduleTexts.closes} WIB. Hingga pukul {scheduleTexts.cutoff} WIB
          kamu tercatat hadir tepat waktu; setelahnya tercatat terlambat dengan hitungan menit.</dd>
      </div>
      <div>
        <dt>Lokasi dan foto</dt>
        <dd>Perbarui lokasi, lalu ambil atau unggah foto JPEG/PNG. Keduanya wajib sebelum konfirmasi.
          {demo && ' Dalam mode demo kamu bisa memakai lokasi dan foto contoh.'}</dd>
      </div>
      <div>
        <dt>Konfirmasi</dt>
        <dd>Periksa status, lokasi dan foto pada dialog absensi, lalu pilih Konfirmasi. Satu absensi per hari kerja;
          waktu dan status ditetapkan server saat tersimpan.</dd>
      </div>
      <div>
        <dt>Bukti absensi</dt>
        <dd>Setelah tersimpan, bukti berisi tanggal, jam, status dan lokasi dapat dibuka dari kartu absensi atau kalender.
          Foto bukti hanya dapat dilihat Admin HRD.</dd>
      </div>
    </dl>
    <div className="mt-6 flex justify-end"><Button autoFocus onClick={onClose}>Mengerti</Button></div>
  </Overlay>
}
