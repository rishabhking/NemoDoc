import { maxBoardObjects, maxStrokePoints, type BoardChange, type BoardMark, type BoardObject, type Point } from '../src/board-model'

const boardSizeLimit = 768 * 1024
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function coordinate(value: unknown): value is number {
  return numberIn(value, -10000, 10000)
}

function readMark(value: unknown): BoardMark | null {
  if (!record(value)) return null
  const { x, y, color, width, kind, points, w, h } = value
  if (!coordinate(x) || !coordinate(y) || typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color) || !numberIn(width, 1, 24)) return null
  if ((kind === 'rectangle' || kind === 'ellipse') && numberIn(w, 1, 960) && numberIn(h, 1, 640)) {
    return { kind, x, y, color, width, w, h }
  }
  if (kind !== 'pen' && kind !== 'pencil') return null
  if (!Array.isArray(points) || !points.length || points.length > maxStrokePoints) return null
  const cleanPoints: Point[] = []
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2 || !coordinate(point[0]) || !coordinate(point[1])) return null
    cleanPoints.push([point[0], point[1]])
  }
  return { kind, x, y, color, width, points: cleanPoints }
}

export function applyBoardCommand(board: Map<string, BoardObject>, command: unknown): BoardChange | { error: string } {
  if (!record(command)) return { error: 'Invalid whiteboard command.' }
  if (command.action === 'create') {
    const mark = readMark(command.mark)
    if (!mark) return { error: 'Invalid shape or stroke.' }
    if (board.size >= maxBoardObjects) return { error: 'The whiteboard has reached its object limit.' }
    const object = { ...mark, id: crypto.randomUUID() }
    // Whitelisted marks contain ASCII fields and finite numbers, so length is the byte count.
    if (JSON.stringify([...board.values(), object]).length > boardSizeLimit) {
      return { error: 'The whiteboard has reached its storage limit.' }
    }
    board.set(object.id, object)
    return { action: 'put', object }
  }

  if (command.action === 'erase-many') {
    if (!Array.isArray(command.ids) || !command.ids.length || command.ids.length > maxBoardObjects ||
        !command.ids.every(id => typeof id === 'string' && uuid.test(id))) {
      return { error: 'Invalid eraser swipe.' }
    }
    const ids = [...new Set<string>(command.ids)].filter(id => board.delete(id))
    return ids.length ? { action: 'erase-many', ids } : { error: 'Those objects have already been removed.' }
  }

  if (command.action !== 'move' && command.action !== 'erase') return { error: 'Invalid whiteboard command.' }
  if (typeof command.id !== 'string' || !uuid.test(command.id)) return { error: 'Invalid whiteboard object.' }
  const current = board.get(command.id)
  if (!current) return { error: 'That object has already been removed.' }

  if (command.action === 'erase') {
    board.delete(current.id)
    return { action: 'erase', id: current.id }
  }

  const x = 'x' in command ? command.x : current.x
  const y = 'y' in command ? command.y : current.y
  if (!coordinate(x) || !coordinate(y)) return { error: 'Invalid object position.' }
  const object = { ...current, x, y }
  board.set(current.id, object)
  return { action: 'put', object }
}
