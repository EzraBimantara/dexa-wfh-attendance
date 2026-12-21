import 'reflect-metadata'
import { Logger, type INestMicroservice } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { Transport, type MicroserviceOptions } from '@nestjs/microservices'
import { runEntrypoint } from '../common/entrypoint'
import { loadMonitoringConfig } from '../config'
import { connectDatabase } from '../database/connection'
import { MonitoringModule } from './monitoring.module'

/** Microservice internal Nest TCP. Tanpa HTTP; memakai akun DB SELECT-only miliknya sendiri. */
async function main(): Promise<void> {
  const config = loadMonitoringConfig()
  const dataSource = await connectDatabase(config)
  let app: INestMicroservice | undefined
  try {
    app = await NestFactory.createMicroservice<MicroserviceOptions>(MonitoringModule.register(dataSource), {
      transport: Transport.TCP,
      options: { host: config.listen.host, port: config.listen.port },
      abortOnError: false,
    })
    app.enableShutdownHooks()
    await app.listen()
  } catch (error) {
    if (app) await app.close().catch(() => undefined)
    else await dataSource.destroy().catch(() => undefined)
    throw error
  }
  new Logger('Monitoring').log(`Nest TCP siap di ${config.listen.host}:${config.listen.port} (monitoring.ping + 5 pola HRD read-only)`)
}

runEntrypoint('monitoring', main)
