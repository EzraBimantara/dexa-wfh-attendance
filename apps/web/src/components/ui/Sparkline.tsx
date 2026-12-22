import { pointList, sparklinePoints, SPARKLINE_VIEW } from './sparkline-model'

export interface SparklineProps {
  values: readonly number[]  // one value per working day, oldest first (the summary's trend)
  label: string              // text alternative, e.g. "Tren 7 hari kerja: 10, 12, 9, …"
  className?: string         // size and colour; fill, line and end dot use currentColor
}

// Reference 10 #stats .spark: a small trend beside a stat value. The area under the line is a
// 12 % tint of the line colour and the last point carries a dot. It is an image whose label lists
// the values; with fewer than two points there is nothing to draw.
export function Sparkline({ values, label, className }: SparklineProps) {
  const points = sparklinePoints(values)
  const first = points[0]
  const last = points[points.length - 1]
  if (points.length < 2 || !first || !last) return null
  const line = pointList(points)
  return <svg className={className} viewBox={`0 0 ${SPARKLINE_VIEW.width} ${SPARKLINE_VIEW.height}`} role="img" aria-label={label}>
    <title>{label}</title>
    <polygon points={`${first.x},${SPARKLINE_VIEW.base} ${line} ${last.x},${SPARKLINE_VIEW.base}`} fill="currentColor" opacity=".12" />
    <polyline points={line} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="2.2" />
    <circle cx={last.x} cy={last.y} r="3.4" fill="currentColor" />
  </svg>
}
