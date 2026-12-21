import { Controller, Module, type DynamicModule } from '@nestjs/common'
import { MessagePattern } from '@nestjs/microservices'
import { DataSource } from 'typeorm'
import { databaseModule } from '../database/nest'
import { MONITORING_PING, type MonitoringPingReply } from './contract'

@Controller()
export class MonitoringController {
  constructor(private readonly dataSource: DataSource) {}

  /** Kesiapan internal: satu SELECT ke tabel yang di-GRANT untuk akun monitoring. */
  @MessagePattern(MONITORING_PING)
  async ping(): Promise<MonitoringPingReply> {
    await this.dataSource.query('SELECT 1 FROM divisions LIMIT 1')
    return { service: 'monitoring', db: 'up' }
  }
}

@Module({})
export class MonitoringModule {
  static register(dataSource: DataSource): DynamicModule {
    return { module: MonitoringModule, imports: [databaseModule(dataSource)], controllers: [MonitoringController] }
  }
}
