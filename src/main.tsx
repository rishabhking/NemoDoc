import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import { Whiteboard } from './Whiteboard'
import { applyBoardChange, firstBoardId, maxBoards, type Board, type BoardChange, type BoardEdit, type Participant, type PendingBoardEdit } from './board-model'
import { createDemoDocument, isLoopback } from './demo'
import { DocumentEditor } from './editor/DocumentEditor'
import type { ReviewCommand, ReviewThread } from './editor/review-model'
import { createImageCache, type ImageReference } from './editor/images'
import { activityInScope, type Activity, type PeerActivity, type PresenceScope } from './presence-model'
import './styles.css'

const workspaceEnabled = import.meta.env.MODE === 'shared' || (import.meta.env.DEV && isLoopback(window.location.hostname))

function App() {
  const [viewOnly, setViewOnly] = useState(() => matchMedia('(pointer: coarse) and (hover: none)').matches)
  useEffect(() => {
    const mobile = matchMedia('(pointer: coarse) and (hover: none)')
    const update = () => setViewOnly(mobile.matches)
    mobile.addEventListener('change', update)
    return () => mobile.removeEventListener('change', update)
  }, [])
  return workspaceEnabled && !new URLSearchParams(location.search).has('sample') ? <Workspace viewOnly={viewOnly} /> : <Sample viewOnly={viewOnly} />
}

function Sample({ viewOnly }: { viewOnly: boolean }) {
  const [document] = useState(createDemoDocument)
  return <Layout status="Local sample"><h1>Sample document</h1>{!viewOnly && <p>Try the editor in this tab. Changes reset when you reload.</p>}<DocumentEditor document={document} editable={!viewOnly} /></Layout>
}

function Layout({ status, children, wide = false }: { status: string; children: React.ReactNode; wide?: boolean }) {
  const [dark, setDark] = useState(() => {
    try { return localStorage.getItem('nemodoc-theme') === 'dark' } catch { return false }
  })
  useEffect(() => { window.document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])
  return <div className="workspace">
    <header className="masthead"><a className="brand" href="/"><span className="brand-mark" aria-hidden="true">N</span>NemoDoc</a>
      <div className="header-actions">
        <button type="button" onClick={() => {
          setDark(!dark)
          try { localStorage.setItem('nemodoc-theme', dark ? 'light' : 'dark') } catch { /* Browser storage is optional. */ }
        }}>{dark ? 'Light mode' : 'Dark mode'}</button>
        <div className="connection" role="status">{status}</div>
      </div>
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

function Workspace({ viewOnly }: { viewOnly: boolean }) {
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

  if (doc) return <LiveDocument doc={doc} token={fragment} change={change} error={error} viewOnly={viewOnly} />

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
        {actor.canCreate && !viewOnly && <button onClick={create}>New document</button>}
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

function LiveDocument({ doc, token, change, error, viewOnly }: { doc: Doc; token: string; change: (value: object) => void; error: string; viewOnly: boolean }) {
  const [document, setDocument] = useState<Y.Doc | null>(null)
  const [boards, setBoards] = useState<Board[]>([])
  const [boardId, setBoardId] = useState(firstBoardId)
  const [boardName, setBoardName] = useState('')
  const [pendingBoard, setPendingBoard] = useState<PendingBoardEdit[]>([])
  const [boardNotice, setBoardNotice] = useState('')
  const [participants, setParticipants] = useState<Participant[]>([])
  const [activities, setActivities] = useState<Record<string, { activity: Activity; expires: number }>>({})
  const [threads, setThreads] = useState<ReviewThread[]>([])
  const [reviewError, setReviewError] = useState('')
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
  const connectionId = useRef('')
  const sendBoard = useRef<((boardId: string, command: BoardEdit) => void) | null>(null)
  const board = boards.find(item => item.id === boardId) ?? boards[0]
  const sendReview = useRef<((command: ReviewCommand) => boolean) | null>(null)
  const sendActivity = useRef<((activity: Activity | null) => void) | null>(null)
  const scope = useRef<PresenceScope>({ text: true, boardId: firstBoardId })

  useEffect(() => {
    scope.current = { text: view !== 'Full board', boardId: view !== 'Document' ? board?.id : undefined }
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) socket.send('p:' + JSON.stringify({ scope: scope.current }))
    setActivities(previous => Object.fromEntries(Object.entries(previous).filter(([, item]) => activityInScope(item.activity, scope.current))))
  }, [view, board?.id])
  useEffect(() => {
    const timer = window.setInterval(() => setActivities(previous => {
      const entries = Object.entries(previous)
      const active = entries.filter(([, item]) => item.expires > Date.now())
      return active.length === entries.length ? previous : Object.fromEntries(active)
    }), 1200)
    return () => window.clearInterval(timer)
  }, [])
  const peerActivity = useMemo(() => participants.flatMap(({ id, name }): PeerActivity[] => {
    const item = activities[id]
    return item ? [{ id, name, ...item }] : []
  }), [participants, activities])
  const textPeers = useMemo(() => peerActivity.filter(peer => peer.activity.surface === 'text'), [peerActivity])

  const imagePath = `/api/documents/${doc.id}/images`
  const imageCache = useMemo(() => createImageCache(imagePath, token), [imagePath, token])
  const imageAccess = {
    async upload(file: File): Promise<ImageReference> {
      const response = await fetch(imagePath, {
        method: 'POST', body: file,
        headers: { 'X-Nemo-Connection': connectionId.current, 'Content-Type': file.type },
      })
      if (!response.ok) throw new Error((await response.json() as { error: string }).error)
      return response.json()
    },
    load: imageCache.load,
  }

  useEffect(() => {
    // A deferred start lets React clean up a trial mount before it opens a socket.
    let disconnect: (() => void) | undefined
    const timer = window.setTimeout(() => { disconnect = connect() }, 0)
    return () => {
      window.clearTimeout(timer)
      disconnect?.()
      imageCache.clear()
    }

    function connect() {
      let shared = new Y.Doc()
      const address = new URL(`/api/documents/${doc.id}/socket`, location.href)
      address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const protocols = ['nemodoc']
      if (token) protocols.push('share.' + token)
      if (viewOnly) protocols.push('observe')
      const socket = new WebSocket(address, protocols)
      socketRef.current = socket
      socket.binaryType = 'arraybuffer'
      const heartbeat = () => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send('heartbeat')
          socket.send('p:' + JSON.stringify({ scope: scope.current }))
        }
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
      let activityTimer: number | undefined
      let latestActivity: Activity | null = null
      let lastActivity = 0
      function publishActivity() {
        activityTimer = undefined
        if (socket.readyState !== WebSocket.OPEN || (latestActivity && !activityInScope(latestActivity, scope.current))) return
        lastActivity = performance.now()
        socket.send('p:' + JSON.stringify({ activity: latestActivity }))
      }
      sendActivity.current = activity => {
        latestActivity = activity
        if (activityTimer !== undefined) return
        const wait = 165 - (performance.now() - lastActivity)
        if (wait <= 0) publishActivity()
        else activityTimer = window.setTimeout(publishActivity, wait)
      }

      function nextEdit() {
        unsaved.add(++sequence)
        setStatus('Saving')
        return sequence
      }

      function showSaveStatus() {
        if (editing && initialized) setStatus(unsaved.size ? 'Saving' : checkpointed ? 'Saved' : 'Live')
      }

      sendBoard.current = (target, command) => {
        if (!editing || !initialized || socket.readyState !== WebSocket.OPEN) {
          setBoardNotice('The connection is unavailable. Reopen the document before drawing again.')
          return
        }
        setBoardNotice('')
        const number = nextEdit()
        if (command.action !== 'create-board') setPendingBoard(pending => [...pending, { sequence: number, boardId: target, command }])
        socket.send(JSON.stringify({ type: 'board-command', boardId: target, sequence: number, command }))
      }

      sendReview.current = command => {
        if (!editing || !initialized || socket.readyState !== WebSocket.OPEN) {
          setReviewError('Reopen the document before commenting again.')
          return false
        }
        setReviewError('')
        socket.send(JSON.stringify({ type: 'review-command', sequence: nextEdit(), command }))
        return true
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
        if (message.type === 'activity') setActivities(previous => {
          if (message.activity && activityInScope(message.activity, scope.current)) {
            return { ...previous, [message.id]: { activity: message.activity, expires: Date.now() + 8000 } }
          }
          if (!previous[message.id]) return previous
          const active = { ...previous }
          delete active[message.id]
          return active
        })
        if (message.type === 'board-snapshot') setBoards(message.boards)
        if (message.type === 'board-created') {
          setBoards(previous => [...previous, message.board])
          if (message.sequence !== undefined) {
            setBoardId(message.board.id)
            setBoardName('')
          }
        }
        if (message.type === 'review-snapshot') setThreads(message.threads)
        if (message.type === 'review-change') {
          const thread: ReviewThread = message.thread
          setThreads(previous => previous.some(item => item.id === thread.id)
            ? previous.map(item => item.id === thread.id ? thread : item) : [...previous, thread])
        }
        if (message.type === 'review-rejected') {
          unsaved.delete(message.sequence)
          setReviewError(message.error)
          showSaveStatus()
        }
        if (message.type === 'board-change') {
          const update: BoardChange = message.change
          if (message.sequence !== undefined) setPendingBoard(pending => pending.filter(edit => edit.sequence !== message.sequence))
          setBoards(previous => previous.map(item => item.id === message.boardId ? { ...item, objects: applyBoardChange(item.objects, update) } : item))
        }
        if (message.type === 'board-rejected') {
          unsaved.delete(message.sequence)
          setPendingBoard(pending => pending.filter(edit => edit.sequence !== message.sequence))
          setBoardNotice(message.error)
          showSaveStatus()
        }
        if (message.type === 'admitted') {
          if (message.connection) connectionId.current = message.connection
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
          setNotice(viewOnly ? 'Read-only on this device.' : message.seatRequested ? 'Editor seat granted.' :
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
        window.clearTimeout(activityTimer)
        setRequestingSeat(false)
        editing = false
        connectionId.current = ''
        setEditable(false)
        setParticipants([])
        setActivities({})
        setPendingBoard([])
        setStatus(event.code === 4003 ? 'Access changed' : 'Disconnected')
        if (event.code === 4003) {
          imageCache.clear()
          setAccessRevoked(true)
          setDocument(null)
          setBoards([])
        }
        if (event.code === 4010) setNotice('Your editing connection expired. Refresh the page to rejoin.')
      }
      return () => {
        window.clearInterval(heartbeatTimer)
        window.clearTimeout(activityTimer)
        window.removeEventListener('pagehide', leave)
        socket.onopen = null
        socket.onmessage = null
        socket.onclose = null
        socket.close()
        shared.destroy()
        socketRef.current = null
        sendBoard.current = null
        sendReview.current = null
        sendActivity.current = null
        connectionId.current = ''
      }
    }
  }, [doc.id, token, imageCache, viewOnly])

  if (accessRevoked) return <Layout status="Access changed">
    <h1>Document unavailable</h1>
    <p>Your access changed and the live document was closed.</p>
    <a href="/">Back to documents</a>
  </Layout>

  return <Layout status={status} wide={view !== 'Document'}>
    <h1>{doc.title}</h1>
    <p role="status">{notice}</p>
    {error && <p role="alert">{error}</p>}
    {doc.role === 'owner' && !viewOnly && <div className="document-actions">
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
    {doc.role === 'owner' && !viewOnly && <ParticipantAccess documentId={doc.id} />}
    {!viewOnly && !editable && role !== 'viewer' && status === 'Read-only' && <button type="button" disabled={requestingSeat} onClick={() => {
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
        <div hidden={view === 'Full board'}><DocumentEditor document={document} editable={editable && !viewOnly} title={doc.title} images={imageAccess}
          peers={textPeers} onTextActivity={view !== 'Full board' ? position => sendActivity.current?.(position ? { surface: 'text', position } : null) : undefined}
          review={{ threads, participants, error: reviewError, send: command => sendReview.current?.(command) ?? false }} /></div>
        <div hidden={view === 'Document'}>
          {boardNotice && <p role="status">{boardNotice}</p>}
          {board && <>
            <div className="toolbar" role="group" aria-label="Boards">
              <select aria-label="Active board" value={board.id} onChange={event => { setBoardId(event.target.value); setBoardNotice('') }}>
                {boards.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {editable && !viewOnly && boards.length < maxBoards && <form onSubmit={event => {
                event.preventDefault()
                if (boardName.trim()) sendBoard.current?.(board.id, { action: 'create-board', name: boardName })
              }}>
                <input aria-label="Board name" value={boardName} maxLength={48} onChange={event => setBoardName(event.target.value)} placeholder="Board name" required />
                <button>Add board</button>
              </form>}
              {boards.length === maxBoards && <span>Board limit reached (3 of 3)</span>}
            </div>
            <Whiteboard key={board.id} name={board.name} objects={board.objects} pending={pendingBoard.filter(edit => edit.boardId === board.id)} editable={editable && !viewOnly}
              peers={peerActivity.flatMap(({ id, name, activity }) => activity.surface === 'board' && activity.boardId === board.id
                ? [{ id, name, point: activity.point, tool: activity.tool }] : [])}
              onPointer={view !== 'Document' ? pointer => sendActivity.current?.(pointer ? { surface: 'board', boardId: board.id, ...pointer } : null) : undefined}
              onCommand={command => sendBoard.current?.(board.id, command)} />
          </>}
        </div>
      </div>
    </> : <p>Waiting for room access.</p>}
  </Layout>
}

const root = document.getElementById('root')
if (!root) throw new Error('The application root element is missing.')

const returning = new URLSearchParams(location.search).has('signed-in')
const destination = returning ? sessionStorage.getItem('nemodoc-signin-return') : null
if (returning) sessionStorage.removeItem('nemodoc-signin-return')
if (destination?.startsWith('?document=')) history.replaceState(null, '', '/' + destination)
else if (returning) history.replaceState(null, '', '/')
createRoot(root).render(<StrictMode><App /></StrictMode>)
