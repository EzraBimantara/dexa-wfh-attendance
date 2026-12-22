import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { pointList, sparklinePoints, SPARKLINE_VIEW } from '../src/components/ui/sparkline-model'

describe('sparklinePoints (reference 10 #stats .spark geometry)', () => {
  it('maps seven working days 14 units apart from x=4 to x=88, highest at y=7 and lowest at y=34', () => {
    const points = sparklinePoints([10, 12, 9, 14, 11, 13, 12])
    assert.deepEqual(points.map(point => point.x), [4, 18, 32, 46, 60, 74, 88])
    assert.equal(points[3]?.y, SPARKLINE_VIEW.top)
    assert.equal(points[2]?.y, SPARKLINE_VIEW.bottom)
    // 10 of the 9…14 range: 34 - 27 * (1 / 5)
    assert.equal(points[0]?.y, 28.6)
  })

  it('spreads fewer points across the same width and keeps the end dot at x=88', () => {
    const points = sparklinePoints([3, 5, 4])
    assert.deepEqual(points.map(point => point.x), [4, 46, 88])
    assert.equal(points.at(-1)?.x, SPARKLINE_VIEW.right)
  })

  it('lays a flat series on the bottom line instead of dividing by zero', () => {
    const points = sparklinePoints([6, 6, 6, 6])
    assert.ok(points.every(point => point.y === SPARKLINE_VIEW.bottom))
  })

  it('returns nothing for an empty series and one point at the right edge for a single day', () => {
    assert.deepEqual(sparklinePoints([]), [])
    assert.deepEqual(sparklinePoints([7]), [{ x: SPARKLINE_VIEW.right, y: SPARKLINE_VIEW.bottom }])
  })

  it('serialises points for the polyline and polygon attributes', () => {
    assert.equal(pointList(sparklinePoints([1, 2])), '4,34 88,7')
  })
})
