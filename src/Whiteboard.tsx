import { createElement, memo, useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { downloadBoard } from './board-export'
import { artwork, drawingBounds, markBounds, resizeMark, type Bounds } from './board-geometry'
import { eraserRadius, swipeTouches } from './board-hit'
import { applyBoardChange, boardHeight, boardWidth, maxBoardCoordinate, maxBoardDimension, maxStrokePoints, type BoardCommand, type BoardMark, type BoardObject, type BoardStyle, type PendingBoardEdit, type Point } from './board-model'

const tools = ['Select', 'Pan', 'Pencil', 'Pen', 'Rectangle', 'Ellipse', 'Line', 'Arrow', 'Triangle', 'Text label', 'Eraser', 'Swipe eraser'] as const
type Tool = typeof tools[number]
type DrawingGesture = { pointerId: number; start: Point; draft: BoardMark; latest: BoardMark; objectId?: string; resize?: boolean }
type SwipeGesture = { pointerId: number; last: Point; erased: Set<string> }
type PanGesture = { pointerId: number; screen: Point; viewport: Bounds; inverse: DOMMatrix }
type Gesture = DrawingGesture | SwipeGesture | PanGesture
export type BoardPointer = { point: Point; tool: string }
type PeerPointer = BoardPointer & { id: string; name: string }

const colorKey = 'nemodoc-whiteboard-color'
const home: Bounds = { x: 0, y: 0, w: boardWidth, h: boardHeight }
const clamp = (value: number) => Math.max(-maxBoardCoordinate, Math.min(maxBoardCoordinate, value))
const dimension = (value: number) => Math.max(2, Math.min(maxBoardDimension, value))

function savedColor() {
  try {
    const color = localStorage.getItem(colorKey)
    if (color && /^#[0-9a-f]{6}$/i.test(color)) return color
  } catch {
    // Drawing remains available when browser storage is blocked.
  }
  return '#14584c'
}

function visibleObjects(objects: BoardObject[], pending: PendingBoardEdit[]) {
  let visible = objects
  for (const { sequence, command } of pending) {
    const id = 'pending-' + sequence
    if (command.action === 'create') {
      visible = [...visible, { ...command.mark, id }]
    } else if (command.action === 'erase' || command.action === 'erase-many' || command.action === 'reorder') {
      visible = applyBoardChange(visible, command)
    } else {
      const object = visible.find(item => item.id === command.id)
      if (!object) continue
      if (command.action === 'duplicate') visible = [...visible, { ...object, id, x: clamp(object.x + 16), y: clamp(object.y + 16) }]
      if (command.action === 'move') visible = applyBoardChange(visible, { action: 'put', object: { ...object, x: command.x ?? object.x, y: command.y ?? object.y } })
      if (command.action === 'style') visible = applyBoardChange(visible, { action: 'put', object: { ...object, ...command.style } })
      if (command.action === 'resize') visible = applyBoardChange(visible, { action: 'put', object: { ...resizeMark(object, command.w, command.h), id: object.id } })
    }
  }
  return visible
}

function shapeElement(shape: ReturnType<typeof artwork>, key?: number): React.ReactElement {
  return createElement(shape.tag, { ...shape.attrs, key }, shape.text ?? shape.children?.map(shapeElement))
}
const Shape = memo(function Shape({ mark }: { mark: BoardMark }) {
  return shapeElement(artwork(mark, true))
})

function boardPoints(event: PointerEvent<SVGSVGElement>, coalesced: boolean): Point[] {
  const matrix = event.currentTarget.getScreenCTM()
  if (!matrix) return []
  const inverse = matrix.inverse()
  const samples = coalesced ? (event.nativeEvent.getCoalescedEvents?.() ?? []) : []
  return [...samples, event.nativeEvent].map(sample => {
    const point = new DOMPoint(sample.clientX, sample.clientY).matrixTransform(inverse)
    return [Math.round(clamp(point.x)), Math.round(clamp(point.y))]
  })
}

function extend(gesture: DrawingGesture, [x, y]: Point): BoardMark {
  const [startX, startY] = gesture.start
  const { draft } = gesture
  if (gesture.resize) {
    const bounds = markBounds(draft)
    return resizeMark(draft, dimension(bounds.w + x - startX), dimension(bounds.h + y - startY))
  }
  if (gesture.objectId) return { ...draft, x: clamp(draft.x + x - startX), y: clamp(draft.y + y - startY) }
  const latest = gesture.latest
  if ('points' in latest) {
    const point: Point = [clamp(x - startX), clamp(y - startY)]
    const previous = latest.points.at(-1)!
    if (Math.hypot(point[0] - previous[0], point[1] - previous[1]) < 2) return latest
    const points = latest.points.length < maxStrokePoints ? latest.points : latest.points.filter((_, index) => index % 2 === 0)
    return { ...latest, points: [...points, point] }
  }
  if ('dx' in latest) return { ...latest, dx: clamp(x - startX), dy: clamp(y - startY) }
  const w = Math.abs(x - startX)
  const h = Math.abs(y - startY)
  if (Math.max(w, h) < 2) return gesture.latest
  return { ...latest, x: Math.min(startX, x), y: Math.min(startY, y), w: dimension(w), h: dimension(h) }
}

export function Whiteboard({ name, objects, pending, editable, onCommand, onPointer, peers = [] }: {
  name: string; objects: BoardObject[]; pending: PendingBoardEdit[]; editable: boolean
  onCommand: (command: BoardCommand) => void
  onPointer?: (pointer: BoardPointer | null) => void
  peers?: PeerPointer[]
}) {
  const [tool, setTool] = useState<Tool>('Pen')
  const [color, setColor] = useState(savedColor)
  const [width, setWidth] = useState(4)
  const [opacity, setOpacity] = useState<number>()
  const [fill, setFill] = useState('none')
  const [fillColor, setFillColor] = useState('#cce7dc')
  const [label, setLabel] = useState('')
  const [selected, setSelected] = useState('')
  const [viewport, setViewport] = useState(home)
  const [grid, setGrid] = useState('dots')
  const [exporting, setExporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<{ mark: BoardMark; objectId?: string } | null>(null)
  const [swipe, setSwipe] = useState<{ point: Point; erased: Set<string> } | null>(null)
  const active = useRef<Gesture | null>(null)
  const canvas = useRef<SVGSVGElement>(null)
  const patternId = useId()
  const visible = useMemo(() => visibleObjects(objects, pending), [objects, pending])
  const object = editable && tool === 'Select' ? visible.find(item => item.id === selected) : undefined
  const activePreview = editable && preview && (!preview.objectId || visible.some(item => item.id === preview.objectId)) ? preview : null
  const selection = object && markBounds(activePreview?.mark ?? object)
  const viewScale = viewport.w / boardWidth

  function updateStyle(style: Partial<BoardStyle> & { text?: string }) {
    if (object) onCommand({ action: 'style', id: object.id, style })
  }

  function zoom(factor: number, point?: Point) {
    setViewport(previous => {
      const scale = Math.max(0.15, Math.min(maxBoardCoordinate * 3 / boardHeight, previous.w / boardWidth * factor))
      const w = boardWidth * scale
      const h = boardHeight * scale
      const [x, y] = point ?? [previous.x + previous.w / 2, previous.y + previous.h / 2]
      return { x: x - (x - previous.x) * w / previous.w, y: y - (y - previous.y) * h / previous.h, w, h }
    })
  }
  function fit() {
    const bounds = drawingBounds(objects)
    if (!bounds) return setViewport(home)
    const scale = Math.max(0.2, bounds.w / boardWidth, bounds.h / boardHeight) * 1.12
    const w = boardWidth * scale, h = boardHeight * scale
    setViewport({ x: bounds.x + (bounds.w - w) / 2, y: bounds.y + (bounds.h - h) / 2, w, h })
  }

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      const transform = element.getScreenCTM()?.inverse()
      if (!transform) return
      event.preventDefault()
      const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform)
      zoom(event.deltaY < 0 ? 0.85 : 1.18, [x, y])
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  function start(event: PointerEvent<SVGSVGElement>) {
    if ((event.button !== 0 && event.button !== 1) || active.current) return
    const [point] = boardPoints(event, false)
    if (!point) return
    if (!editable || tool === 'Pan' || event.button === 1) {
      const inverse = event.currentTarget.getScreenCTM()?.inverse()
      if (!inverse) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      active.current = { pointerId: event.pointerId, screen: [event.clientX, event.clientY], viewport, inverse }
      return
    }
    const [x, y] = point
    const target = event.target as Element
    const hit = target.closest('[data-board-object]')?.getAttribute('data-board-object')
    const resize = target.hasAttribute('data-resize-handle')
    const current = visible.find(item => item.id === (resize ? selected : hit))

    if (tool === 'Eraser') {
      if (current) onCommand({ action: 'erase', id: current.id })
      return
    }
    if (tool === 'Swipe eraser') {
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      const gesture: SwipeGesture = { pointerId: event.pointerId, last: point, erased: new Set() }
      active.current = gesture
      sweep(gesture, [point])
      return
    }
    const style = { x, y, color, width, opacity }
    let draft: BoardMark
    let objectId: string | undefined
    if (tool === 'Select') {
      setSelected(current?.id ?? '')
      if (!current) return
      draft = current
      objectId = current.id
    } else if (tool === 'Text label') {
      if (!label.trim()) { setNotice('Enter a label before placing it on the board.'); return }
      onCommand({ action: 'create', mark: { ...style, kind: 'text', w: Math.max(16, label.trim().length * 11), h: 20, text: label.trim() } })
      setNotice('')
      return
    } else if (tool === 'Pen' || tool === 'Pencil') {
      draft = { ...style, kind: tool === 'Pen' ? 'pen' : 'pencil', width: tool === 'Pencil' ? Math.max(1, Math.round(width * 0.65)) : width, points: [[0, 0]] }
    } else if (tool === 'Line' || tool === 'Arrow') {
      draft = { ...style, kind: tool === 'Line' ? 'line' : 'arrow', dx: 0, dy: 0 }
    } else {
      const kind = tool === 'Rectangle' ? 'rectangle' : tool === 'Ellipse' ? 'ellipse' : 'triangle'
      draft = { ...style, kind, fill, w: 0, h: 0 }
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    active.current = { pointerId: event.pointerId, start: point, draft, latest: draft, objectId, resize }
    setPreview({ mark: draft, objectId })
  }

  function sweep(gesture: SwipeGesture, points: Point[]) {
    for (const point of points) {
      for (const item of visible) {
        if (item.id.startsWith('pending-') || gesture.erased.has(item.id)) continue
        if (swipeTouches(item, gesture.last, point, eraserRadius * viewScale)) gesture.erased.add(item.id)
      }
      gesture.last = point
    }
    setSwipe({ point: gesture.last, erased: new Set(gesture.erased) })
  }

  function update(event: PointerEvent<SVGSVGElement>, gesture: DrawingGesture | SwipeGesture, coalesced: boolean) {
    const points = boardPoints(event, coalesced)
    if ('erased' in gesture) sweep(gesture, points)
    else {
      for (const point of points) gesture.latest = extend(gesture, point)
      setPreview({ mark: gesture.latest, objectId: gesture.objectId })
    }
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const gesture = active.current
    const [point] = boardPoints(event, false)
    if (point) onPointer?.({ point, tool: editable ? tool : 'Pan' })
    if (!gesture || gesture.pointerId !== event.pointerId) return
    if ('viewport' in gesture) {
      const start = new DOMPoint(...gesture.screen).matrixTransform(gesture.inverse)
      const end = new DOMPoint(event.clientX, event.clientY).matrixTransform(gesture.inverse)
      setViewport({ ...gesture.viewport, x: gesture.viewport.x + start.x - end.x, y: gesture.viewport.y + start.y - end.y })
      return
    }
    if (editable) update(event, gesture, true)
  }

  function end(event: PointerEvent<SVGSVGElement>, interrupted = false) {
    const gesture = active.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    active.current = null
    if ('viewport' in gesture) return
    if (editable && !interrupted) update(event, gesture, false)
    setPreview(null)
    setSwipe(null)
    if (!editable) return
    if ('erased' in gesture) {
      if (gesture.erased.size) onCommand({ action: 'erase-many', ids: [...gesture.erased] })
      return
    }
    const mark = gesture.latest
    if (gesture.objectId) {
      const current = objects.find(item => item.id === gesture.objectId)
      if (!current || mark === gesture.draft) return
      if (gesture.resize) {
        const before = markBounds(gesture.draft), after = markBounds(mark)
        if (Math.abs(after.w - before.w) > 0.5 || Math.abs(after.h - before.h) > 0.5) {
          onCommand({ action: 'resize', id: current.id, w: dimension(after.w), h: dimension(after.h) })
        }
      } else if (mark.x !== gesture.draft.x || mark.y !== gesture.draft.y) {
        onCommand({ action: 'move', id: current.id, x: mark.x === gesture.draft.x ? undefined : mark.x, y: mark.y === gesture.draft.y ? undefined : mark.y })
      }
    } else if ('points' in mark ? !interrupted || mark.points.length > 1 :
      'dx' in mark ? Math.hypot(mark.dx, mark.dy) >= 2 : mark.w > 1 && mark.h > 1) {
      onCommand({ action: 'create', mark })
    }
  }

  async function exportAs(format: 'svg' | 'png') {
    setExporting(true)
    setNotice('')
    try { await downloadBoard(objects, name, format) }
    catch { setNotice('Could not export this board.') }
    finally { setExporting(false) }
  }

  return <section className="whiteboard" aria-label="Whiteboard">
    <div className="toolbar board-toolbar" role="group" aria-label="Board navigation">
      <button type="button" onClick={() => zoom(1.25)}>Zoom out</button>
      <button type="button" onClick={() => zoom(0.8)}>Zoom in</button>
      <button type="button" onClick={fit}>Fit to content</button>
      <button type="button" onClick={() => setViewport(home)}>Reset view</button>
      <select aria-label="Board grid" value={grid} onChange={event => setGrid(event.target.value)}>
        <option value="dots">Dot grid</option><option value="square">Square grid</option><option value="none">No grid</option>
      </select>
      <button type="button" disabled={exporting} onClick={() => void exportAs('png')}>Export PNG</button>
      <button type="button" disabled={exporting} onClick={() => void exportAs('svg')}>Export SVG</button>
    </div>
    {editable && <div className="toolbar board-toolbar" role="group" aria-label="Drawing tools">
      {tools.map(value => <button key={value} type="button" aria-pressed={tool === value} onClick={() => { setTool(value); if (value !== 'Select') setSelected('') }}>{value}</button>)}
      <label>Color <input aria-label="Stroke color" type="color" value={object?.color ?? color} onChange={event => {
        const value = event.target.value
        setColor(value)
        updateStyle({ color: value })
        try { localStorage.setItem(colorKey, value) } catch { /* Browser storage is optional. */ }
      }} /></label>
      <label>Width <select aria-label="Stroke width" value={object?.width ?? width} onChange={event => {
        const value = +event.target.value
        setWidth(value)
        updateStyle({ width: value })
      }}>
        {Array.from(new Set([2, 4, 8, object?.width ?? width])).sort((a, b) => a - b).map(value => <option key={value} value={value}>{value} px</option>)}
      </select></label>
      <label>Opacity <select aria-label="Opacity" value={object?.opacity ?? opacity ?? (object?.kind === 'pencil' || tool === 'Pencil' ? 0.48 : 1)} onChange={event => {
        const value = +event.target.value
        setOpacity(value)
        updateStyle({ opacity: value })
      }}>
        {Array.from(new Set([0.25, 0.5, 0.75, 1, object?.opacity ?? opacity ?? 0.48])).sort((a, b) => a - b).map(value => <option key={value} value={value}>{Math.round(value * 100)}%</option>)}
      </select></label>
      <label><input type="checkbox" checked={object ? !!object.fill && object.fill !== 'none' : fill !== 'none'} onChange={event => {
        const value = event.target.checked ? fillColor : 'none'
        setFill(value)
        updateStyle({ fill: value })
      }} /> Shape fill</label>
      <input aria-label="Fill color" type="color" value={object?.fill && object.fill !== 'none' ? object.fill : fillColor} onChange={event => {
        const value = event.target.value
        setFillColor(value)
        setFill(value)
        updateStyle({ fill: value })
      }} />
      {tool === 'Text label' && <input aria-label="Label text" value={label} maxLength={120} onChange={event => setLabel(event.target.value)} placeholder="Label, then click board" />}
      {object && <>
        <button type="button" onClick={() => onCommand({ action: 'duplicate', id: object.id })}>Duplicate</button>
        <button type="button" onClick={() => onCommand({ action: 'reorder', id: object.id, direction: 'forward' })}>Bring forward</button>
        <button type="button" onClick={() => onCommand({ action: 'reorder', id: object.id, direction: 'backward' })}>Send backward</button>
        <button type="button" onClick={() => onCommand({ action: 'erase', id: object.id })}>Delete object</button>
        {object.kind === 'text' && <button type="button" onClick={() => {
          const text = window.prompt('Label text', object.text)?.trim().slice(0, 120)
          if (text) updateStyle({ text })
        }}>Edit label</button>}
      </>}
    </div>}
    {notice && <p role="alert">{notice}</p>}
    <svg ref={canvas} className="board-canvas" data-tool={editable ? tool.toLowerCase().replaceAll(' ', '-') : 'pan'}
      viewBox={`${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}`} role="img" tabIndex={0} aria-label="Shared whiteboard"
      onKeyDown={event => {
        if (object && (event.key === 'Delete' || event.key === 'Backspace')) {
          event.preventDefault()
          onCommand({ action: 'erase', id: object.id })
        } else if (event.key === '+' || event.key === '=') zoom(0.8)
        else if (event.key === '-') zoom(1.25)
        else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
          event.preventDefault()
          setViewport(previous => ({ ...previous,
            x: previous.x + (event.key === 'ArrowLeft' ? -80 : event.key === 'ArrowRight' ? 80 : 0) * viewScale,
            y: previous.y + (event.key === 'ArrowUp' ? -80 : event.key === 'ArrowDown' ? 80 : 0) * viewScale,
          }))
        }
      }}
      onPointerDown={start} onPointerMove={move} onPointerUp={event => end(event)} onPointerLeave={() => onPointer?.(null)}
      onPointerCancel={event => end(event, true)} onLostPointerCapture={event => {
        if (event.target === event.currentTarget) end(event, true)
      }}>
      {grid !== 'none' && viewScale < 8 && <>
        <defs><pattern id={patternId} width="20" height="20" patternUnits="userSpaceOnUse">
          {grid === 'dots' ? <circle cx="1" cy="1" r="1" fill="var(--board-grid)" />
            : <path d="M20 0H0V20" fill="none" stroke="var(--board-grid)" />}
        </pattern></defs>
        <rect x={viewport.x} y={viewport.y} width={viewport.w} height={viewport.h} fill={`url(#${patternId})`} />
      </>}
      {visible.filter(item => !editable || !swipe?.erased.has(item.id)).map(item => {
        const isPending = item.id.startsWith('pending-')
        return <g key={item.id} data-board-object={isPending ? undefined : item.id} data-kind={item.kind}
          data-board-pending={isPending || undefined} pointerEvents={isPending ? 'none' : undefined}
          visibility={activePreview?.objectId === item.id ? 'hidden' : undefined}><Shape mark={item} /></g>
      })}
      {activePreview && <g pointerEvents="none"><Shape mark={activePreview.mark} /></g>}
      {selection && <>
        <rect x={selection.x - 4 * viewScale} y={selection.y - 4 * viewScale} width={selection.w + 8 * viewScale} height={selection.h + 8 * viewScale}
          fill="none" stroke="var(--accent)" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        <circle data-resize-handle="" cx={selection.x + selection.w + 4 * viewScale} cy={selection.y + selection.h + 4 * viewScale}
          r={6 * viewScale} fill="var(--paper)" stroke="var(--accent)" vectorEffect="non-scaling-stroke" />
      </>}
      {editable && swipe && <circle cx={swipe.point[0]} cy={swipe.point[1]} r={eraserRadius * viewScale}
        fill="none" stroke="var(--accent)" strokeDasharray="3 3" pointerEvents="none" />}
      {peers.map(peer => <g key={peer.id} data-board-peer="" pointerEvents="none"
        transform={`translate(${peer.point[0]} ${peer.point[1]}) scale(${viewScale})`}>
        <path d="M0 0 L4 17 L8 9 L17 6 Z" fill="var(--accent)" stroke="var(--paper)" />
        <text x="15" y="22" className="board-peer-label">{peer.name} · {peer.tool}</text>
      </g>)}
    </svg>
  </section>
}
