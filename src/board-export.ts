import { artwork, drawingBounds } from './board-geometry'
import { boardHeight, boardWidth, type BoardObject } from './board-model'

const svgNamespace = 'http://www.w3.org/2000/svg'
const svgAttributes: Record<string, string> = {
  strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin',
  fontSize: 'font-size', fontFamily: 'font-family',
}

function render(mark: ReturnType<typeof artwork>): SVGElement {
  const element = document.createElementNS(svgNamespace, mark.tag)
  for (const [key, value] of Object.entries(mark.attrs)) element.setAttribute(svgAttributes[key] ?? key, String(value))
  if (mark.text !== undefined) element.textContent = mark.text
  for (const child of mark.children ?? []) element.appendChild(render(child))
  return element
}

export async function downloadBoard(objects: BoardObject[], name: string, format: 'svg' | 'png') {
  const bounds = drawingBounds(objects) ?? { x: 0, y: 0, w: boardWidth, h: boardHeight }
  const scale = Math.min(2, 4096 / Math.max(bounds.w, bounds.h))
  const width = Math.ceil(bounds.w * scale)
  const height = Math.ceil(bounds.h * scale)
  const svg = document.createElementNS(svgNamespace, 'svg')
  svg.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`)
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  for (const object of objects) svg.appendChild(render(artwork(object)))
  let blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' })
  if (format === 'png') {
    const source = URL.createObjectURL(blob)
    try {
      const image = new Image()
      image.src = source
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas unavailable.')
      context.drawImage(image, 0, 0)
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('PNG export failed.'))))
    } finally {
      URL.revokeObjectURL(source)
    }
  }

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = (name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'Whiteboard') + '.' + format
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
