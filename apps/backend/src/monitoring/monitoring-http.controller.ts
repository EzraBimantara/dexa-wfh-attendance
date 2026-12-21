import { Controller, Get, Logger, Param, Req, Res } from '@nestjs/common'
import { pipeline } from 'node:stream/promises'
import type { AttendanceDay } from '../attendance/attendance-rules'
import { Roles } from '../auth/auth.guard'
import { failureCode } from '../common/errors'
import type { HttpRequest, HttpResponse } from '../common/http'
import type { Page } from '../employees/employee-rules'
import { MonitoringClientService } from './monitoring-client.service'
import type { DashboardSummary, EmployeeAttendanceSummary, MonitoringDetailData, MonitoringRow } from './monitoring-rules'

/**
 * B0 §5 #17–22: monitoring HRD read-only, tanpa endpoint mutasi. Hanya ADMIN_HRD: AuthGuard memeriksa sesi (401)
 * dan role (403) dari DB sebelum validasi dan lookup, termasuk untuk ID yang tidak ada dan foto. Route statis
 * (summary, employees/…) dideklarasikan sebelum /monitoring/:id. Path :id = attendanceId, :employeeId = employees.id.
 */
@Roles('ADMIN_HRD')
@Controller('monitoring')
export class MonitoringHttpController {
  private readonly logger = new Logger('Api')

  constructor(private readonly monitoring: MonitoringClientService) {}

  @Get()
  list(@Req() request: HttpRequest): Promise<Page<MonitoringRow>> {
    return this.monitoring.list(request.query)
  }

  @Get('summary')
  summary(@Req() request: HttpRequest): Promise<DashboardSummary> {
    return this.monitoring.summary(request.query)
  }

  @Get('employees/:employeeId/history')
  employeeHistory(@Param('employeeId') employeeId: string, @Req() request: HttpRequest): Promise<Page<AttendanceDay>> {
    return this.monitoring.employeeHistory(employeeId, request.query)
  }

  @Get('employees/:employeeId/summary')
  employeeSummary(@Param('employeeId') employeeId: string, @Req() request: HttpRequest): Promise<EmployeeAttendanceSummary> {
    return this.monitoring.employeeSummary(employeeId, request.query)
  }

  @Get(':id')
  detail(@Param('id') id: string): Promise<MonitoringDetailData> {
    return this.monitoring.detail(id)
  }

  /** Byte asli foto bukti (bukan TCP/base64), no-store + nosniff. Tidak ada URL publik atau folder statis. */
  @Get(':id/photo')
  async photo(@Param('id') id: string, @Res() response: HttpResponse & NodeJS.WritableStream): Promise<void> {
    const evidence = await this.monitoring.evidence(id)
    response.setHeader('Content-Type', evidence.mime)
    response.setHeader('Content-Length', String(evidence.size))
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      await pipeline(evidence.stream, response)
    } catch (error) {
      // Header sudah terkirim, jadi pipeline memutus koneksi. Client yang membatalkan unduhan bukan kegagalan server.
      const code = failureCode(error)
      if (code !== 'ERR_STREAM_PREMATURE_CLOSE') this.logger.error(`GET /api/monitoring/:id/photo gagal (${code})`)
    }
  }
}
