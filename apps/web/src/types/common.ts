// DRAFT v0 - sinkron dengan kontrak
export type LocalDate = string // YYYY-MM-DD, WIB
export type Month = string // YYYY-MM
export type Instant = string // ISO 8601 dengan Z atau offset
export type Direction = 'asc' | 'desc'
export interface RequestOptions { signal?: AbortSignal }
export interface ListQuery<K extends string> {
  page: number
  pageSize: number
  search?: string
  sort?: { field: K; direction: Direction }
}
export interface Page<T> {
  items: readonly T[]
  page: number
  pageSize: number
  totalItems: number
}
export interface ApiError extends Error {
  status: number // 0 untuk network error
  code: string
  fields?: Readonly<Record<string, readonly string[]>>
}
