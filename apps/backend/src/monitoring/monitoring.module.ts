import { Controller, Logger, Module, type DynamicModule } from '@nestjs/common'
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices'
import { DataSource } from 'typeorm'
import type { AttendanceDay } from '../attendance/attendance-rules'
import { errorResponse, failureCode } from '../common/errors'
import { databaseModule } from '../database/nest'
import type { Page } from '../employees/employee-rules'
import {
  MONITORING_DETAIL, MONITORING_EMPLOYEE_HISTORY, MONITORING_EMPLOYEE_SUMMARY, MONITORING_LIST, MONITORING_PING, MONITORING_SUMMARY,
  type DetailReply, type MonitoringPingReply,
} from './contract'
import type { DashboardSummary, EmployeeAttendanceSummary, RosterRow } from './monitoring-rules'
import { MonitoringService } from './monitoring.service'

@Controller()
export class MonitoringController {
  private readonly logger = new Logger('Monitoring')

  constructor(
    private readonly dataSource: DataSource,
    private readonly monitoring: MonitoringService,
  ) {}

  /** Kesiapan internal: satu SELECT ke tabel yang di-GRANT untuk akun monitoring. */
  @MessagePattern(MONITORING_PING)
  async ping(): Promise<MonitoringPingReply> {
    await this.dataSource.query('SELECT 1 FROM divisions LIMIT 1')
    return { service: 'monitoring', db: 'up' }
  }

  @MessagePattern(MONITORING_SUMMARY)
  summary(@Payload() payload: unknown): Promise<DashboardSummary> {
    return this.answer(MONITORING_SUMMARY, () => this.monitoring.summary(payload))
  }

  @MessagePattern(MONITORING_LIST)
  list(@Payload() payload: unknown): Promise<RosterRow[]> {
    return this.answer(MONITORING_LIST, () => this.monitoring.list(payload))
  }

  @MessagePattern(MONITORING_DETAIL)
  detail(@Payload() payload: unknown): Promise<DetailReply> {
    return this.answer(MONITORING_DETAIL, () => this.monitoring.detail(payload))
  }

  @MessagePattern(MONITORING_EMPLOYEE_HISTORY)
  employeeHistory(@Payload() payload: unknown): Promise<Page<AttendanceDay>> {
    return this.answer(MONITORING_EMPLOYEE_HISTORY, () => this.monitoring.employeeHistory(payload))
  }

  @MessagePattern(MONITORING_EMPLOYEE_SUMMARY)
  employeeSummary(@Payload() payload: unknown): Promise<EmployeeAttendanceSummary> {
    return this.answer(MONITORING_EMPLOYEE_SUMMARY, () => this.monitoring.employeeSummary(payload))
  }

  /**
   * Error domain → { status, code, message, fields? } B0 §2, diteruskan api apa adanya. Error lain → 500
   * INTERNAL_ERROR; log hanya pola dan kode, tanpa payload, SQL, koordinat atau stack trace.
   */
  private async answer<T>(pattern: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      const { status, body } = errorResponse(error, { method: 'TCP', path: pattern })
      if (status >= 500) this.logger.error(`${pattern} gagal (${failureCode(error)})`)
      throw new RpcException({ status, ...body })
    }
  }
}

@Module({})
export class MonitoringModule {
  static register(dataSource: DataSource): DynamicModule {
    return {
      module: MonitoringModule,
      imports: [databaseModule(dataSource)],
      controllers: [MonitoringController],
      providers: [MonitoringService],
    }
  }
}
