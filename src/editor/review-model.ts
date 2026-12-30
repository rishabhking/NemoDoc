import type { RelativePosition } from 'yjs'

export type ReviewAnchor = { from: Partial<RelativePosition>; to: Partial<RelativePosition>; quote: string }
export type ReviewMessage = { author: string; text: string; mention?: { name: string; you: boolean } }
export type ReviewThread = { id: string; anchor: ReviewAnchor; messages: ReviewMessage[] }
export type ReviewCommand = { text: string; mention?: string } & (
  { action: 'comment'; anchor: ReviewAnchor } | { action: 'reply'; threadId: string }
)
