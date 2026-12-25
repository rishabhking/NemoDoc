import Collaboration from '@tiptap/extension-collaboration'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { collaborationPath, createDemoDocument, demoRoom, documentField, isLoopback } from './demo'
import './styles.css'

const useSharedRoom = import.meta.env.DEV && isLoopback(window.location.hostname)

function App() {
  const [document, setDocument] = useState<Y.Doc | null>(null)
  const [status, setStatus] = useState(useSharedRoom ? 'Connecting' : 'Local sample')

  useEffect(() => {
    if (!useSharedRoom) {
      const sample = createDemoDocument()
      setDocument(sample)
      return () => sample.destroy()
    }

    const shared = new Y.Doc()
    const socketUrl = new URL(collaborationPath, window.location.href)
    socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:'

    const provider = new WebsocketProvider(socketUrl.href, demoRoom, shared, {
      connect: false,
      disableBc: true,
    })

    provider.awareness.setLocalState(null)
    provider.on('status', ({ status }: { status: string }) => {
      setStatus(status === 'connected' ? 'Synchronizing' : status === 'disconnected' ? 'Reconnecting' : 'Connecting')
    })
    provider.on('sync', (synced: boolean) => {
      if (synced) {
        setDocument(shared)
        setStatus('Live')
      }
    })
    provider.connect()

    return () => {
      provider.destroy()
      shared.destroy()
    }
  }, [])

  return (
    <div className="workspace">
      <header className="masthead">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">N</span>
          NemoDoc
        </div>
        <div className="connection" role="status">
          <span className={status === 'Live' ? 'status-dot status-dot-live' : 'status-dot'} />
          {status}
        </div>
      </header>

      <main className="document-area">
        <div className="document-heading">
          <h1>Sample document</h1>
          <p>{useSharedRoom
            ? 'Open this page in another browser window to write together. The demo room resets when its server stops.'
            : 'Try the editor in this tab. Changes reset when you reload.'}</p>
        </div>

        {document ? <DocumentEditor document={document} /> : (
          <div className="loading" aria-busy="true">Opening the shared document…</div>
        )}
      </main>
    </div>
  )
}

function DocumentEditor({ document }: { document: Y.Doc }) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ undoRedo: false, heading: { levels: [2, 3] }, link: { openOnClick: false } }),
      Collaboration.configure({ document, field: documentField }),
    ],
    editorProps: {
      attributes: { 'aria-label': 'Document body', role: 'textbox', 'aria-multiline': 'true' },
    },
  })

  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor) return null

      const { doc } = editor.state
      const text = doc.textBetween(0, doc.content.size, ' ').trim()

      return {
        bold: editor.isActive('bold'),
        italic: editor.isActive('italic'),
        bulletList: editor.isActive('bulletList'),
        heading: editor.isActive('heading', { level: 2 }) ? '2' : editor.isActive('heading', { level: 3 }) ? '3' : '0',
        words: text ? text.split(/\s+/).length : 0,
      }
    },
  })

  if (!editor || !state) return null

  return (
    <section className="editor-frame" aria-label="Document editor">
      <div className="toolbar" role="group" aria-label="Text formatting">
        <select
          aria-label="Paragraph style"
          value={state.heading}
          onChange={(event) => {
            const style = event.target.value
            const command = editor.chain().focus()
            if (style === '0') command.setParagraph().run()
            else command.setHeading({ level: style === '2' ? 2 : 3 }).run()
          }}
        >
          <option value="0">Body text</option>
          <option value="2">Heading</option>
          <option value="3">Subheading</option>
        </select>
        <button
          type="button"
          aria-label="Bold"
          aria-pressed={state.bold}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleBold().run()}
        ><strong>B</strong></button>
        <button
          type="button"
          aria-label="Italic"
          aria-pressed={state.italic}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        ><em>I</em></button>
        <button
          type="button"
          aria-pressed={state.bulletList}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >Bullet list</button>
        <span className="word-count">{state.words} {state.words === 1 ? 'word' : 'words'}</span>
      </div>

      <EditorContent className="editor-paper" editor={editor} />
    </section>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The application root element is missing.')

createRoot(root).render(<StrictMode><App /></StrictMode>)
