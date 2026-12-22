// Geometry of the reference 10 stat-card sparkline (viewBox 92 × 40): points run from x = 4 to
// x = 88, the highest value sits at y = 7 and the lowest at y = 34; a flat series lies on y = 34.
// Pure so the mapping can be unit-tested without a DOM.
export const SPARKLINE_VIEW = { width: 92, height: 40, left: 4, right: 88, top: 7, bottom: 34, base: 39 } as const

export interface SparklinePoint { x: number; y: number }

const round = (n: number) => Math.round(n * 100) / 100

export function sparklinePoints(values: readonly number[]): SparklinePoint[] {
  if (values.length === 0) return []
  const min = Math.min(...values)
  const span = Math.max(...values) - min || 1
  const step = values.length > 1 ? (SPARKLINE_VIEW.right - SPARKLINE_VIEW.left) / (values.length - 1) : 0
  return values.map((value, index) => ({
    x: round(values.length > 1 ? SPARKLINE_VIEW.left + index * step : SPARKLINE_VIEW.right),
    y: round(SPARKLINE_VIEW.bottom - ((SPARKLINE_VIEW.bottom - SPARKLINE_VIEW.top) * (value - min)) / span),
  }))
}

export const pointList = (points: readonly SparklinePoint[]): string => points.map(point => `${point.x},${point.y}`).join(' ')
