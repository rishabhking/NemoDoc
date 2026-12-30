import type { Node as DocumentNode } from '@tiptap/pm/model'
import { TableMap } from '@tiptap/pm/tables'
import type { EditorView } from '@tiptap/pm/view'

type Kind = 'block' | 'line' | 'row'
type Segment = { position: number; top: number; bottom: number; kind: Kind; columns?: number }
export type PageSpacer = Pick<Segment, 'position' | 'kind' | 'columns'> & { height: number }

function textLines(view: EditorView, element: HTMLElement, origin: number, block: Segment) {
  const document = element.ownerDocument
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node instanceof HTMLElement && (node.classList.contains('page-spacer') || node.classList.contains('peer-text-caret'))) return NodeFilter.FILTER_REJECT
      if (node instanceof Text && node.length) return NodeFilter.FILTER_ACCEPT
      if (node instanceof HTMLBRElement && !node.classList.contains('ProseMirror-trailingBreak')) return NodeFilter.FILTER_ACCEPT
      return NodeFilter.FILTER_SKIP
    },
  })
  const range = document.createRange()
  const lines: Segment[] = []
  function add(rect: DOMRect, position: number) {
    if (!rect.height) return
    const top = rect.top - origin
    const bottom = rect.bottom - origin
    const previous = lines.at(-1)
    if (previous && Math.min(previous.bottom, bottom) - Math.max(previous.top, top)
      > Math.min(previous.bottom - previous.top, rect.height) / 2) {
      previous.top = Math.min(previous.top, top)
      previous.bottom = Math.max(previous.bottom, bottom)
      return
    }
    lines.push({ position, top, bottom, kind: 'line' })
  }

  for (let item = walker.nextNode(); item; item = walker.nextNode()) {
    if (item instanceof HTMLBRElement) {
      // A hard break ends its current line. The next text fragment supplies the next line start.
      const rect = item.getBoundingClientRect()
      add(rect, view.posAtDOM(item, 0))
      continue
    }
    if (!(item instanceof Text)) continue
    range.selectNodeContents(item)
    const rects = Array.from(range.getClientRects())
    let offset = 0
    for (const rect of rects) {
      if (!rect.height) continue
      // A DOM text node can wrap across many lines. Find this line's first character
      // without measuring every character in the paragraph.
      let low = offset
      let high = item.length - 1
      while (low < high) {
        const middle = (low + high) >>> 1
        range.setStart(item, middle)
        range.setEnd(item, middle + 1)
        if (range.getBoundingClientRect().top < rect.top - 0.5) low = middle + 1
        else high = middle
      }
      add(rect, view.posAtDOM(item, low))
      offset = low
    }
  }
  if (lines.length < 2) return [block]
  // Use the line boxes' shared boundary so their spacing is included in the page height.
  for (let index = 1; index < lines.length; index++) {
    const previous = lines[index - 1]
    const line = lines[index]
    const boundary = (previous.bottom + line.top) / 2
    previous.bottom = boundary
    line.top = boundary
  }
  lines[0] = { ...block, bottom: lines[0].bottom }
  lines[lines.length - 1].bottom = block.bottom
  return lines
}

function tableRows(view: EditorView, table: DocumentNode, origin: number, block: Segment) {
  const columns = TableMap.get(table).width
  const groups: Segment[] = []
  let spanUntil = 0
  table.forEach((row, offset, index) => {
    const position = block.position + 1 + offset
    const element = view.nodeDOM(position)
    if (!(element instanceof HTMLTableRowElement)) return
    const rect = element.getBoundingClientRect()
    if (!groups.length || index >= spanUntil) {
      groups.push({ position, top: rect.top - origin, bottom: rect.bottom - origin, kind: 'row', columns })
    } else {
      groups[groups.length - 1].bottom = rect.bottom - origin
    }
    // A spacer cannot go through a rowspan. Keep rows joined by merged cells together.
    row.forEach(cell => { spanUntil = Math.max(spanUntil, index + Math.max(1, Number(cell.attrs.rowspan) || 1)) })
  })
  if (groups.length < 2) return [block]
  groups[0].top = block.top
  groups[groups.length - 1].bottom = block.bottom
  return groups
}

export function measurePages(view: EditorView, sheet: number, gap: number) {
  const surface = view.dom
  const origin = surface.getBoundingClientRect().top
  const styles = getComputedStyle(surface)
  const topMargin = parseFloat(styles.paddingTop)
  const bottomMargin = parseFloat(styles.paddingBottom)
  const breaks: PageSpacer[] = []
  let added = 0
  let pageEnd = sheet
  let used = false
  let lastBottom = topMargin

  function place(segment: Segment, manual = false) {
    const top = segment.top + added
    if (manual || (used && segment.bottom + added > pageEnd - bottomMargin + 1)) {
      const nextPage = Math.max(pageEnd, lastBottom + bottomMargin) + gap
      const height = Math.max(gap, nextPage + topMargin - top)
      breaks.push({ position: segment.position, kind: segment.kind, columns: segment.columns, height: Math.round(height * 10) / 10 })
      added += height
      pageEnd = nextPage + sheet
      used = false
    }
    if (!manual) {
      lastBottom = segment.bottom + added
      used = true
    }
  }

  view.state.doc.forEach((node, position) => {
    const element = view.nodeDOM(position)
    if (!(element instanceof HTMLElement)) return
    const rect = element.getBoundingClientRect()
    const block: Segment = { position, top: rect.top - origin, bottom: rect.bottom - origin, kind: 'block' }
    if (node.type.name === 'pageBreak') {
      place(block, true)
      return
    }
    if (block.bottom + added > pageEnd - bottomMargin + 1) {
      if (node.type.name === 'table') {
        for (const group of tableRows(view, node, origin, block)) place(group)
        return
      }
      if (node.isTextblock && node.type.name !== 'codeBlock' && !element.querySelector('img')) {
        for (const line of textLines(view, element, origin, block)) place(line)
        return
      }
    }
    place(block)
  })
  return { breaks, height: Math.ceil(Math.max(pageEnd, lastBottom + bottomMargin)) }
}
