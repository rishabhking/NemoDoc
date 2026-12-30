import { maxBoardCoordinate, maxBoardDimension, maxBoardObjects, maxStrokePoints, reorderObject, type BoardChange, type BoardMark, type BoardObject, type Point } from '../src/board-model'
import { resizeMark } from '../src/board-geometry'

const boardSizeLimit = 768 * 1024
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const encoder = new TextEncoder()
const bytesOf = (object: BoardObject) => encoder.encode(JSON.stringify(object)).byteLength + 1

export function boardObjects(objects: BoardObject[] = []) {
  return { objects: new Map(objects.map(object => [object.id, object])), bytes: objects.reduce((size, object) => size + bytesOf(object), 2) }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function numberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}
const coordinate = (value: unknown): value is number => numberIn(value, -maxBoardCoordinate, maxBoardCoordinate)
const colorCode = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const dimension = (value: unknown): value is number => numberIn(value, 1, maxBoardDimension)

function readMark(value: unknown): BoardMark | null {
  if (!record(value)) return null
  const { x, y, color, width, opacity, fill, kind, points, w, h, dx, dy, text } = value
  if (!coordinate(x) || !coordinate(y) || !colorCode(color) || !numberIn(width, 1, 24)) return null
  if (opacity !== undefined && !numberIn(opacity, 0.1, 1)) return null
  if (fill !== undefined && fill !== 'none' && !colorCode(fill)) return null
  const base = { x, y, color, width, opacity }
  if ((kind === 'rectangle' || kind === 'ellipse' || kind === 'triangle') && dimension(w) && dimension(h)) {
    return { ...base, kind, w, h, fill }
  }
  if (kind === 'text' && dimension(w) && dimension(h) && typeof text === 'string' && text.trim() && text.length <= 120 && !/[\r\n]/.test(text)) {
    return { ...base, kind, w, h, text: text.trim() }
  }
  if ((kind === 'line' || kind === 'arrow') && coordinate(dx) && coordinate(dy) && Math.hypot(dx, dy) >= 1) {
    return { ...base, kind, dx, dy }
  }
  if (kind !== 'pen' && kind !== 'pencil') return null
  if (!Array.isArray(points) || !points.length || points.length > maxStrokePoints) return null
  const cleanPoints: Point[] = []
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2 || !coordinate(point[0]) || !coordinate(point[1])) return null
    cleanPoints.push([point[0], point[1]])
  }
  return { ...base, kind, points: cleanPoints }
}

export function applyBoardCommand(state: ReturnType<typeof boardObjects>, command: unknown, objectCount: number): BoardChange | { error: string } {
  if (!record(command)) return { error: 'Invalid whiteboard command.' }
  const board = state.objects
  function put(mark: BoardMark, existing?: BoardObject): BoardChange | { error: string } {
    if (!existing && objectCount >= maxBoardObjects) return { error: 'This document has reached its board object limit.' }
    const object = { ...mark, id: existing?.id ?? crypto.randomUUID() }
    const nextSize = state.bytes + bytesOf(object) - (existing ? bytesOf(existing) : 0)
    if (nextSize > boardSizeLimit) return { error: 'This board has reached its storage limit.' }
    board.set(object.id, object)
    state.bytes = nextSize
    return { action: 'put', object }
  }
  function erase(id: string) {
    const object = board.get(id)
    if (!object) return false
    state.bytes -= bytesOf(object)
    return board.delete(id)
  }

  if (command.action === 'create') {
    const mark = readMark(command.mark)
    return mark ? put(mark) : { error: 'Invalid shape or stroke.' }
  }
  if (command.action === 'erase-many') {
    if (!Array.isArray(command.ids) || !command.ids.length || command.ids.length > maxBoardObjects ||
        !command.ids.every(id => typeof id === 'string' && uuid.test(id))) return { error: 'Invalid eraser swipe.' }
    const ids = [...new Set<string>(command.ids)].filter(erase)
    return ids.length ? { action: 'erase-many', ids } : { error: 'Those objects have already been removed.' }
  }
  if (typeof command.id !== 'string' || !uuid.test(command.id)) return { error: 'Invalid whiteboard object.' }
  const current = board.get(command.id)
  if (!current) return { error: 'That object has already been removed.' }
  if (command.action === 'erase') {
    erase(current.id)
    return { action: 'erase', id: current.id }
  }
  if (command.action === 'duplicate') {
    const x = Math.min(maxBoardCoordinate, current.x + 16)
    const y = Math.min(maxBoardCoordinate, current.y + 16)
    return put({ ...current, x, y })
  }
  if (command.action === 'reorder' && (command.direction === 'forward' || command.direction === 'backward')) {
    const objects = [...board.values()]
    const ordered = reorderObject(objects, current.id, command.direction)
    if (ordered !== objects) {
      board.clear()
      for (const object of ordered) board.set(object.id, object)
    }
    return { action: 'reorder', id: current.id, direction: command.direction }
  }

  let candidate: unknown
  if (command.action === 'move') {
    candidate = { ...current, x: command.x === undefined ? current.x : command.x, y: command.y === undefined ? current.y : command.y }
  } else if (command.action === 'resize' && dimension(command.w) && dimension(command.h)) {
    candidate = resizeMark(current, command.w, command.h)
  } else if (command.action === 'style' && record(command.style)) {
    const { color, width, opacity, fill, text } = command.style
    candidate = { ...current, color: color ?? current.color, width: width ?? current.width,
      opacity: opacity ?? current.opacity, fill: fill ?? current.fill,
      ...(current.kind === 'text' ? { text: text ?? current.text } : {}) }
  }
  const mark = readMark(candidate)
  return mark ? put(mark, current) : { error: 'Invalid whiteboard edit.' }
}
