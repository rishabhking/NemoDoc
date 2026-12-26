export type Point = [x: number, y: number]
export type StrokeKind = 'pen' | 'pencil'
export type ShapeKind = 'rectangle' | 'ellipse'
export type BoardMark = { x: number; y: number; color: string; width: number } & (
  | { kind: StrokeKind; points: Point[] }
  | { kind: ShapeKind; w: number; h: number }
)
export type BoardObject = BoardMark & { id: string }
export type BoardCommand =
  | { action: 'create'; mark: BoardMark }
  | { action: 'move'; id: string; x?: number; y?: number }
  | { action: 'erase'; id: string }
  | { action: 'erase-many'; ids: string[] }
export type PendingBoardEdit = { sequence: number; command: BoardCommand }
export type BoardChange =
  | { action: 'put'; object: BoardObject }
  | { action: 'erase'; id: string }
  | { action: 'erase-many'; ids: string[] }
export type Participant = { id: string; name: string; editing: boolean }

export const boardWidth = 960
export const boardHeight = 640
export const maxStrokePoints = 384
export const maxBoardObjects = 2000
