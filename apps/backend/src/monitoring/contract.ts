/** Kontrak internal api → monitoring (Nest TCP, hanya loopback). */
export const MONITORING_CLIENT = 'MONITORING_CLIENT'
export const MONITORING_PING = 'monitoring.ping'

/** Kontrak B0: timeout 3 detik atau koneksi gagal berarti monitoring tidak tersedia. */
export const MONITORING_TIMEOUT_MS = 3000

export interface MonitoringPingReply {
  readonly service: 'monitoring'
  readonly db: 'up'
}
