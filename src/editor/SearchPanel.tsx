import type { Editor } from '@tiptap/core'
import type { Node as DocumentNode } from '@tiptap/pm/model'
import { useState } from 'react'

function searchMatches(document: DocumentNode, query: string) {
  const matches: { from: number; to: number }[] = []
  if (!query) return matches
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  document.descendants((node, position) => {
    if (!node.isTextblock) return
    let buffer = ''
    let start = 0
    function collect() {
      for (const match of buffer.matchAll(pattern)) {
        const from = position + 1 + start + match.index
        matches.push({ from, to: from + match[0].length })
      }
      buffer = ''
    }
    node.forEach((child, offset) => {
      if (child.isText) {
        if (!buffer) start = offset
        buffer += child.text
      } else collect()
    })
    collect()
    return false
  })
  return matches
}

export function SearchPanel({ editor, editable }: { editor: Editor; editable: boolean }) {
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [status, setStatus] = useState('')
  function find() {
    const matches = searchMatches(editor.state.doc, query)
    const next = matches.find(match => match.from >= editor.state.selection.to) ?? matches[0]
    if (next) editor.chain().focus().setTextSelection(next).scrollIntoView().run()
    setStatus(matches.length ? `Match ${matches.indexOf(next) + 1} of ${matches.length}` : 'No matches')
  }
  return <form className="toolbar editor-search" onSubmit={event => { event.preventDefault(); find() }}>
    <input aria-label="Find text" placeholder="Find text" value={query} onChange={event => { setQuery(event.target.value); setStatus('') }} maxLength={150} />
    <button type="submit" disabled={!query}>Find next</button>
    {editable && <>
      <input aria-label="Replace with" placeholder="Replace with" value={replacement} onChange={event => setReplacement(event.target.value)} maxLength={300} />
      <button type="button" disabled={!query} onClick={() => {
        const match = searchMatches(editor.state.doc, query).find(item => item.from === editor.state.selection.from && item.to === editor.state.selection.to)
        if (!match) { find(); return }
        editor.view.dispatch(editor.state.tr.insertText(replacement, match.from, match.to))
        setStatus('Replaced one match')
      }}>Replace</button>
      <button type="button" disabled={!query} onClick={() => {
        const matches = searchMatches(editor.state.doc, query)
        if (matches.length) {
          const transaction = editor.state.tr
          for (const { from, to } of matches.reverse()) transaction.insertText(replacement, from, to)
          editor.view.dispatch(transaction)
        }
        setStatus(`Replaced ${matches.length} matches`)
      }}>Replace all</button>
    </>}
    {status && <span role="status">{status}</span>}
  </form>
}
