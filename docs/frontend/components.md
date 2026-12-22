# Inventaris komponen custom

## 1. Batas penggunaan

Dokumen ini berisi kontrak props untuk implementasi berikutnya. Tidak ada komponen, hook atau halaman React yang diimplementasikan di paket ini. Semua tipe domain mengacu pada [types](../../apps/web/src/types/index.ts) dan [AttendanceRules](../../apps/web/src/lib/attendance/rules.ts). Gunakan ReactNode dari React dan LucideIcon dari lucide-react. Tipe generik Loadable, Filters dan TableProps ada di §19.

## 2. Kontrak umum

~~~ts
type ComponentError = { message: string; code?: string }
type Action = () => void
type Option<T extends string> = { value: T; label: string; disabled?: boolean }
type Overlay = { open: boolean; title: string; onClose: Action; busy?: boolean }
type Body = { children: ReactNode; description?: string; footer?: ReactNode }
type Field<T> = {
  id: string; label: string; value: T; onChange: (value: T) => void
  onBlur?: Action; hint?: string; error?: string; disabled?: boolean
  required?: boolean; loading?: boolean
}
type RequestState = { loading?: boolean; error?: ComponentError }
type DekaPose = 'wave' | 'working' | 'rest' | 'success'
~~~

## 3. State matrix lintas komponen

| Jenis | Default dan hover | Focus dan disabled | Loading, error dan empty |
|---|---|---|---|
| Action | Label jelas, hover surface-hover atau brand-hover | Focus-visible netral, disabled mencegah semua aktivasi | Busy mempertahankan lebar dan nama, error di area terkait |
| Input dan filter | Label permanen, hover memperjelas border | Focus ring, disabled native | Loading mengunci pilihan yang belum siap, error tertaut dan tertulis |
| Read-only | Tanpa hover semu pada konten pasif | Hanya aksi di dalamnya tabbable, tanpa disabled palsu | Skeleton pertama, retry saat gagal, placeholder saat nilai kosong |
| Tabel dan chart | Hover menyorot data interaktif saja | Keyboard setara pointer, aksi tak berlaku disembunyikan | Refresh mempertahankan data, bedakan kosong dan filtered-empty |
| Overlay | Buka dari trigger bernama | Escape, restore focus, modal menahan Tab, busy mencegah double submit | Error tidak menutup form, beri kesempatan retry |

Baris inventaris mewarisi matrix sesuai jenis. State yang tidak relevan pada elemen pasif tidak perlu dibuat. Gunakan teks dan ikon selain warna. Jangan umumkan detik berjalan melalui live region.

## 4. Primitif aksesibel

Buat styling dan API custom. Usulan opsional Radix Dialog untuk focus trap dan restore focus, Popover untuk dismissal dan posisi, Tooltip untuk keyboard dan pointer. Drawer dapat memakai Dialog yang sama. Hanya tiga primitive ini yang boleh dipertimbangkan setelah izin dependency. Pastikan native dialog atau alternatif custom memiliki dukungan keyboard setara.

## 5. Layout dan navigasi

~~~ts
type AppShellProps = { user: User; pathname: string; children: ReactNode; onLogout: Action }
type SidebarProps = { user: User; pathname: string; collapsed: boolean; onToggle: Action; onDemo?: Action; onLogout: Action }
type TopbarProps = { title: string; user: User; onMenu: Action; onAccount: Action }
type PageHeaderProps = { title: string; subtitle?: string; actions?: ReactNode }
~~~

| Komponen | Variants, states dan aksesibilitas |
|---|---|
| AppShell | Desktop atau mobile, bootstrap dan ready. Skip link ke main, satu main aktif. |
| Sidebar | Expanded, collapsed atau drawer, active dan hover. Gunakan nav, aria-current dan nama ikon. Kontrol demo opsional. |
| Topbar | Compact atau wide, menu closed/open. aria-expanded dan aria-controls pada menu. |
| PageHeader | Heading dengan atau tanpa aksi. Satu h1 per halaman. Aksi boleh wrap. |
| HeroBanner | Banner referensi 09: tint, ilustrasi dekoratif (aria-hidden, tanpa pointer events), figur statis atau maskot Deka sebagai tombol. Judul h1 (page-heading) atau h2, intro boleh aria-live, aksi opsional. |

## 6. Forms

~~~ts
type ButtonProps = {
  children: ReactNode; variant?: 'primary'|'secondary'|'ghost'|'danger'|'link'
  size?: 'sm'|'md'|'lg'; type?: 'button'|'submit'|'reset'; icon?: LucideIcon
  ariaLabel?: string; disabled?: boolean; loading?: boolean; onClick?: Action
}
type InputProps = Field<string> & { type?: 'text'|'search'|'email'|'password'|'date'; placeholder?: string; readOnly?: boolean; autoComplete?: string }
type SelectProps<T extends string> = Field<T | ''> & { options: readonly Option<T>[]; placeholder?: string }
~~~

| Komponen | Variants, states dan aksesibilitas |
|---|---|
| Button | Action matrix, pressed/active, loading aria-busy. Default type button. Icon-only wajib nama aksesibel. Error milik form. |
| Input | Field matrix, filled, read-only dan invalid. Gunakan htmlFor, aria-invalid dan aria-describedby. Password toggle bernama. |
| Select | Native single select, placeholder, empty options, invalid. Arrow keys dan typeahead native. Jangan gunakan placeholder sebagai label. |

## 7. Tampilan data

### 7.1 Avatar, StatCard dan DataTable

~~~ts
type AvatarProps = { name: string; src?: string | null; size?: 'sm'|'md'|'lg'; decorative?: boolean }
type StatCardProps = Loadable & { label: string; value: string | number | null; note?: string; icon: LucideIcon; variant?: 'default'|'punctuality'; visual?: ReactNode }
type Column<T, K extends string> = { id: string; label: string; sortKey?: K; cell: (row: T) => ReactNode }
type DataTableProps<T, K extends string> = Loadable & {
  caption: string; columns: readonly Column<T,K>[]; rows: readonly T[]
  rowKey: (row: T) => string; sort?: { field: K; direction: Direction }
  onSort?: (key: K) => void; refreshing?: boolean; filtered?: boolean
}
~~~

Avatar read-only memakai fallback inisial jika src kosong atau gagal. Alt kosong bila nama berdampingan. StatCard read-only menampilkan em dash saat null. Slot visual (referensi 10) menaruh Sparkline tren 7 hari kerja atau Dial persentase di kanan angka saat data ada; loading dan error tidak menampilkannya. Hanya Ketepatan Waktu boleh variant punctuality. DataTable mengikuti matrix tabel dengan caption, th scope, aria-sort pada kolom aktif dan tombol eksplisit untuk detail.

### 7.2 Pagination

~~~ts
type PaginationProps = { page: number; pageSize: number; totalItems: number; onPage: (page: number) => void; onSize?: (size: number) => void; disabled?: boolean }
~~~

Compact atau penuh. Nav berlabel, aria-current pada halaman aktif, previous/next disabled saat batas atau loading. Total nol tidak membuat halaman fiktif. Error dikelola tabel.

### 7.3 Format nilai

Gunakan label terlokalisasi. Tampilkan jam WIB dengan tabular-nums, teks alternatif untuk ikon, angka nyata pada tooltip, placeholder untuk null dan 0 untuk angka nol.

### 7.4 Badge

~~~ts
type BadgeIntent = 'hadir'|'terlambat'|'belum'|'tanpa-catatan'|'aktif'|'nonaktif'|'neutral'|'division'|'izin'|'cuti'|'alpha'
type BadgeProps = { label: string; intent: BadgeIntent; icon?: LucideIcon; division?: Division['code']; dot?: boolean }
~~~

Badge pasif atau berikon tanpa focus, loading atau hover sendiri. Gunakan Button aria-pressed bila dijadikan filter. Izin/Cuti dan Alpha hanya preview token. Status berupa teks, tanpa blok merah solid.

## 8. Overlay

~~~ts
type ModalProps = Overlay & Body & { size?: 'sm'|'md'|'lg' }
type DrawerProps = Overlay & Body & { side: 'left'|'right'|'bottom' }
type PopoverProps = { trigger: ReactNode; open: boolean; onOpenChange: (v: boolean) => void; children: ReactNode; label: string }
type TooltipProps = { trigger: ReactNode; text: string; placement?: 'top'|'bottom' }
~~~

| Komponen | Variants, states dan aksesibilitas |
|---|---|
| Modal | Overlay matrix. Judul terkait dialog, body putih, footer tetap terjangkau dan scroll internal. |
| Drawer | Sidebar atau bottom sheet. Overlay matrix, close button terlihat dan focus kembali ke pemicu. |
| Popover | Nonmodal, open/closed, outside click dan Escape. Aksi tetap dapat dituju Tab. |
| Tooltip | Hover/focus dan dismiss Escape. aria-describedby, tanpa aksi interaktif, gunakan popover untuk sentuhan. |

## 9. Feedback

~~~ts
type ToastProps = { message: string; intent: 'success'|'info'|'error'; onDismiss: Action; onRetry?: Action }
type SkeletonProps = { variant: 'line'|'circle'|'card'|'table'; count?: number }
type EmptyStateProps = { title: string; description?: string; variant: 'empty'|'filtered'|'error'; action?: { label: string; onClick: Action } }
~~~

Toast muncul atau dismissed, role status untuk info, alert untuk error, close dapat difokus dan timeout berhenti saat focus. Skeleton hanya loading dan aria-hidden, parent aria-busy. EmptyState untuk tanpa data, filter kosong atau kegagalan. Reset dan retry mengikuti matrix action.

## 10. Absensi karyawan

### 10.1 ClockCard

~~~ts
type ClockCardProps = Loadable & { value?: AttendanceState; nowMs: number | null; pose: DekaPose; onStart: Action; onReceipt: (id: string) => void; mascot?: boolean }
~~~

Referensi 09: dashboard memakai `mascot={false}` karena Deka berdiri di banner DashboardHero (tombol pembuka Panduan Deka). Banner menampilkan CTA kedua "Absen sekarang" hanya saat `canSubmit`, dengan sisa menit dari `heroCtaFor` yang memakai angka utama ClockCard; kedua tombol memanggil callback `onStart` yang sama.

| State | Badge | Angka utama | Tombol | Pose |
|---|---|---|---|---|
| BELUM_DIBUKA | Belum dibuka | Dibuka 06.00, countdown ke opensAt | Disabled | rest |
| TEPAT_WAKTU | Belum absen | Countdown ke batas 08.00 | Absen sekarang | wave |
| TERLAMBAT | Belum absen · Terlambat | N menit lewat dari batas | Absen sekarang | working |
| DITUTUP | Ditutup | Ditutup, jam tutup | Disabled | rest |
| LIBUR | Hari libur | Hari libur | Disabled | rest |
| SUDAH_ABSEN | Sudah absen · status | Waktu absen aktual | Lihat bukti | success |

Mockup 06: kartu putih, badge outline hanya berisi status dan countdown menjadi angka utama. Loading dan error memblokir submit sampai state terkonfirmasi. Rail proporsional dari jam buka ke tutup dengan titik Buka, Batas dan Tutup dari rules, penanda sekarang berlabel selama absensi buka. Rail tidak pernah penuh setelah tutup. Gunakan label waktu tekstual. Jangan masukkan bar simulasi ke card.

### 10.2 RequirementTile (dihapus di S4.1)

Mockup 06 memindahkan pemeriksaan lokasi, foto dan kirim ke AttendanceDialog: LocationCard, CameraCapture, progres syarat dan alasan tombol Konfirmasi nonaktif. Dashboard tidak lagi menampilkan tile syarat.

### 10.3 AttendanceCalendar

~~~ts
type AttendanceCalendarProps = Loadable & {
  month: Month; today: LocalDate; days: readonly AttendanceDay[]
  filter?: AttendanceStatus; onMonth: (month: Month) => void
  onFilter: (status?: AttendanceStatus) => void; onReceipt: (id: string) => void
}
~~~

Grid bulanan dengan hari biasa tanpa fill. Hari ini aria-current date dan lingkaran ink. Dot 6 px. Tampilkan tanggal, jam masuk, status serta menit terlambat pada hover, focus dan tap. Label legend dengan hitungan dihitung sebelum filter. Tekan ulang untuk reset. Redupkan nonmatch tanpa menghilangkan teks aksesibel. Disabled untuk batas bulan bila ada. Loading, empty, error dan retry sesuai matrix. Fade/slide bulan 200 ms.

| Kind atau status | Tampilan |
|---|---|
| HADIR / TERLAMBAT | Hijau / sienna. Hanya RECORDED dapat membuka bukti. |
| BELUM_ABSEN | Hari ini eligible dan kosong sebelum tutup, dot netral. |
| TANPA_CATATAN | Hari kerja lampau kosong, dot netral, “Tidak ada catatan” dan filter sendiri. |
| CLOSED_TODAY | “Absensi ditutup”, hanya pada Semua. |
| LIBUR / FUTURE / INELIGIBLE | Teks muted, tanpa aksi atau denominator. |

Gunakan klasifikasi yang sama pada Riwayat, monitoring dan detail karyawan.

### 10.4 CameraCapture

~~~ts
type CameraCaptureProps = { value: File | null; onChange: (file: File | null) => void; disabled?: boolean; error?: string; onError: (message: string) => void }
~~~

Kamera atau unggah. Idle, requesting, live, denied, unavailable, preview, retake, invalid dan disabled. JPG/PNG maksimal 5 MiB. Hanya viewport kamera gelap. Label tombol eksplisit, input file dapat diakses, fallback unggah. Stop track dan revoke preview saat selesai atau ditutup.

### 10.5 LocationCard

~~~ts
type LocationCardProps = RequestState & { location: AttendanceLocation | null; onRefresh: Action; disabled?: boolean; simulated?: boolean }
~~~

Idle, locating, denied, timeout, ready dan unavailable. Tampilkan peta, lingkaran akurasi, ekuivalen teks dan tombol Perbarui. Sediakan petunjuk untuk izin ditolak. Labeli sumber simulasi. Jangan membuat koordinat palsu di HTTP.

### 10.6 ArrivalChart

~~~ts
type ArrivalChartProps = Loadable & { days: readonly AttendanceDay[]; today: LocalDate; cutoff: AttendanceRules['cutoff'] }
~~~

Tujuh hari, garis acuan 08.00, ujung membulat, hover/focus pill dan ekuivalen tabel. Hadir netral, terlambat sienna, hanya hari ini dengan record crimson berarsir. Tampilkan label hari dan indikator kosong bila tanpa record. Jangan menggambar batang sintetis. Empty, loading dan error sesuai matrix.

## 11. Dialog absensi

~~~ts
type AttendanceDialogProps = Overlay & RequestState & { employee: Employee; state: AttendanceState; location: LocationCardProps; camera: CameraCaptureProps; onConfirm: Action }
type AttendanceSuccessProps = Overlay & { record: AttendanceRecord; onReceipt: (id: string) => void }
type AttendanceReceiptProps = Overlay & Loadable & { record?: AttendanceRecord }
~~~

AttendanceDialog memuat header tint, avatar, nama, NIK, divisi, tanggal, jam, prediksi status, “N dari 2 terpenuhi”, lokasi, foto dan catatan. Tanpa stepper angka. Konfirmasi abu dengan alasan tertaut saat syarat belum lengkap, state tertutup atau busy. Tangani 409 dengan refetch. AttendanceSuccess menampilkan pose Deka sesuai status serta “Terlambat N menit” jika perlu. AttendanceReceipt read-only memiliki state loading, ready, missing dan error. Semua memakai Modal putih dan focus restore. Jangan menampilkan foto setelah submit.

## 12. Riwayat dan ringkasan personal

~~~ts
type HistoryFiltersProps = { value: HistoryFilter; onChange: (next: HistoryFilter) => void; onReset: Action; disabled?: boolean }
type MonthlySummaryProps = Loadable & { summary?: EmployeeAttendanceSummary }
type RecentAttendanceProps = Loadable & { days: readonly AttendanceDay[]; onReceipt: (id: string) => void; onViewAll: Action }
~~~

HistoryFilters controlled dengan month, status, sort dan reset. Label eksplisit, disabled saat belum siap. MonthlySummary read-only menggunakan empat StatCard dan null-safe percentage. RecentAttendance memakai subset terurut, link Lihat semua dan aksi hanya untuk record. Keduanya mendukung skeleton, empty, error dan retry.

## 13. Monitoring HRD

### 13.1 Summary dan detail

~~~ts
type MonitoringSummaryProps = Loadable & { data?: DashboardSummary }
type MonitoringDetailProps = Overlay & Loadable & { data?: MonitoringDetailData; photo?: Blob; photoLoading?: boolean; photoError?: ComponentError; onRetryPhoto: Action }
~~~

MonitoringSummary menampilkan lima kartu dari scope sebelum pagination. Belum Absen berasal dari pending, selalu nol pada tanggal lampau. Saat checkedIn nol gunakan “—” pada persentase. MonitoringDetail read-only memakai Modal atau Drawer dengan foto terpisah. Status foto terpisah dari detail, dengan unavailable, loading, error dan retry. Beri alt, hentikan request dan revoke URL saat ditutup. Tidak ada aksi koreksi manual.

## 14. Master karyawan

~~~ts
type EmployeeFormProps = Overlay & RequestState & { divisions: readonly Division[]; fields?: ApiError['fields'] } & (
  | { mode: 'create'; onSave: (value: CreateEmployeeInput) => void }
  | { mode: 'edit'; employee: Employee; onSave: (value: UpdateEmployeeInput) => void }
)
type EmployeeDetailProps = Overlay & Loadable & { employee?: Employee; summary?: EmployeeAttendanceSummary; history: HistoryTableProps; onEdit: Action }
type DeleteEmployeeDialogProps = Overlay & RequestState & { employee: Employee; onConfirm: Action }
~~~

EmployeeForm create/edit menjaga nilai ketika gagal. Validasi NIK/email unik, divisi, profil dan status, focus ke error pertama. EmployeeDetail memuat identitas, summary dan history bulanan read-only. Gunakan callback HistoryTable untuk membuka detail HRD, jangan gunakan endpoint receipt karyawan. DeleteEmployeeDialog menyebut nama dan konsekuensi soft delete, focus awal Batal. Semua mendukung busy, error dan retry.

## 15. Peta halaman

| Halaman atau area | Komponen |
|---|---|
| Login | LoginForm, Button, Input, Toast, DemoControls khusus dev/mock |
| Semua route privat | AppShell, Topbar, Sidebar, PageHeader, Drawer, LogoutDialog, Toast |
| Dashboard Karyawan | DashboardHero (HeroBanner 09 dengan Deka dan CTA kedua), DekaGuideDialog, ClockCard tanpa maskot, kartu Tepat waktu dan Total terlambat, ArrivalChart, AttendanceCalendar, Riwayat absensi terbaru, DemoControls |
| Alur absensi | AttendanceDialog, CameraCapture, LocationCard, AttendanceSuccess, AttendanceReceipt |
| Riwayat | HeroBanner (Rekap kehadiran dengan Deka statis), HistoryFilters, HistoryTable, Pagination, AttendanceReceipt |
| Profil | ProfileBanner, ProfilePhotoDialog, EmployeeInformation, WorkSchedule, RecentAttendance |
| Monitoring | MonitoringSummary, StatCard dengan Sparkline dan Dial, AttendanceTrend, MonitoringFilters, MonitoringTable, MonitoringDetail |
| Master | EmployeeFilters, EmployeeTable, EmployeeForm, EmployeeDetail, HistoryTable, MonitoringDetail, DeleteEmployeeDialog |
| Shared | Badge, Avatar, Button, Input, Select, DataTable, Pagination, Modal, Drawer, Popover, Tooltip, Skeleton, EmptyState |
| 403 dan 404 | EmptyState, Button |

## 16. Profil

~~~ts
type ProfileBannerProps = Loadable & { employee?: Employee; onChangePhoto: Action }
type ProfilePhotoDialogProps = Overlay & RequestState & { avatarUrl: string | null; onSave: (file: File) => void }
~~~

ProfileBanner read-only dengan tint flat, Deka, siluet dan link Ubah foto profil. Skeleton, missing dan fallback avatar. ProfilePhotoDialog mempunyai pilih, preview, ganti, batal, saving dan error. Label input eksplisit. JPEG/PNG maks 2 MiB untuk profil. Beri pengumuman hasil simpan. Jangan gunakan evidence absensi.

## 17. Auth

~~~ts
type LoginFormProps = RequestState & { onSubmit: (input: LoginInput) => void; onDemoLogin?: (role: Role) => void }
type LogoutDialogProps = Overlay & RequestState & { onConfirm: Action }
~~~

LoginForm idle, invalid, submitting, gagal dan sukses. Gunakan autocomplete username/current-password, toggle password bernama, pesan area form. Tombol demo type button, sekali klik langsung login sesuai role, tanpa validasi field manual. LogoutDialog memerlukan konfirmasi, Batal dan status busy. Error tetap dapat dibaca.

## 18. Mode demo

~~~ts
type DemoControlsProps = RequestState & { scenario: DemoScenario; failureEnabled: boolean; onScenario: (s: DemoScenario) => void; onFailure: (enabled: boolean) => void; onReset: Action }
~~~

Popover sidebar pada desktop, Drawer bottom pada mobile. Closed/open, selected, loading, disabled dan error. Radio group berlabel, Escape menutup dan mengembalikan focus. Render hanya saat DEV dan mock. Tampilkan pengenal “Mode demo” serta waktu scenario. Reset eksplisit pada scenario aktif.

## 19. Kontrak komponen tambahan

Semua tabel memakai DataTable, controlled filter, aria-sort dan pagination. Semua kontrol memakai focus netral. Loading awal memakai skeleton. Refresh mempertahankan baris, error menyediakan retry. Empty dan filtered-empty dibedakan.

    type Loadable = { loading?: boolean; error?: ComponentError; onRetry?: () => void }
    type TableProps<T, F> = Loadable & {
      data?: Page<T>; filter: F; onChange: (next: F) => void; refreshing?: boolean
    }
    type Filters<F> = {
      value: F; divisions: readonly Division[]; onChange: (next: F) => void
      onReset: () => void; disabled?: boolean; loading?: boolean; error?: string
    }
    type AttendanceTrendProps = Loadable & { points: readonly TrendPoint[] }
    type MonitoringTableProps = TableProps<MonitoringRow, MonitoringFilter> & {
      onDetail: (attendanceId: string) => void
    }
    type MonitoringFiltersProps = Filters<MonitoringFilter>
    type EmployeeTableProps = TableProps<Employee, EmployeeFilter> & {
      onDetail: (id: string) => void; onEdit: (id: string) => void
      onDelete: (id: string) => void
    }
    type EmployeeFiltersProps = Filters<EmployeeFilter>
    type HistoryTableProps = TableProps<AttendanceDay, HistoryFilter> & {
      onReceipt: (attendanceId: string) => void
    }
    type EmployeeInformationProps = Loadable & {
      employee?: Employee; onCopy: (field: 'nik' | 'email') => void
    }
    type WorkScheduleProps = Loadable & {
      schedule?: Pick<AttendanceRules, 'timezone' | 'weekdays' | 'opens' | 'starts' | 'cutoff' | 'closes'>
    }

| Komponen | Variant, states dan aksesibilitas |
|---|---|
| AttendanceTrend | Grouped bars, 7 hari kerja. Default, hover/focus tooltip, empty, loading, error. Hadir merah lembut (--chart-present #EFA6A6, referensi 10) dan Terlambat crimson (--chart-late). Sediakan angka dan label seri. |
| MonitoringTable | Desktop dan stacked. Default, loading, refreshing, empty, error. Aksi detail hanya pada RECORDED. Read-only. |
| MonitoringFilters | Tanggal dan divisi global, pencarian/status/sort di tabel. Default, dirty, disabled, loading, invalid. Label eksplisit. |
| EmployeeTable | Desktop dan stacked. Default, loading, empty, error, deleted. Label aksi menyertakan nama. |
| EmployeeFilters | Search, divisi, active dan sorting. Default, dirty, disabled, loading, error. Reset ke halaman 1. |
| HistoryTable | Bulanan, stacked di mobile. Loading, empty, filtered-empty, error. Tampilkan semua status turunan tanpa aksi bukti. |
| EmployeeInformation | Read-only. Loading, ready, missing, copy-success, error. Gunakan dl dan role status untuk clipboard. |
| WorkSchedule | Mingguan. Loading, ready, unavailable, error. Hari dan jam WIB tersedia sebagai teks. |
