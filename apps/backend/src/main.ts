import 'reflect-metadata'
import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'
import { CSRF_HEADER } from './auth/session'
import { runEntrypoint } from './common/entrypoint'
import { API_PREFIX, type HttpResponse } from './common/http'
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
    // Route API relatif terhadap VITE_API_BASE_URL (…/api). GET /health B1 tetap di root.
    app.setGlobalPrefix(API_PREFIX, { exclude: ['health'] })
    // Cookie lintas origin hanya untuk origin web yang dikonfigurasi: tanpa wildcard atau refleksi Origin.
    app.enableCors({
      origin: [config.webOrigin],
      credentials: true,
      allowedHeaders: ['Content-Type', CSRF_HEADER],
      exposedHeaders: [CSRF_HEADER],
    })
    // Respons API berisi data per pengguna dan token CSRF: jangan disimpan cache.
    app.use(`/${API_PREFIX}`, (_request: unknown, response: HttpResponse, next: () => void) => {
      response.setHeader('Cache-Control', 'no-store')
      next()
    })
    app.enableShutdownHooks()
    await app.listen(config.port, API_HOST)
  } catch (error) {
    if (app) await app.close().catch(() => undefined)
    else await dataSource.destroy().catch(() => undefined)
    throw error
  }
  new Logger('Api').log(`HTTP siap di http://${API_HOST}:${config.port} (GET /health, /${API_PREFIX}/auth; origin web ${config.webOrigin})`)
}

runEntrypoint('api', main)
