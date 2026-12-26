import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { eraserRadius, swipeTouches } from './board-hit'
import { boardHeight, boardWidth, maxStrokePoints, type BoardCommand, type BoardMark, type BoardObject, type PendingBoardEdit, type Point } from './board-model'

const tools = ['Select', 'Pencil', 'Pen', 'Rectangle', 'Ellipse', 'Eraser', 'Swipe eraser'] as const
type Tool = typeof tools[number]
type DrawingGesture = { pointerId: number; start: Point; draft: BoardMark; latest: BoardMark; moveId?: string }
type SwipeGesture = { pointerId: number; last: Point; erased: Set<string> }
type Gesture = DrawingGesture | SwipeGesture
const colorKey = 'nemodoc-whiteboard-color'

function savedColor() {
  try {
    const color = localStorage.getItem(colorKey)
    if (color && /^#[0-9a-f]{6}$/i.test(color)) return color
  } catch {
    // Drawing remains available when the browser blocks local storage.
  }
  return '#14584c'
}

function visibleObjects(objects: BoardObject[], pending: PendingBoardEdit[]) {
  if (!pending.length) return objects
  const visible = new Map(objects.map(object => [object.id, object]))
  for (const { sequence, command } of pending) {
    if (command.action === 'create') {
      const id = 'pending-' + sequence
      visible.set(id, { ...command.mark, id })
    } else if (command.action === 'erase') {
      visible.delete(command.id)
    } else if (command.action === 'erase-many') {
      for (const id of command.ids) visible.delete(id)
    } else {
      const object = visible.get(command.id)
      if (object) visible.set(object.id, { ...object, x: command.x ?? object.x, y: command.y ?? object.y })
    }
  }
  return [...visible.values()]
}

function Shape({ mark }: { mark: BoardMark }) {
  const { x, y, color, width } = mark
  if (mark.kind === 'rectangle') {
    return <rect x={x} y={y} width={mark.w} height={mark.h} fill="transparent" stroke={color} strokeWidth={width} />
  }
  if (mark.kind === 'ellipse') {
    return <ellipse cx={x + mark.w / 2} cy={y + mark.h / 2} rx={mark.w / 2} ry={mark.h / 2} fill="transparent" stroke={color} strokeWidth={width} />
  }
  if (!('points' in mark)) return null

  const opacity = mark.kind === 'pencil' ? 0.48 : 1
  const points = mark.points.map(([dx, dy]) => `${dx},${dy}`).join(' ')
  return <g transform={`translate(${x} ${y})`}>
    {mark.points.length === 1 ? (
      <><circle r={width / 2 + 4} fill="transparent" /><circle r={width / 2} fill={color} opacity={opacity} /></>
    ) : (
      <>
        <polyline points={points} stroke="transparent" strokeWidth={width + 8} fill="none" />
        <polyline points={points} stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={opacity} />
      </>
    )}
  </g>
}

function boardPoints(event: PointerEvent<SVGSVGElement>, coalesced: boolean): Point[] {
  const matrix = event.currentTarget.getScreenCTM()
  if (!matrix) return []
  const inverse = matrix.inverse()
  const samples = coalesced ? (event.nativeEvent.getCoalescedEvents?.() ?? []) : []
  return [...samples, event.nativeEvent].map(sample => {
    const point = new DOMPoint(sample.clientX, sample.clientY).matrixTransform(inverse)
    return [
      Math.round(Math.max(0, Math.min(boardWidth, point.x))),
      Math.round(Math.max(0, Math.min(boardHeight, point.y))),
    ]
  })
}

function extendGesture(gesture: DrawingGesture, [x, y]: Point): BoardMark {
  const [startX, startY] = gesture.start
  const { draft } = gesture
  if (gesture.moveId) {
    return { ...draft, x: draft.x + x - startX, y: draft.y + y - startY }
  }
  if ('points' in draft) {
    const point: Point = [x - startX, y - startY]
    const previous = draft.points.at(-1)!
    if (Math.hypot(point[0] - previous[0], point[1] - previous[1]) < 2) return draft
    const points = draft.points.length < maxStrokePoints ? draft.points : draft.points.filter((_, index) => index % 2 === 0)
    draft.points = [...points, point]
    return { ...draft }
  }
  const w = Math.abs(x - startX)
  const h = Math.abs(y - startY)
  if (Math.max(w, h) < 2) return gesture.latest
  return { ...draft, x: Math.min(startX, x), y: Math.min(startY, y), w: Math.max(2, w), h: Math.max(2, h) }
}

export function Whiteboard({ objects, pending, editable, onCommand }: {
  objects: BoardObject[]
  pending: PendingBoardEdit[]
  editable: boolean
  onCommand: (command: BoardCommand) => void
}) {
  const [tool, setTool] = useState<Tool>('Pen')
  const [color, setColor] = useState(savedColor)
  const [width, setWidth] = useState(4)
  const [preview, setPreview] = useState<{ mark: BoardMark; moveId?: string } | null>(null)
  const [swipe, setSwipe] = useState<{ point: Point; erased: Set<string> } | null>(null)
  const active = useRef<Gesture | null>(null)
  const visible = useMemo(() => visibleObjects(objects, pending), [objects, pending])
  const visiblePreview = editable && preview && (!preview.moveId || visible.some(object => object.id === preview.moveId)) ? preview : null

  function chooseColor(value: string) {
    setColor(value)
    try { localStorage.setItem(colorKey, value) } catch { /* Browser storage is optional. */ }
  }

  function start(event: PointerEvent<SVGSVGElement>) {
    if (!editable || event.button !== 0 || active.current) return
    const [point] = boardPoints(event, false)
    if (!point) return
    const [x, y] = point
    const element = (event.target as Element).closest('[data-board-object]')
    const object = visible.find(item => item.id === element?.getAttribute('data-board-object'))

    if (tool === 'Eraser') {
      if (object) onCommand({ action: 'erase', id: object.id })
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

    let draft: BoardMark
    let moveId: string | undefined
    if (tool === 'Select') {
      if (!object) return
      draft = object
      moveId = object.id
    } else if (tool === 'Pen' || tool === 'Pencil') {
      draft = { kind: tool === 'Pen' ? 'pen' : 'pencil', x, y, color, width: tool === 'Pencil' ? Math.max(1, Math.round(width * 0.65)) : width, points: [[0, 0]] }
    } else {
      draft = { kind: tool === 'Rectangle' ? 'rectangle' : 'ellipse', x, y, color, width, w: 0, h: 0 }
    }

    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    active.current = { pointerId: event.pointerId, start: point, draft, latest: draft, moveId }
    setPreview({ mark: draft, moveId })
  }

  function sweep(gesture: SwipeGesture, points: Point[]) {
    for (const point of points) {
      for (const object of visible) {
        if (object.id.startsWith('pending-') || gesture.erased.has(object.id)) continue
        if (swipeTouches(object, gesture.last, point)) gesture.erased.add(object.id)
      }
      gesture.last = point
    }
    setSwipe({ point: gesture.last, erased: new Set(gesture.erased) })
  }

  function updateGesture(event: PointerEvent<SVGSVGElement>, gesture: Gesture, coalesced: boolean) {
    const points = boardPoints(event, coalesced)
    if ('erased' in gesture) {
      sweep(gesture, points)
    } else {
      for (const point of points) gesture.latest = extendGesture(gesture, point)
      setPreview({ mark: gesture.latest, moveId: gesture.moveId })
    }
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const gesture = active.current
    if (!editable || !gesture || gesture.pointerId !== event.pointerId) return
    updateGesture(event, gesture, true)
  }

  function end(event: PointerEvent<SVGSVGElement>, interrupted = false) {
    const gesture = active.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    active.current = null
    if (editable && !interrupted) updateGesture(event, gesture, false)
    setPreview(null)
    setSwipe(null)
    if (!editable) return

    if ('erased' in gesture) {
      if (gesture.erased.size) onCommand({ action: 'erase-many', ids: [...gesture.erased] })
      return
    }
    const mark = gesture.latest
    if (gesture.moveId) {
      const current = objects.find(object => object.id === gesture.moveId)
      if (current && (mark.x !== gesture.draft.x || mark.y !== gesture.draft.y)) {
        const x = mark.x === gesture.draft.x ? undefined : mark.x
        const y = mark.y === gesture.draft.y ? undefined : mark.y
        onCommand({ action: 'move', id: current.id, x, y })
      }
    } else if ('points' in mark ? !interrupted || mark.points.length > 1 : mark.w > 1 && mark.h > 1) {
      onCommand({ action: 'create', mark })
    }
  }

  return <section className="whiteboard" aria-label="Whiteboard">
    {editable && <div className="toolbar board-toolbar" role="group" aria-label="Drawing tools">
      {tools.map(value => <button key={value} type="button" aria-pressed={tool === value} onClick={() => setTool(value)}>{value}</button>)}
      <label>Color <input type="color" value={color} onChange={event => chooseColor(event.target.value)} /></label>
      <label>Width <select value={width} onChange={event => setWidth(Number(event.target.value))}>
        <option value={2}>Thin</option><option value={4}>Medium</option><option value={8}>Thick</option>
      </select></label>
    </div>}
    <svg className="board-canvas" data-tool={editable ? tool.toLowerCase().replace(' ', '-') : undefined}
      viewBox={`0 0 ${boardWidth} ${boardHeight}`} role="img" aria-label="Shared whiteboard"
      onPointerDown={start} onPointerMove={move} onPointerUp={event => end(event)}
      onPointerCancel={event => end(event, true)} onLostPointerCapture={event => {
        if (event.target === event.currentTarget) end(event, true)
      }}>
      <defs><pattern id="board-grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#d8ded8" /></pattern></defs>
      <rect width={boardWidth} height={boardHeight} fill="url(#board-grid)" />
      {visible.filter(object => !editable || !swipe?.erased.has(object.id)).map(object => {
        const isPending = object.id.startsWith('pending-')
        return <g key={object.id} data-board-object={isPending ? undefined : object.id} data-kind={object.kind}
          data-board-pending={isPending || undefined} pointerEvents={isPending ? 'none' : undefined}
          visibility={visiblePreview?.moveId === object.id ? 'hidden' : undefined}><Shape mark={object} /></g>
      })}
      {visiblePreview && <g pointerEvents="none"><Shape mark={visiblePreview.mark} /></g>}
      {editable && swipe && <circle cx={swipe.point[0]} cy={swipe.point[1]} r={eraserRadius}
        fill="none" stroke="var(--accent)" strokeDasharray="3 3" pointerEvents="none" />}
    </svg>
  </section>
}
