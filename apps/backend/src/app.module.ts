import { Module, type DynamicModule } from '@nestjs/common'
import { APP_FILTER, APP_GUARD } from '@nestjs/core'
import { ClientsModule, Transport } from '@nestjs/microservices'
import type { DataSource } from 'typeorm'
import { AuthController } from './auth/auth.controller'
import { AuthGuard } from './auth/auth.guard'
import { AuthService } from './auth/auth.service'
import { ApiExceptionFilter } from './common/errors'
import { API_CONFIG, type ApiConfig } from './config'
import { databaseModule } from './database/nest'
import { EmployeesController } from './employees/employees.controller'
import { EmployeesService } from './employees/employees.service'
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
      controllers: [HealthController, AuthController, EmployeesController],
      providers: [
        { provide: API_CONFIG, useValue: config },
        AuthService,
        EmployeesService,
        // Semua route wajib sesi kecuali ditandai @Public() atau @OptionalSession().
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
      ],
    }
  }
}
