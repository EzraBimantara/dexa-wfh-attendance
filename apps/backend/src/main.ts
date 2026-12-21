import 'reflect-metadata'
import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'
import { runEntrypoint } from './common/entrypoint'
import { loadApiConfig } from './config'
import { connectDatabase } from './database/connection'

/** B1 hanya membuka HTTP di loopback. */
const API_HOST = '127.0.0.1'

async function main(): Promise<void> {
  const config = loadApiConfig()
  const dataSource = await connectDatabase(config)
  let app: NestExpressApplication | undefined
  try {
    // forceCloseConnections: koneksi keep-alive ikut ditutup saat shutdown.
    app = await NestFactory.create<NestExpressApplication>(AppModule.register(config, dataSource), {
      abortOnError: false,
      forceCloseConnections: true,
    })
    // Respons tidak menyebut framework server.
    app.disable('x-powered-by')
    app.enableShutdownHooks()
    await app.listen(config.port, API_HOST)
  } catch (error) {
    if (app) await app.close().catch(() => undefined)
    else await dataSource.destroy().catch(() => undefined)
    throw error
  }
  new Logger('Api').log(`HTTP siap di http://${API_HOST}:${config.port} (GET /health)`)
}

runEntrypoint('api', main)
