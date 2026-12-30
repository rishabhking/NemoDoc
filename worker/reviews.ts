import type { RelativePosition } from 'yjs'
import type { ReviewThread } from '../src/editor/review-model'
import type { Actor } from './identity'

type Message = { author: string; text: string; mention?: { id: string; name: string } }
export type StoredThread = Omit<ReviewThread, 'messages'> & { messages: Message[] }

export function relative(value: unknown): value is RelativePosition {
  if (!value || typeof value !== 'object') return false
  const position = value as Record<string, unknown>
  const identifier = (id: unknown) => {
    if (!id || typeof id !== 'object') return false
    const { client, clock } = id as Record<string, unknown>
    return Number.isSafeInteger(client) && Number.isSafeInteger(clock)
  }
  return (identifier(position.type) || position.tname === 'content')
    && (position.item == null || identifier(position.item))
    && (position.assoc === undefined || Number.isSafeInteger(position.assoc))
}

export function applyReview(threads: Map<string, StoredThread>, input: unknown, actor: Actor, findMention: (connection: string) => Actor | undefined) {
  if (!input || typeof input !== 'object') return { error: 'Invalid review command.' }
  const command = input as Record<string, unknown>
  if (typeof command.text !== 'string' || !command.text.trim() || command.text.length > 600) {
    return { error: 'Enter a comment of up to 600 characters.' }
  }
  const message: Message = { author: actor.name, text: command.text.trim() }
  if (typeof command.mention === 'string' && command.mention) {
    const person = findMention(command.mention)
    if (!person) return { error: 'That participant has left the room.' }
    message.mention = { id: person.id, name: person.name }
  }
  if (command.action === 'comment') {
    const anchor = command.anchor as StoredThread['anchor'] | undefined
    if (!relative(anchor?.from) || !relative(anchor?.to) || typeof anchor?.quote !== 'string' || !anchor.quote.trim() || anchor.quote.length > 160) {
      return { error: 'Select the text you want to comment on.' }
    }
    if (threads.size >= 80) return { error: 'This document has reached its comment limit.' }
    const thread: StoredThread = { id: crypto.randomUUID(), anchor, messages: [message] }
    threads.set(thread.id, thread)
    return { thread }
  }
  if (command.action !== 'reply' || typeof command.threadId !== 'string') return { error: 'Invalid review command.' }
  const existing = threads.get(command.threadId)
  if (!existing || existing.messages.length >= 13) return { error: 'The thread is unavailable or has reached its reply limit.' }
  const thread = { ...existing, messages: [...existing.messages, message] }
  threads.set(thread.id, thread)
  return { thread }
}

export function reviewFor(thread: StoredThread, actor: Actor): ReviewThread {
  return {
    id: thread.id,
    anchor: thread.anchor,
    messages: thread.messages.map(({ author, text, mention }) => ({
      author, text, mention: mention && { name: mention.name, you: mention.id === actor.id },
    })),
  }
}
