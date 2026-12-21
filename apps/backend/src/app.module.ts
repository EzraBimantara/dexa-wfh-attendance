import { Module, type DynamicModule } from '@nestjs/common'
import { ClientsModule, Transport } from '@nestjs/microservices'
import type { DataSource } from 'typeorm'
import type { ApiConfig } from './config'
import { databaseModule } from './database/nest'
import { HealthController } from './health.controller'
import { MONITORING_CLIENT } from './monitoring/contract'

@Module({})
export class AppModule {
  static register(config: ApiConfig, dataSource: DataSource): DynamicModule {
    return {
      module: AppModule,
      imports: [
        databaseModule(dataSource),
        // Koneksi dibuka saat pesan pertama dan ditutup oleh ClientsModule saat shutdown.
        ClientsModule.register([{
          name: MONITORING_CLIENT,
          transport: Transport.TCP,
          options: { host: config.monitoring.host, port: config.monitoring.port },
        }]),
      ],
      controllers: [HealthController],
    }
  }
}
