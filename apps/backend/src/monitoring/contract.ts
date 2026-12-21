import type { AttendanceRecord } from '../attendance/attendance-rules'
import type { AttendanceLocation, RosterEmployee } from './monitoring-rules'

/** Kontrak internal api → monitoring (Nest TCP, hanya loopback). */
export const MONITORING_CLIENT = 'MONITORING_CLIENT'
export const MONITORING_PING = 'monitoring.ping'

/** Pola B0 §2. Nama pola selalu konstanta ini, tidak pernah dari input HTTP. */
export const MONITORING_SUMMARY = 'monitoring.summary'
export const MONITORING_LIST = 'monitoring.list'
export const MONITORING_DETAIL = 'monitoring.detail'
export const MONITORING_EMPLOYEE_HISTORY = 'monitoring.employeeHistory'
export const MONITORING_EMPLOYEE_SUMMARY = 'monitoring.employeeSummary'

/** Kontrak B0: timeout 3 detik atau koneksi gagal berarti monitoring tidak tersedia. */
export const MONITORING_TIMEOUT_MS = 3000

export interface MonitoringPingReply {
  readonly service: 'monitoring'
  readonly db: 'up'
}

/**
 * Payload = query yang sudah divalidasi api + `asOf` (serverNow api, ISO UTC; satu snapshot per request).
 * Tidak pernah memuat cookie, token, password atau role; monitoring memvalidasi ulang payload.
 */
export interface ScopeMessage { readonly asOf: string; readonly date?: string; readonly divisionId?: string }
export interface DetailMessage { readonly asOf: string; readonly id: string }
/** `query` = query riwayat B4 yang sudah dinormalisasi api, diparse ulang dengan parseHistoryQuery yang sama. */
export interface EmployeeHistoryMessage { readonly asOf: string; readonly employeeId: string; readonly query: Readonly<Record<string, string>> }
export interface EmployeeSummaryMessage { readonly asOf: string; readonly employeeId: string; readonly month: string }

/**
 * Balasan monitoring.detail: metadata B4 + key dan MIME foto internal untuk api. Api me-resolve key ke file bukti
 * privat dan tidak pernah meneruskan key ke client. Byte foto tidak pernah lewat TCP.
 */
export interface DetailReply {
  readonly employee: RosterEmployee
  readonly record: AttendanceRecord
  readonly location: AttendanceLocation
  readonly photo: { readonly key: string; readonly mime: string }
}
