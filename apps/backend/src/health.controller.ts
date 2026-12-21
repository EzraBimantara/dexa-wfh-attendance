import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common'
import { ClientProxy } from '@nestjs/microservices'
import { firstValueFrom, timeout } from 'rxjs'
import { DataSource } from 'typeorm'
import { Public } from './auth/auth.guard'
import { MONITORING_CLIENT, MONITORING_PING, MONITORING_TIMEOUT_MS, type MonitoringPingReply } from './monitoring/contract'

type Status = 'up' | 'down'

export interface HealthBody {
  readonly status: 'ok' | 'degraded'
  readonly api: 'up'
  readonly db: Status
  readonly monitoring: Status
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms) })
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer))
}

/** Smoke test B1, publik di luar prefix /api. Respons hanya berisi status; error, stack trace dan query tidak pernah dikirim. */
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(MONITORING_CLIENT) private readonly monitoring: ClientProxy,
  ) {}

  @Get()
  async check(): Promise<HealthBody> {
    const [db, monitoring] = await Promise.all([this.database(), this.monitoringService()])
    const body: HealthBody = { status: db === 'up' && monitoring === 'up' ? 'ok' : 'degraded', api: 'up', db, monitoring }
    if (body.status !== 'ok') throw new ServiceUnavailableException(body)
    return body
  }

  private async database(): Promise<Status> {
    try {
      await withTimeout(this.dataSource.query('SELECT 1'), MONITORING_TIMEOUT_MS)
      return 'up'
    } catch {
      return 'down'
    }
  }

  private async monitoringService(): Promise<Status> {
    try {
      const reply = await firstValueFrom(
        this.monitoring.send<MonitoringPingReply>(MONITORING_PING, {}).pipe(timeout(MONITORING_TIMEOUT_MS)),
      )
      return reply.db === 'up' ? 'up' : 'down'
    } catch {
      return 'down'
    }
  }
}
