import type { ReactNode } from 'react'
import { Skeleton } from './Skeleton'

export type DataTableColumn<T> = {
  key: string; header: ReactNode; cell: (row: T) => ReactNode
  // Optional classes for the header and body cells of this column.
  className?: string
  // Sort state of a sortable column (aria-sort on its header).
  ariaSort?: 'ascending' | 'descending' | 'none'
}

export type DataTableProps<T> = {
  caption: string; columns: readonly DataTableColumn<T>[]; rows: readonly T[] | undefined
  rowKey: (row: T) => string; loading?: boolean; busy?: boolean; skeletonRows?: number; className?: string
}

// Minimal read-only table: a caption for assistive tech, column headers with scope and one row
// per item. Layout (columns, stacked mobile rows) belongs to the caller's className; headers
// stay in the accessibility tree even when a layout hides them visually. While rows are not
// loaded yet it renders skeleton rows; `busy` marks a refetch that keeps the previous rows.
export function DataTable<T>({ caption, columns, rows, rowKey, loading, busy, skeletonRows = 4, className }: DataTableProps<T>) {
  const pending = loading && !rows
  return <table className={className} aria-busy={pending || busy || undefined}>
    <caption className="sr-only">{caption}</caption>
    <thead>
      <tr>{columns.map(column => <th key={column.key} scope="col" aria-sort={column.ariaSort} className={column.className}>{column.header}</th>)}</tr>
    </thead>
    <tbody>
      {pending
        ? Array.from({ length: skeletonRows }, (_, index) => <tr key={`skeleton-${index}`} aria-hidden="true">
          {columns.map(column => <td key={column.key} className={column.className}><Skeleton variant="line" /></td>)}
        </tr>)
        : rows?.map(row => <tr key={rowKey(row)}>
          {columns.map(column => <td key={column.key} className={column.className}>{column.cell(row)}</td>)}
        </tr>)}
    </tbody>
  </table>
}
