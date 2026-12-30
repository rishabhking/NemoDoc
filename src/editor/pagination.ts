import { Extension, Node } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { measurePages } from './page-layout'

export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: () => ['div', { 'data-page-break': '', role: 'separator', 'aria-label': 'Manual page break' }],
})

const paginationKey = new PluginKey<DecorationSet>('pagination')
const gap = 22

export const Pagination = Extension.create({
  name: 'pagination',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: paginationKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (transaction, previous) => transaction.getMeta(paginationKey) as DecorationSet | undefined
          ?? previous.map(transaction.mapping, transaction.doc),
      },
      props: { decorations: state => paginationKey.getState(state) },
      view(editor) {
        const surface = editor.dom
        let frame = 0
        let signature = '[]'
        let width = 0
        let frameElement: Element | null = null

        function layout() {
          frame = 0
          const container = surface.closest('.editor-frame')
          if (container && container !== frameElement) {
            mode.disconnect()
            mode.observe(container, { attributes: true, attributeFilter: ['data-page-mode', 'data-paper'] })
            frameElement = container
          }
          const paged = surface.closest('[data-page-mode="paged"]')
          if (!paged || !surface.clientWidth) {
            surface.style.removeProperty('--paged-height')
            signature = '[]'
            if (paginationKey.getState(editor.state)?.find().length) {
              editor.dispatch(editor.state.tr.setMeta(paginationKey, DecorationSet.empty))
            }
            return
          }

          const ratio = paged.getAttribute('data-paper') === 'letter' ? 11 / 8.5 : 297 / 210
          const sheet = Math.round(surface.clientWidth * ratio)
          surface.classList.add('measuring-pages')
          let pages
          try {
            pages = measurePages(editor, sheet, gap)
          } finally {
            surface.classList.remove('measuring-pages')
          }

          surface.style.setProperty('--paged-height', pages.height + 'px')
          const nextSignature = JSON.stringify(pages.breaks)
          if (signature === nextSignature) return
          signature = nextSignature
          const decorations = pages.breaks.map(({ position, height, kind, columns }) => Decoration.widget(position, view => {
            const document = view.dom.ownerDocument
            const divider = document.createElement(kind === 'line' ? 'span' : 'div')
            divider.className = 'page-spacer page-spacer-' + kind
            divider.setAttribute('aria-hidden', 'true')
            divider.style.height = height + 'px'
            if (kind !== 'row') return divider
            const row = document.createElement('tr')
            row.className = 'page-spacer-row'
            row.setAttribute('aria-hidden', 'true')
            const cell = row.insertCell()
            cell.colSpan = columns ?? 1
            cell.appendChild(divider)
            return row
          }, { side: -1, key: position + ':' + kind + ':' + height + ':' + (columns ?? '') }))
          editor.dispatch(editor.state.tr.setMeta(paginationKey, DecorationSet.create(editor.state.doc, decorations)))
        }

        function schedule() {
          if (!frame) frame = requestAnimationFrame(layout)
        }

        const resize = new ResizeObserver(() => {
          const next = surface.clientWidth
          if (width !== next) {
            width = next
            schedule()
          }
        })
        resize.observe(surface)
        const mode = new MutationObserver(schedule)
        surface.addEventListener('load', schedule, true)
        schedule()
        return {
          update(view, previous) {
            if (view.state.doc !== previous.doc) {
              if (signature !== '[]') signature = ''
              schedule()
            }
          },
          destroy() {
            cancelAnimationFrame(frame)
            resize.disconnect()
            mode.disconnect()
            surface.removeEventListener('load', schedule, true)
          },
        }
      },
    })]
  },
})
