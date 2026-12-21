import { Inject, Injectable } from '@nestjs/common'
import { ClientProxy } from '@nestjs/microservices'
import { open, stat, type FileHandle } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { firstValueFrom, timeout } from 'rxjs'
import { parseHistoryQuery, parseMonth, type AttendanceDay, type HistoryQuery } from '../attendance/attendance-rules'
import { ATTENDANCE_RUNTIME, type AttendanceRuntime } from '../attendance/attendance.service'
import { evidencePath, isEvidenceKey } from '../attendance/check-in'
import { employeeNotFound, isId, type Page } from '../employees/employee-rules'
import { EmployeesService } from '../employees/employees.service'
import {
  MONITORING_CLIENT, MONITORING_DETAIL, MONITORING_EMPLOYEE_HISTORY, MONITORING_EMPLOYEE_SUMMARY, MONITORING_LIST, MONITORING_SUMMARY,
  MONITORING_TIMEOUT_MS, type DetailMessage, type DetailReply, type EmployeeHistoryMessage, type EmployeeSummaryMessage, type ScopeMessage,
} from './contract'
import {
  attendanceNotFound, monitoringPage, parseMonitoringQuery, parseSummaryQuery, photoNotFound, remoteFailure,
  type DashboardSummary, type EmployeeAttendanceSummary, type MonitoringDetailData, type MonitoringEmployee, type MonitoringRow,
  type RosterEmployee, type RosterRow,
} from './monitoring-rules'

type Query = Readonly<Record<string, unknown>> | undefined

/** Foto bukti siap di-stream: MIME dari photo_mime B4 dan ukuran file asli. */
export interface Evidence { readonly mime: string; readonly size: number; readonly stream: Readable }

const EVIDENCE_MIMES: readonly string[] = ['image/jpeg', 'image/png']

/** Hanya "file tidak ada" yang berarti foto hilang; error I/O lain tetap 500. */
function missing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** Filter riwayat tervalidasi → query string yang diparse ulang monitoring dengan parseHistoryQuery yang sama. */
function historyQuery(filter: HistoryQuery): Record<string, string> {
  return {
    month: filter.month, page: String(filter.page), pageSize: String(filter.pageSize), search: filter.search,
    ...(filter.status && { status: filter.status }), sortBy: filter.sortBy, direction: filter.direction,
  }
}

/**
 * Monitoring HRD di proses api: validasi input sesudah AuthGuard (sesi + ADMIN_HRD), lalu ClientProxy.send ke
 * monitoring dengan timeout 3 detik. Satu snapshot `asOf` per request. Tanpa fallback mock, query pengganti atau
 * angka nol saat monitoring tidak menjawab. Nama dan avatar dari helper B3; foto dari storage bukti privat B4.
 */
@Injectable()
export class MonitoringClientService {
  constructor(
    @Inject(MONITORING_CLIENT) private readonly client: ClientProxy,
    @Inject(ATTENDANCE_RUNTIME) private readonly runtime: AttendanceRuntime,
    private readonly employees: EmployeesService,
  ) {}

  async summary(query: Query): Promise<DashboardSummary> {
    const scope = parseSummaryQuery(query)
    return this.send<DashboardSummary, ScopeMessage>(MONITORING_SUMMARY, { asOf: this.asOf(), ...scope })
  }

  /** KPI tidak dihitung di sini; status, search, sort dan halaman hanya memengaruhi tabel. */
  async list(query: Query): Promise<Page<MonitoringRow>> {
    const filter = parseMonitoringQuery(query)
    const scope = await this.send<RosterRow[], ScopeMessage>(MONITORING_LIST, {
      asOf: this.asOf(), date: filter.date, ...(filter.divisionId !== undefined && { divisionId: filter.divisionId }),
    })
    const employees = await this.identify(scope.map(row => row.employee))
    return monitoringPage(scope.map((row, index) => ({ employee: employees[index] as MonitoringEmployee, day: row.day })), filter)
  }

  /** File bukti hilang → 200 dengan photoAvailable=false. Key dan path tidak pernah ikut di respons. */
  async detail(id: string): Promise<MonitoringDetailData> {
    const reply = await this.record(id)
    const [employee] = await this.identify([reply.employee])
    return {
      employee: employee as MonitoringEmployee, record: reply.record, location: reply.location,
      photoAvailable: await this.photoExists(reply.photo),
    }
  }

  /** File asli dari direktori bukti privat B4 berdasarkan key server; file hilang → 404 PHOTO_NOT_FOUND. */
  async evidence(id: string): Promise<Evidence> {
    const { photo } = await this.record(id)
    if (!isEvidenceKey(photo.key) || !EVIDENCE_MIMES.includes(photo.mime)) throw photoNotFound()
    let handle: FileHandle
    try {
      handle = await open(evidencePath(this.runtime.storageRoot, photo.key), 'r')
    } catch (error) {
      if (missing(error)) throw photoNotFound()
      throw error
    }
    try {
      const file = await handle.stat()
      if (!file.isFile()) throw photoNotFound()
      // Stream menutup handle saat selesai, gagal atau dibatalkan.
      return { mime: photo.mime, size: file.size, stream: handle.createReadStream() }
    } catch (error) {
      await handle.close().catch(() => undefined)
      throw error
    }
  }

  async employeeHistory(employeeId: string, query: Query): Promise<Page<AttendanceDay>> {
    if (!isId(employeeId)) throw employeeNotFound()
    const filter = parseHistoryQuery(query)
    return this.send<Page<AttendanceDay>, EmployeeHistoryMessage>(MONITORING_EMPLOYEE_HISTORY, {
      asOf: this.asOf(), employeeId, query: historyQuery(filter),
    })
  }

  async employeeSummary(employeeId: string, query: Query): Promise<EmployeeAttendanceSummary> {
    if (!isId(employeeId)) throw employeeNotFound()
    const month = parseMonth(query?.month)
    return this.send<EmployeeAttendanceSummary, EmployeeSummaryMessage>(MONITORING_EMPLOYEE_SUMMARY, { asOf: this.asOf(), employeeId, month })
  }

  /** attendanceId non-kanonik → 404 tanpa TCP. */
  private async record(id: string): Promise<DetailReply> {
    if (!isId(id)) throw attendanceNotFound()
    return this.send<DetailReply, DetailMessage>(MONITORING_DETAIL, { asOf: this.asOf(), id })
  }

  /** Satu query B3 untuk semua ID dari monitoring; NIK dan divisi tetap dari monitoring. */
  private async identify(employees: readonly RosterEmployee[]): Promise<MonitoringEmployee[]> {
    const identities = await this.employees.identities(employees.map(employee => employee.id))
    return employees.map(employee => {
      const identity = identities.get(employee.id)
      if (!identity) throw new Error('identitas karyawan monitoring tidak ditemukan')
      return { id: employee.id, nik: employee.nik, name: identity.name, division: employee.division, avatarUrl: identity.avatarUrl }
    })
  }

  private async photoExists(photo: DetailReply['photo']): Promise<boolean> {
    if (!isEvidenceKey(photo.key) || !EVIDENCE_MIMES.includes(photo.mime)) return false
    try {
      return (await stat(evidencePath(this.runtime.storageRoot, photo.key))).isFile()
    } catch (error) {
      if (missing(error)) return false
      throw error
    }
  }

  private asOf(): string {
    return this.runtime.now().toISOString()
  }

  private async send<T, M extends object>(pattern: string, message: M): Promise<T> {
    try {
      return await firstValueFrom(this.client.send<T, M>(pattern, message).pipe(timeout(MONITORING_TIMEOUT_MS)))
    } catch (error) {
      throw remoteFailure(error)
    }
  }
}
