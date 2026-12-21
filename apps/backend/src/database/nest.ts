import { TypeOrmModule } from '@nestjs/typeorm'
import type { DataSource } from 'typeorm'

/**
 * DataSource sudah terhubung sebelum Nest dibuat, sehingga kegagalan DB saat bootstrap bisa gagal cepat
 * dengan pesan aman. TypeOrmModule memakainya ulang dan menutupnya saat shutdown.
 */
export function databaseModule(dataSource: DataSource) {
  return TypeOrmModule.forRootAsync({
    useFactory: () => ({ ...dataSource.options, retryAttempts: 0 }),
    dataSourceFactory: async () => dataSource,
  })
}
