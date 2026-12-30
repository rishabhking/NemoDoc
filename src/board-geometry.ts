import type { BoardMark, Point } from './board-model'

export type Bounds = { x: number; y: number; w: number; h: number }

export function markBounds(mark: BoardMark): Bounds {
  const { x, y } = mark
  if ('w' in mark) return { x, y, w: mark.w, h: mark.h }
  const points: Point[] = 'points' in mark ? mark.points : [[0, 0], [mark.dx, mark.dy]]
  const xs = points.map(point => point[0])
  const ys = points.map(point => point[1])
  return { x: x + Math.min(...xs), y: y + Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
}

export function resizeMark(mark: BoardMark, w: number, h: number): BoardMark {
  if ('w' in mark) return { ...mark, w, h }
  const bounds = markBounds(mark)
  const sx = w / Math.max(1, bounds.w)
  const sy = h / Math.max(1, bounds.h)
  const round = (value: number) => Math.round(value * 10) / 10
  const x = round(bounds.x + (mark.x - bounds.x) * sx)
  const y = round(bounds.y + (mark.y - bounds.y) * sy)
  return 'points' in mark
    ? { ...mark, x, y, points: mark.points.map(([px, py]) => [round(px * sx), round(py * sy)]) }
    : { ...mark, x, y, dx: round(mark.dx * sx), dy: round(mark.dy * sy) }
}

export function drawingBounds(marks: BoardMark[]): Bounds | null {
  if (!marks.length) return null
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const mark of marks) {
    const bounds = markBounds(mark)
    const padding = (mark.kind === 'arrow' ? Math.max(10, mark.width * 3) : mark.width) + 5
    left = Math.min(left, bounds.x - padding)
    top = Math.min(top, bounds.y - padding)
    right = Math.max(right, bounds.x + bounds.w + padding)
    bottom = Math.max(bottom, bounds.y + bounds.h + padding)
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}

type Artwork = { tag: 'rect' | 'ellipse' | 'polygon' | 'polyline' | 'circle' | 'g' | 'text'; attrs: Record<string, string | number>; children?: Artwork[]; text?: string }
const coordinatePairs = (points: Point[]) => points.map(point => point.join(',')).join(' ')

export function artwork(mark: BoardMark, withHitTarget = false): Artwork {
  const { x, y, color: stroke, width, kind } = mark
  const opacity = mark.opacity ?? (kind === 'pencil' ? 0.48 : 1)
  const style = { stroke, strokeWidth: width, opacity }
  if ('w' in mark) {
    const { w, h } = mark
    if (kind === 'text') return { tag: 'text', attrs: { x, y: y + h * 0.78, fontSize: h, fontFamily: 'system-ui, sans-serif', fill: stroke, opacity, textLength: w, lengthAdjust: 'spacingAndGlyphs' }, text: mark.text }
    const paint = { ...style, fill: mark.fill && mark.fill !== 'none' ? mark.fill : withHitTarget ? 'transparent' : 'none' }
    if (kind === 'rectangle') return { tag: 'rect', attrs: { x, y, width: w, height: h, ...paint } }
    if (kind === 'ellipse') return { tag: 'ellipse', attrs: { cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2, ...paint } }
    return { tag: 'polygon', attrs: { points: coordinatePairs([[x + w / 2, y], [x + w, y + h], [x, y + h]]), ...paint } }
  }
  if ('points' in mark && mark.points.length === 1) {
    return { tag: 'g', attrs: { transform: `translate(${x} ${y})` }, children: [
      ...(withHitTarget ? [{ tag: 'circle' as const, attrs: { r: width / 2 + 4, fill: 'transparent' } }] : []),
      { tag: 'circle', attrs: { r: width / 2, fill: stroke, opacity } },
    ] }
  }
  const points: Point[] = 'points' in mark ? mark.points : [[0, 0], [mark.dx, mark.dy]]
  const children: Artwork[] = []
  const line = { points: coordinatePairs(points), fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' }
  if (withHitTarget) children.push({ tag: 'polyline', attrs: { ...line, stroke: 'transparent', strokeWidth: width + 8 } })
  children.push({ tag: 'polyline', attrs: { ...line, ...style } })
  if (kind === 'arrow' && 'dx' in mark) {
    const angle = Math.atan2(mark.dy, mark.dx)
    const size = Math.min(Math.max(10, width * 3), Math.hypot(mark.dx, mark.dy) / 2)
    const wing = (delta: number): Point => [mark.dx - Math.cos(angle + delta) * size, mark.dy - Math.sin(angle + delta) * size]
    children.push({ tag: 'polyline', attrs: { ...line, ...style, points: coordinatePairs([wing(-0.55), [mark.dx, mark.dy], wing(0.55)]) } })
  }
  return { tag: 'g', attrs: { transform: `translate(${x} ${y})` }, children }
}
