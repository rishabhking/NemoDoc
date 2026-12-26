import type { BoardObject, Point } from './board-model'

export const eraserRadius = 10

function distanceSquared([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax
  const dy = by - ay
  const length = dx * dx + dy * dy
  const t = length ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length)) : 0
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
}

function cross(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function touchesSegment(a: Point, b: Point, c: Point, d: Point, radius: number) {
  const intersects =
    cross(a, b, c) * cross(a, b, d) < 0 &&
    cross(c, d, a) * cross(c, d, b) < 0
  return intersects || Math.min(
    distanceSquared(a, c, d), distanceSquared(b, c, d),
    distanceSquared(c, a, b), distanceSquared(d, a, b),
  ) <= radius * radius
}

export function swipeTouches(object: BoardObject, start: Point, end: Point) {
  const { x, y, width } = object
  const reach = eraserRadius + width / 2
  if ('points' in object) {
    let previous: Point = [x + object.points[0][0], y + object.points[0][1]]
    for (const [dx, dy] of object.points) {
      const point: Point = [x + dx, y + dy]
      if (touchesSegment(start, end, previous, point, reach)) return true
      previous = point
    }
    return false
  }

  const { w, h } = object
  if (object.kind === 'ellipse') {
    const cx = x + w / 2
    const cy = y + h / 2
    const normalize = ([px, py]: Point): Point => [(px - cx) / (w / 2 + reach), (py - cy) / (h / 2 + reach)]
    return distanceSquared([0, 0], normalize(start), normalize(end)) <= 1
  }

  const inside = ([px, py]: Point) => px >= x && px <= x + w && py >= y && py <= y + h
  if (inside(start) || inside(end)) return true
  const corners: Point[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
  return corners.some((corner, index) => touchesSegment(start, end, corner, corners[(index + 1) % 4], reach))
}
