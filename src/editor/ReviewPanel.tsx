import type { Editor } from '@tiptap/core'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import { useEffect, useState } from 'react'
import { createAbsolutePositionFromRelativePosition, createRelativePositionFromJSON, createRelativePositionFromTypeIndex } from 'yjs'
import type { Participant } from '../board-model'
import type { ReviewAnchor, ReviewCommand, ReviewThread } from './review-model'

export type ReviewAccess = {
  threads: ReviewThread[]
  participants: Participant[]
  error: string
  send: (command: ReviewCommand) => boolean
}

function captureAnchor(editor: Editor): ReviewAnchor | null {
  const { from, to } = editor.state.selection
  const quote = editor.state.doc.textBetween(from, to, ' ').trim().slice(0, 160)
  const sync = ySyncPluginKey.getState(editor.state)
  if (!quote || !sync) return null
  const start = absolutePositionToRelativePosition(from, sync.type, sync.binding.mapping)
  const resolvedStart = createAbsolutePositionFromRelativePosition(start, sync.doc)
  return {
    from: resolvedStart ? createRelativePositionFromTypeIndex(resolvedStart.type, resolvedStart.index, 0) : start,
    to: absolutePositionToRelativePosition(to, sync.type, sync.binding.mapping),
    quote,
  }
}

function resolveAnchor(editor: Editor, anchor: ReviewAnchor) {
  const sync = ySyncPluginKey.getState(editor.state)
  if (!sync) return null
  try {
    const from = relativePositionToAbsolutePosition(sync.doc, sync.type, createRelativePositionFromJSON(anchor.from), sync.binding.mapping)
    const to = relativePositionToAbsolutePosition(sync.doc, sync.type, createRelativePositionFromJSON(anchor.to), sync.binding.mapping)
    if (from === null || to === null || from >= to || to > editor.state.doc.content.size
        || !editor.state.doc.textBetween(from, to, ' ').trim()) return null
    return { from, to }
  } catch {
    return null
  }
}

function CommentForm({ people, label, onSend, onCancel }: {
  people: Participant[]; label: string; onSend: (text: string, mention: string) => boolean; onCancel?: () => void
}) {
  const [text, setText] = useState('')
  const [mention, setMention] = useState('')
  return <form onSubmit={event => {
    event.preventDefault()
    if (text.trim() && onSend(text, mention)) { setText(''); setMention('') }
  }}>
    <textarea aria-label={label} value={text} onChange={event => setText(event.target.value)} required maxLength={600} rows={2} />
    <label>Mention <select aria-label="Mention" value={mention} onChange={event => setMention(event.target.value)}>
      <option value="">No mention</option>
      {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
    </select></label>
    <button type="submit">{label}</button>
    {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
  </form>
}

export function ReviewPanel({ editor, review, editable }: { editor: Editor; review: ReviewAccess; editable: boolean }) {
  const [anchor, setAnchor] = useState<ReviewAnchor | null>(null)
  const [replyTo, setReplyTo] = useState('')
  const [hint, setHint] = useState('')
  const [, render] = useState(0)
  useEffect(() => {
    const refresh = () => render(value => value + 1)
    editor.on('update', refresh)
    return () => { editor.off('update', refresh) }
  }, [editor])
  return <section className="review-panel" aria-label="Comments">
    <h2>Comments</h2>
    {editable && <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => {
      const selection = captureAnchor(editor)
      setAnchor(selection)
      setHint(selection ? '' : 'Select some text to start a comment.')
    }}>Add comment</button>}
    {hint && <p role="status">{hint}</p>}
    {review.error && <p role="alert">{review.error}</p>}
    {editable && anchor && <CommentForm people={review.participants} label="Post comment" onCancel={() => setAnchor(null)}
      onSend={(text, mention) => {
        if (!review.send({ action: 'comment', anchor, text, mention })) return false
        setAnchor(null)
        return true
      }} />}
    {review.threads.map(thread => {
      const resolved = resolveAnchor(editor, thread.anchor)
      return <article className="review-thread" key={thread.id}>
        {resolved ? <button type="button" onClick={() => editor.chain().focus().setTextSelection(resolved).run()}>{thread.anchor.quote}</button>
          : <p>Detached comment · {thread.anchor.quote}</p>}
        <ul>{thread.messages.map((message, index) => <li key={index}>
          <strong>{message.author}</strong> {message.mention && <span className="comment-mention">@{message.mention.name}{message.mention.you ? ' (you)' : ''}</span>} {message.text}
        </li>)}</ul>
        {editable && (replyTo === thread.id ? <CommentForm people={review.participants} label="Post reply"
          onCancel={() => setReplyTo('')} onSend={(text, mention) => {
            if (!review.send({ action: 'reply', threadId: thread.id, text, mention })) return false
            setReplyTo('')
            return true
          }} /> : <button type="button" onClick={() => setReplyTo(thread.id)}>Reply</button>)}
      </article>
    })}
  </section>
}
