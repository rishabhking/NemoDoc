import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import { createRelativePositionFromJSON } from 'yjs'
import type { PeerActivity, TextPosition } from '../presence-model'

const activityKey = new PluginKey<PeerActivity[]>('textPresence')

export function localTextPosition(editor: Editor): TextPosition | null {
  const sync = ySyncPluginKey.getState(editor.state)
  if (!sync) return null
  const { anchor, head } = editor.state.selection
  try {
    return {
      from: absolutePositionToRelativePosition(anchor, sync.type, sync.binding.mapping),
      to: absolutePositionToRelativePosition(head, sync.type, sync.binding.mapping),
    }
  } catch {
    return null
  }
}

export function showTextPeers(editor: Editor, peers: PeerActivity[]) {
  const previous = activityKey.getState(editor.state) ?? []
  if (previous.length === peers.length && previous.every((peer, index) =>
    peer.id === peers[index].id && peer.name === peers[index].name && peer.activity === peers[index].activity)) return
  editor.view.dispatch(editor.state.tr.setMeta(activityKey, peers))
}

export const TextPresence = Extension.create({
  name: 'textPresence',
  addProseMirrorPlugins() {
    return [new Plugin<PeerActivity[]>({
      key: activityKey,
      state: {
        init: () => [],
        apply: (transaction, previous) => transaction.getMeta(activityKey) ?? previous,
      },
      props: {
        decorations(state) {
          const sync = ySyncPluginKey.getState(state)
          if (!sync) return DecorationSet.empty
          const decorations: Decoration[] = []
          function resolve(position: TextPosition['from']) {
            return relativePositionToAbsolutePosition(sync!.doc, sync!.type, createRelativePositionFromJSON(position), sync!.binding.mapping)
          }
          for (const peer of activityKey.getState(state) ?? []) {
            if (peer.activity.surface !== 'text') continue
            try {
              const { position } = peer.activity
              const from = resolve(position.from)
              const to = resolve(position.to)
              if (from === null || to === null || Math.min(from, to) < 0 || Math.max(from, to) > state.doc.content.size) continue
              if (from !== to) decorations.push(Decoration.inline(Math.min(from, to), Math.max(from, to), { class: 'peer-text-selection' }))
              decorations.push(Decoration.widget(to, view => {
                const caret = view.dom.ownerDocument.createElement('span')
                caret.className = 'peer-text-caret'
                caret.setAttribute('aria-hidden', 'true')
                caret.dataset.name = peer.name
                return caret
              }, { side: 1, key: peer.id + ':' + peer.name }))
            } catch {
              // Relative positions can arrive before the text update that makes them resolvable.
            }
          }
          return DecorationSet.create(state.doc, decorations)
        },
      },
    })]
  },
})
