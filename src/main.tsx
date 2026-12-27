import Collaboration from '@tiptap/extension-collaboration'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import { Whiteboard } from './Whiteboard'
import type { BoardChange, BoardCommand, BoardObject, Participant, PendingBoardEdit } from './board-model'
import { createDemoDocument, documentField, isLoopback } from './demo'
import './styles.css'

const workspaceEnabled = import.meta.env.MODE === 'shared' || (import.meta.env.DEV && isLoopback(window.location.hostname))

function App() {
  return workspaceEnabled && !new URLSearchParams(location.search).has('sample') ? <Workspace /> : <Sample />
}

function Sample() {
  const [document] = useState(createDemoDocument)
  return <Layout status="Local sample"><h1>Sample document</h1><p>Try the editor in this tab. Changes reset when you reload.</p><DocumentEditor document={document} /></Layout>
}

function Layout({ status, children, wide = false }: { status: string; children: React.ReactNode; wide?: boolean }) {
  return <div className="workspace">
    <header className="masthead"><a className="brand" href="/"><span className="brand-mark" aria-hidden="true">N</span>NemoDoc</a>
      <div className="connection" role="status">{status}</div>
    </header>
    <main className={wide ? 'document-area document-area-wide' : 'document-area'}>{children}</main>
  </div>
}

type Actor = { name: string; signedIn: boolean; canCreate: boolean }
type Doc = { id: string; title: string; role: string; share: { role: string; token: string; signIn: boolean } | null }
type ListedDoc = { id: string; title: string; shared: number; trashed: number }
type AccessRule = 'link' | 'viewer' | 'blocked'
type KnownParticipant = { id: string; name: string; signedIn: boolean; rule: AccessRule }

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const result = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!result.ok) throw new Error((await result.json() as { error?: string }).error ?? 'Request failed')
  return result.status === 204 ? undefined as T : result.json() as Promise<T>
}

function shareFromAddress() {
  return new URLSearchParams(location.hash.slice(1)).get('share') ?? ''
}

function Workspace() {
  const id = new URLSearchParams(location.search).get('document')
  const [fragment, setFragment] = useState(shareFromAddress)
  const [actor, setActor] = useState<Actor | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [list, setList] = useState<ListedDoc[]>([])
  const [doc, setDoc] = useState<Doc | null>(null)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [search, setSearch] = useState('')
  const signin = '/api/auth/google'
  function rememberDestination() {
    sessionStorage.setItem('nemodoc-signin-return', id ? location.search + location.hash : '/')
  }

  function showError(reason: unknown) {
    setError(reason instanceof Error ? reason.message : 'Request failed')
  }

  useEffect(() => {
    api<{ actor: Actor | null }>('/api/session').then(result => setActor(result.actor)).catch(showError).finally(() => setLoaded(true))
  }, [])

  useEffect(() => {
    const onShareChange = () => {
      setDoc(null)
      setError('')
      setFragment(shareFromAddress())
    }
    window.addEventListener('hashchange', onShareChange)
    return () => window.removeEventListener('hashchange', onShareChange)
  }, [])

  useEffect(() => {
    if (!actor || !id) return
    let current = true
    api<Doc>(`/api/documents/${id}/open`, 'POST', { share: fragment }).then(result => {
      if (current) setDoc(result)
    }).catch(reason => {
      if (current) showError(reason)
    })
    return () => { current = false }
  }, [actor, id, fragment])

  useEffect(() => {
    if (!actor || id) return
    let request = 0
    const refresh = () => {
      const number = ++request
      api<ListedDoc[]>('/api/documents?' + new URLSearchParams({ q: search })).then(documents => {
        if (request === number) setList(documents)
      }).catch(reason => {
        if (request === number) showError(reason)
      })
    }
    const timer = window.setTimeout(refresh, search ? 200 : 0)
    window.addEventListener('focus', refresh)
    return () => {
      request++
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [actor, id, search])

  async function create() {
    try {
      const { id } = await api<{ id: string }>('/api/documents', 'POST', { title: 'Untitled document' })
      location.href = '/?document=' + id
    } catch (reason) { showError(reason) }
  }

  async function change(settings: object) {
    try {
      const result = await api<Doc & { trashed?: boolean }>(`/api/documents/${id}`, 'PATCH', settings)
      if (result.trashed) location.href = '/'
      else setDoc(result)
    } catch (reason) { showError(reason) }
  }

  if (doc) return <LiveDocument doc={doc} token={fragment} change={change} error={error} />

  return <Layout status={actor?.name ?? 'Private workspace'}>
    <h1>{id ? 'Open shared document' : 'Your documents'}</h1>
    {error && <p role="alert">{error}</p>}
    {!id && <p><a href="/?sample=1">Try a browser-only sample</a></p>}
    {loaded && (!actor || id) && <p><a href={signin} onClick={rememberDestination}>Sign in with Google</a></p>}
    {loaded && !actor && id && fragment && <form onSubmit={async event => {
      event.preventDefault()
      setError('')
      try { setActor((await api<{ actor: Actor }>('/api/guest', 'POST', { name, id, share: fragment })).actor) }
      catch (reason) { showError(reason) }
    }}>
      <label>Guest name <input value={name} onChange={event => setName(event.target.value)} required maxLength={60} /></label>
      <button>Join as guest</button>
    </form>}
    {actor && !id && <>
      <div className="document-actions">
        {actor.canCreate && <button onClick={create}>New document</button>}
        <button onClick={() => api('/api/session', 'DELETE').then(() => location.reload()).catch(showError)}>Sign out</button>
        {!actor.signedIn && <a href={signin} onClick={rememberDestination}>Sign in with Google</a>}
        <input aria-label="Search by title" placeholder="Search by title" maxLength={100} value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      {['Recent documents', 'Shared with me', 'Trash'].map((section, index) => <section key={section}>
        <h2>{section}</h2>
        <ul>{list.filter(item => (item.trashed ? 2 : item.shared ? 1 : 0) === index).map(item => <li key={item.id}>
          {item.trashed ? <>{item.title} <span>· In Trash</span></> : <a href={'/?document=' + item.id}>{item.title}</a>}
        </li>)}</ul>
      </section>)}
    </>}
  </Layout>
}

function ParticipantAccess({ documentId }: { documentId: string }) {
  const path = `/api/documents/${documentId}/access`
  const [people, setPeople] = useState<KnownParticipant[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function update(change?: { participantId: string; rule: AccessRule }) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (change) {
        await api<void>(path, 'PATCH', change)
        setPeople(current => current?.map(person => person.id === change.participantId ? { ...person, rule: change.rule } : person) ?? null)
        setMessage('Participant access updated.')
      } else {
        setPeople(await api<KnownParticipant[]>(path))
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Participant access could not be loaded.')
    } finally {
      setBusy(false)
    }
  }

  return <details className="participant-access" onToggle={event => {
    if (event.currentTarget.open && !busy) void update()
  }}>
    <summary>Manage participant access</summary>
    <p>Set a restriction for someone who opened this document. Guest restrictions apply to their current browser identity.</p>
    <button type="button" disabled={busy} onClick={() => void update()}>Refresh participants</button>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {people?.length === 0 && <p>No participants have opened this document yet.</p>}
    {people?.length ? <ul>{people.map(person => <li key={person.id}>
      <label>{person.name} ({person.signedIn ? 'Google account' : 'guest'})
        <select value={person.rule} disabled={busy} onChange={event => void update({ participantId: person.id, rule: event.target.value as AccessRule })}>
          <option value="link">Follow link</option>
          <option value="viewer">Viewer only</option>
          <option value="blocked">Block access</option>
        </select>
      </label>
    </li>)}</ul> : null}
  </details>
}

function LiveDocument({ doc, token, change, error }: { doc: Doc; token: string; change: (value: object) => void; error: string }) {
  const [document, setDocument] = useState<Y.Doc | null>(null)
  const [board, setBoard] = useState<BoardObject[] | null>(null)
  const [pendingBoard, setPendingBoard] = useState<PendingBoardEdit[]>([])
  const [boardNotice, setBoardNotice] = useState('')
  const [participants, setParticipants] = useState<Participant[]>([])
  const [view, setView] = useState<'Document' | 'Split view' | 'Full board'>('Split view')
  const [status, setStatus] = useState('Connecting')
  const [editable, setEditable] = useState(false)
  const [role, setRole] = useState(doc.role)
  const [title, setTitle] = useState(doc.title)
  const [signIn, setSignIn] = useState(doc.share?.signIn ?? false)
  const [sharing, setSharing] = useState(doc.share?.role ?? 'private')
  const [notice, setNotice] = useState('')
  const [requestingSeat, setRequestingSeat] = useState(false)
  const [accessRevoked, setAccessRevoked] = useState(false)
  const socketRef = useRef<WebSocket | null>(null)
  const sendBoard = useRef<((command: BoardCommand) => void) | null>(null)

  useEffect(() => {
    // A deferred start lets React clean up a trial mount before it opens a socket.
    let disconnect: (() => void) | undefined
    const timer = window.setTimeout(() => { disconnect = connect() }, 0)
    return () => {
      window.clearTimeout(timer)
      disconnect?.()
    }

    function connect() {
      let shared = new Y.Doc()
      const address = new URL(`/api/documents/${doc.id}/socket`, location.href)
      address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(address, token ? ['nemodoc', 'share.' + token] : ['nemodoc'])
      socketRef.current = socket
      socket.binaryType = 'arraybuffer'
      const heartbeat = () => {
        if (socket.readyState === WebSocket.OPEN) socket.send('heartbeat')
      }
      socket.onopen = heartbeat
      const heartbeatTimer = window.setInterval(heartbeat, 15000)
      const leave = () => socket.close()
      window.addEventListener('pagehide', leave)
      let sequence = 0
      let editing = false
      let initialized = false
      let checkpointed = false
      const unsaved = new Set<number>()

      function nextEdit() {
        unsaved.add(++sequence)
        setStatus('Saving')
        return sequence
      }

      function showSaveStatus() {
        if (editing && initialized) setStatus(unsaved.size ? 'Saving' : checkpointed ? 'Saved' : 'Live')
      }

      sendBoard.current = command => {
        if (!editing || !initialized || socket.readyState !== WebSocket.OPEN) {
          setBoardNotice('The connection is unavailable. Reopen the document before drawing again.')
          return
        }
        setBoardNotice('')
        const number = nextEdit()
        setPendingBoard(pending => [...pending, { sequence: number, command }])
        socket.send(JSON.stringify({ type: 'board-command', sequence: number, command }))
      }

      const sendUpdate = (update: Uint8Array, origin: unknown) => {
        if (origin === socket || !editing || socket.readyState !== WebSocket.OPEN) return
        const frame = encoding.createEncoder()
        encoding.writeVarUint(frame, nextEdit())
        encoding.writeUint8Array(frame, update)
        socket.send(encoding.toUint8Array(frame))
      }
      shared.on('update', sendUpdate)

      socket.onmessage = event => {
        if (event.data instanceof ArrayBuffer) {
          Y.applyUpdate(shared, new Uint8Array(event.data), socket)
          if (!initialized) {
            initialized = true
            setDocument(shared)
            setStatus(editing ? checkpointed ? 'Saved' : 'Live' : 'Read-only')
          }
          return
        }
        const message = JSON.parse(event.data)
        if (message.type === 'presence') setParticipants(message.participants)
        if (message.type === 'board-snapshot') setBoard(message.objects)
        if (message.type === 'board-change') {
          const update: BoardChange = message.change
          if (message.sequence !== undefined) setPendingBoard(pending => pending.filter(edit => edit.sequence !== message.sequence))
          setBoard(previous => {
            const objects = previous ?? []
            if (update.action === 'erase') return objects.filter(object => object.id !== update.id)
            if (update.action === 'erase-many') {
              const erased = new Set(update.ids)
              return objects.filter(object => !erased.has(object.id))
            }
            return objects.some(object => object.id === update.object.id)
              ? objects.map(object => object.id === update.object.id ? update.object : object)
              : [...objects, update.object]
          })
        }
        if (message.type === 'board-rejected') {
          unsaved.delete(message.sequence)
          setPendingBoard(pending => pending.filter(edit => edit.sequence !== message.sequence))
          setBoardNotice(message.error)
          showSaveStatus()
        }
        if (message.type === 'admitted') {
          if (message.reset) {
            shared.destroy()
            shared = new Y.Doc()
            shared.on('update', sendUpdate)
            initialized = false
            sequence = message.sequence
            unsaved.clear()
            setPendingBoard([])
          }
          editing = message.editing
          checkpointed = message.saved === true
          setRole(message.role)
          setEditable(editing)
          setRequestingSeat(false)
          setNotice(message.seatRequested ? 'Editor seat granted.' :
            message.changed && !editing && message.role === 'viewer' ? 'Your access changed. You’re viewing read-only.' :
            message.changed && !editing ? 'Your access changed. Request an editor seat to start editing.' :
            !editing && message.role !== 'viewer' ? 'All five editor seats are in use. You’re viewing read-only.' : '')
          if (!editing && initialized) setStatus('Read-only')
          showSaveStatus()
        }
        if (message.type === 'saved') {
          for (const pending of unsaved) if (pending <= message.sequence) unsaved.delete(pending)
          checkpointed = true
          showSaveStatus()
        }
        if (editing && message.type === 'save-error') setStatus('Save delayed')
        if (message.type === 'seat-unavailable') {
          setRequestingSeat(false)
          setNotice(message.reason === 'full'
            ? 'All five editor seats are still occupied. Close an editing tab or try again when someone leaves.'
            : 'Your current access allows viewing only.')
        }
        if (message.type === 'capacity') setNotice('This room already has 15 live sessions.')
      }
      socket.onclose = event => {
        window.clearInterval(heartbeatTimer)
        setRequestingSeat(false)
        editing = false
        setEditable(false)
        setParticipants([])
        setPendingBoard([])
        setStatus(event.code === 4003 ? 'Access changed' : 'Disconnected')
        if (event.code === 4003) {
          setAccessRevoked(true)
          setDocument(null)
          setBoard(null)
        }
        if (event.code === 4010) setNotice('Your editing connection expired. Refresh the page to rejoin.')
      }
      return () => {
        window.clearInterval(heartbeatTimer)
        window.removeEventListener('pagehide', leave)
        socket.onopen = null
        socket.onmessage = null
        socket.onclose = null
        socket.close()
        shared.destroy()
        socketRef.current = null
        sendBoard.current = null
      }
    }
  }, [doc.id, token])

  if (accessRevoked) return <Layout status="Access changed">
    <h1>Document unavailable</h1>
    <p>Your access changed and the live document was closed.</p>
    <a href="/">Back to documents</a>
  </Layout>

  return <Layout status={status} wide={view !== 'Document'}>
    <h1>{doc.title}</h1>
    <p role="status">{notice}</p>
    {error && <p role="alert">{error}</p>}
    {doc.role === 'owner' && <div className="document-actions">
      <form onSubmit={event => { event.preventDefault(); change({ title }) }}>
        <input aria-label="Document title" value={title} onChange={event => setTitle(event.target.value)} maxLength={100} />
        <button>Rename</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); change({ role: sharing, signIn }) }}>
        <label htmlFor="document-sharing">Sharing</label>
        <select id="document-sharing" value={sharing} onChange={event => setSharing(event.target.value)}><option value="private">Private</option><option value="viewer">Viewer link</option><option value="editor">Editor link</option></select>
        <label><input type="checkbox" checked={signIn} onChange={event => setSignIn(event.target.checked)} /> Require Google sign-in</label>
        <button>Update access</button>
      </form>
      {doc.share && <button onClick={async () => {
        try {
          await navigator.clipboard.writeText(location.origin + '/?document=' + doc.id + '#share=' + doc.share!.token)
          setNotice('Share link copied.')
        } catch { setNotice('Clipboard unavailable. Use the share link below.') }
      }}>Copy {doc.share.role} link</button>}
      {doc.share && <input readOnly aria-label="Share link" value={location.origin + '/?document=' + doc.id + '#share=' + doc.share.token} />}
      <button onClick={() => { if (confirm('Move this document to Trash?')) change({ trashed: true }) }}>Move to Trash</button>
    </div>}
    {doc.role === 'owner' && <ParticipantAccess documentId={doc.id} />}
    {!editable && role !== 'viewer' && status === 'Read-only' && <button type="button" disabled={requestingSeat} onClick={() => {
      const socket = socketRef.current
      if (socket?.readyState !== WebSocket.OPEN) {
        setNotice('Refresh the page to reconnect before requesting a seat.')
        return
      }
      setRequestingSeat(true)
      socket.send('seat')
    }}>{requestingSeat ? 'Checking for a seat…' : 'Request an editor seat'}</button>}
    {participants.length > 0 && <ul className="room-participants" aria-label="People in this document">
      {participants.map(person => <li key={person.id}>{person.name} <span>· {person.editing ? 'Editing' : 'Viewing'}</span></li>)}
    </ul>}
    {document ? <>
      <div className="room-views" role="group" aria-label="Workspace view">
        {(['Document', 'Split view', 'Full board'] as const).map(option => <button key={option} type="button"
          aria-pressed={view === option} onClick={() => setView(option)}>{option}</button>)}
      </div>
      <div className={view === 'Split view' ? 'room-panels room-panels-split' : 'room-panels'}>
        <div hidden={view === 'Full board'}><DocumentEditor document={document} editable={editable} /></div>
        <div hidden={view === 'Document'}>
          {boardNotice && <p role="status">{boardNotice}</p>}
          {board && <Whiteboard objects={board} pending={pendingBoard} editable={editable} onCommand={command => sendBoard.current?.(command)} />}
        </div>
      </div>
    </> : <p>Waiting for room access.</p>}
  </Layout>
}

function DocumentEditor({ document, editable = true }: { document: Y.Doc; editable?: boolean }) {
  const editor = useEditor({
    editable,
    extensions: [
      StarterKit.configure({ undoRedo: false, heading: { levels: [2, 3] }, link: { openOnClick: false } }),
      Collaboration.configure({ document, field: documentField }),
    ],
    editorProps: {
      attributes: { 'aria-label': 'Document body', role: 'textbox', 'aria-multiline': 'true' },
    },
  }, [document])

  useEffect(() => { editor?.setEditable(editable) }, [editor, editable])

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
      <div className="toolbar" hidden={!editable} role="group" aria-label="Text formatting">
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

const returning = new URLSearchParams(location.search).has('signed-in')
const destination = returning ? sessionStorage.getItem('nemodoc-signin-return') : null
if (returning) sessionStorage.removeItem('nemodoc-signin-return')
if (destination?.startsWith('?document=')) history.replaceState(null, '', '/' + destination)
else if (returning) history.replaceState(null, '', '/')
createRoot(root).render(<StrictMode><App /></StrictMode>)
