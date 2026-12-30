export const firstBoardId = 'board-1'
export const maxBoards = 3
export const boardWidth = 960
export const boardHeight = 640
export const maxBoardCoordinate = 1_000_000
export const maxBoardDimension = 10_000
export const maxStrokePoints = 384
export const maxBoardObjects = 2000

export type Point = [number, number]
export type StrokeKind = 'pen' | 'pencil'
export type ShapeKind = 'rectangle' | 'ellipse' | 'triangle'
export type BoardStyle = { color: string; width: number; opacity?: number; fill?: string }
export type BoardMark = { x: number; y: number } & BoardStyle & (
  | { kind: StrokeKind; points: Point[] }
  | { kind: ShapeKind; w: number; h: number }
  | { kind: 'line' | 'arrow'; dx: number; dy: number }
  | { kind: 'text'; w: number; h: number; text: string }
)
export type BoardObject = BoardMark & { id: string }
export type BoardDirection = 'forward' | 'backward'
export type BoardCommand =
  | { action: 'create'; mark: BoardMark }
  | { action: 'move'; id: string; x?: number; y?: number }
  | { action: 'style'; id: string; style: Partial<BoardStyle> & { text?: string } }
  | { action: 'resize'; id: string; w: number; h: number }
  | { action: 'duplicate'; id: string }
  | { action: 'reorder'; id: string; direction: BoardDirection }
  | { action: 'erase'; id: string }
  | { action: 'erase-many'; ids: string[] }
export type Board = { id: string; name: string; objects: BoardObject[] }
export type BoardEdit = BoardCommand | { action: 'create-board'; name: string }
export type PendingBoardEdit = { sequence: number; command: BoardCommand; boardId: string }
export type BoardChange =
  | { action: 'put'; object: BoardObject }
  | { action: 'reorder'; id: string; direction: BoardDirection }
  | { action: 'erase'; id: string }
  | { action: 'erase-many'; ids: string[] }
export type Participant = { id: string; name: string; editing: boolean }

export function reorderObject(objects: BoardObject[], id: string, direction: BoardDirection) {
  const from = objects.findIndex(object => object.id === id)
  const to = from + (direction === 'forward' ? 1 : -1)
  if (from < 0 || to < 0 || to >= objects.length) return objects
  const ordered = [...objects]
  ordered[to] = objects[from]
  ordered[from] = objects[to]
  return ordered
}

export function applyBoardChange(objects: BoardObject[], change: BoardChange): BoardObject[] {
  if (change.action === 'reorder') return reorderObject(objects, change.id, change.direction)
  if (change.action === 'erase') return objects.filter(object => object.id !== change.id)
  if (change.action === 'erase-many') {
    const erased = new Set(change.ids)
    return objects.filter(object => !erased.has(object.id))
  }
  return objects.some(object => object.id === change.object.id)
    ? objects.map(object => object.id === change.object.id ? change.object : object)
    : [...objects, change.object]
}
