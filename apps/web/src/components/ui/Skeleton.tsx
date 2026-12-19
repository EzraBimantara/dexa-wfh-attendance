export type SkeletonProps = { variant: 'line' | 'circle' | 'card' | 'table'; count?: number }
const variants = { line: 'h-4 w-full rounded-sm', circle: 'h-12 w-12 rounded-full', card: 'h-32 w-full rounded-card', table: 'h-12 w-full rounded-sm' }

export function Skeleton({ variant, count = 1 }: SkeletonProps) {
  return <div aria-hidden="true" className="space-y-3">
    {Array.from({ length: Math.max(1, Math.floor(count)) }, (_, index) =>
      <div key={index} className={`bg-surface-hover ${variants[variant]}`} />)}
  </div>
}
