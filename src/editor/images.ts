import { Node } from '@tiptap/core'

const uuid = /^[a-f0-9-]{36}$/

export type ImageReference = { id: string; width: number; height: number }

export type ImageAccess = {
  upload: (file: File) => Promise<ImageReference>
  load: (id: string) => Promise<Blob>
}

export function createImageCache(path: string, token: string) {
  const entries = new Map<string, Promise<Blob>>()
  let lifetime = new AbortController()
  return {
    load(id: string) {
      const existing = entries.get(id)
      if (existing) {
        entries.delete(id)
        entries.set(id, existing)
        return existing
      }
      const request = fetch(`${path}/${id}`, { headers: { 'X-Nemo-Share': token }, signal: lifetime.signal }).then(response => {
        if (!response.ok) throw new Error(response.status === 429 ? 'Images are being requested too quickly. Try again shortly.' : 'Image unavailable.')
        return response.blob()
      }).catch(error => {
        if (entries.get(id) === request) entries.delete(id)
        throw error
      })
      entries.set(id, request)
      const oldest = entries.keys().next().value
      if (entries.size > 64 && oldest !== undefined) entries.delete(oldest)
      return request
    },
    clear() {
      lifetime.abort()
      lifetime = new AbortController()
      entries.clear()
    },
  }
}

function imageAttributes(attributes: Record<string, unknown>) {
  const length = (value: unknown) => Number.isInteger(+String(value)) && +String(value) > 0 && +String(value) <= 2048 ? +String(value) : null
  return {
    'data-image-id': typeof attributes.imageId === 'string' && uuid.test(attributes.imageId) ? attributes.imageId : '',
    alt: typeof attributes.alt === 'string' ? attributes.alt.slice(0, 200) : '',
    width: length(attributes.width),
    height: length(attributes.height),
  }
}

export const InlineImage = Node.create<{ load?: ImageAccess['load'] }>({
  name: 'inlineImage', group: 'inline', inline: true, atom: true, draggable: true,
  addOptions: () => ({ load: undefined }),
  addAttributes: () => ({
    imageId: { default: '', parseHTML: element => element.getAttribute('data-image-id') },
    alt: { default: '' },
    width: { default: null },
    height: { default: null },
  }),
  parseHTML: () => [{ tag: 'img[data-image-id]' }],
  renderHTML: ({ node }) => ['img', imageAttributes(node.attrs)],
  addNodeView() {
    return ({ node }) => {
      const attributes = imageAttributes(node.attrs)
      const img = document.createElement('img')
      img.alt = attributes.alt
      if (attributes.width && attributes.height) {
        img.width = attributes.width
        img.height = attributes.height
      }
      let destroyed = false
      let objectUrl: string | undefined
      if (attributes['data-image-id'] && this.options.load) {
        void this.options.load(attributes['data-image-id']).then(blob => {
          if (destroyed) return
          objectUrl = URL.createObjectURL(blob)
          img.src = objectUrl
        }).catch(() => {
          if (!destroyed) img.alt ||= 'Image unavailable'
        })
      }
      return {
        dom: img,
        destroy() {
          destroyed = true
          if (objectUrl) URL.revokeObjectURL(objectUrl)
        },
      }
    }
  },
})
