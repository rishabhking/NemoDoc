import type { RelativePosition } from 'yjs'
import type { Point } from './board-model'

export type TextPosition = { from: Partial<RelativePosition>; to: Partial<RelativePosition> }
export type PresenceScope = { text: boolean; boardId?: string }
export type Activity =
  | { surface: 'text'; position: TextPosition }
  | { surface: 'board'; boardId: string; point: Point; tool: string }
export type PeerActivity = { id: string; name: string; activity: Activity; expires: number }

export function activityInScope(activity: Activity, scope: PresenceScope) {
  return activity.surface === 'text' ? scope.text : activity.boardId === scope.boardId
}
