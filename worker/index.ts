import { DurableObject } from 'cloudflare:workers'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { createDemoDocument } from '../src/demo'
import { firstBoardId, maxBoardCoordinate, maxBoards, type Board, type BoardObject } from '../src/board-model'
import { activityInScope, type Activity, type PresenceScope } from '../src/presence-model'
import { applyBoardCommand, boardObjects } from './board-commands'
import { imageUploadTimeout, readImage } from './images'
import { applyReview, relative, reviewFor, type StoredThread } from './reviews'
import { TokenBucket } from './rate-limit'
import { Directory, cookie, googleStart, googleCallback, sessionCookie, type Actor, type DocumentInfo, type GoogleSettings } from './identity'

export { Directory }

interface Env extends GoogleSettings {
  ROOMS: DurableObjectNamespace<CollaborationRoom>
  DIRECTORY: DurableObjectNamespace<Directory>
}

type Role = 'owner' | 'editor' | 'viewer'
type AccessRule = 'link' | 'viewer' | 'blocked'
type KnownParticipant = Pick<Actor, 'name' | 'signedIn'> & { rule: AccessRule }
type RoomInfo = DocumentInfo & { owner: string; trashed: boolean; share: { token: string; role: 'editor' | 'viewer'; signIn: boolean } | null }
type Client = { id: string; actor: Actor; token: string; role: Role; editing: boolean; observe: boolean; downgraded?: boolean; sequence: number; tokens: number; refill: number; expires: number; scope: PresenceScope; activity?: Activity; activityAt?: number }
const joinTimeout = 8000
const idleTimeout = 90000
const editorLimit = 5
const maxUpdate = 64 * 1024
// A swipe can carry one UUID for every object on the board.
const maxBoardCommand = 96 * 1024
const maxCheckpoint = 512 * 1024
const participantPrefix = 'participant:'
const failure = (error: string, status: number) => Response.json({ error }, { status })
const throttled = (resource: string, seconds: number) => Response.json({ error: `${resource}. Try again in ${seconds} seconds.` }, {
  status: 429, headers: { 'Retry-After': String(seconds), 'Cache-Control': 'no-store' },
})

class InvalidBody extends Error {}

async function readBody<T>(request: Request): Promise<T> {
  const reader = request.body?.getReader()
  if (!reader) throw new InvalidBody()
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 4096) {
        await reader.cancel()
        throw new InvalidBody()
      }
      text += decoder.decode(value, { stream: true })
    }
    const parsed = JSON.parse(text + decoder.decode())
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new InvalidBody()
    return parsed as T
  } catch {
    throw new InvalidBody()
  } finally {
    reader.releaseLock()
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname
    const directory = env.DIRECTORY.getByName('directory')
    try {
      if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) return failure('Origin not allowed', 403)
      if (path === '/api/auth/google' && request.method === 'GET') return googleStart(url, env)
      if (path === '/api/auth/google/callback' && request.method === 'GET') return await googleCallback(request, url, env, directory)

      const key = sessionCookie(request, 'nd_session')
      const actor = key ? await directory.session(key) : null
      if (path === '/api/session' && request.method === 'GET') return Response.json({ actor }, { headers: { 'Cache-Control': 'no-store' } })
      if (path === '/api/session' && request.method === 'DELETE') {
        if (key) await directory.signOut(key)
        return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(url, 'nd_session', '', 0) } })
      }
      if (path === '/api/guest' && request.method === 'POST') {
        if (actor) return Response.json({ actor })
        const { name, id, share } = await readBody<{ name?: string; id?: string; share?: string }>(request)
        if (typeof name !== 'string' || !name.trim() || name.trim().length > 60 ||
            typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || typeof share !== 'string') return failure('Enter a guest name and use a valid share link', 400)
        const guest: Actor = { id: 'guest:' + crypto.randomUUID(), name: name.trim(), signedIn: false, canCreate: false }
        if (!await env.ROOMS.getByName(id).access(guest, share)) return failure('This link is unavailable or requires Google sign-in', 403)
        const session = await directory.createSession(guest)
        return Response.json({ actor: guest }, { headers: { 'Set-Cookie': cookie(url, 'nd_session', session, 7 * 86400) } })
      }
      if (!actor) return failure('Sign in or open a share link as a guest', 401)

      if (path === '/api/documents' && request.method === 'GET') {
        const list = await directory.list(actor.id, (url.searchParams.get('q') ?? '').trim().slice(0, 100))
        const verified = await Promise.all(list.map(async item => {
          if (!item.shared) return item
          const room = env.ROOMS.getByName(item.id)
          return await room.rememberedAccess(actor) ? item : null
        }))
        return Response.json(verified.filter(Boolean), { headers: { 'Cache-Control': 'no-store' } })
      }
      if (path === '/api/documents' && request.method === 'POST') {
        if (!actor.canCreate) return failure('Only the configured owner can create documents', 403)
        const { title } = await readBody<{ title?: string }>(request)
        if (title !== undefined && typeof title !== 'string') return failure('Enter a valid title', 400)
        const id = crypto.randomUUID()
        await env.ROOMS.getByName(id).initialize(id, actor, title?.trim().slice(0, 100) || 'Untitled document')
        return Response.json({ id }, { status: 201 })
      }

      const assetPath = /^\/api\/documents\/([a-f0-9-]{36})\/images(?:\/([a-f0-9-]{36}))?$/.exec(path)
      if (assetPath) {
        const [, documentId, imageId] = assetPath
        const room = env.ROOMS.getByName(documentId)
        const token = request.headers.get('X-Nemo-Share') ?? ''
        if (request.method === 'GET' && imageId) return room.readAsset(actor, token, imageId)
        if (request.method === 'POST' && !imageId) {
          const connection = request.headers.get('X-Nemo-Connection') ?? ''
          const permit = await room.beginAssetUpload(actor, connection)
          if ('retry' in permit && permit.retry) return throttled('Image uploads are busy', permit.retry)
          if (!permit.id) return failure('An active editor seat is required', 403)
          try {
            const image = await readImage(request)
            if (!image) return failure('Choose a PNG or JPEG up to 1 MiB and 2048 pixels per side', 400)
            return await room.storeAsset(actor, connection, image)
          } finally {
            await room.finishAssetUpload(permit.id)
          }
        }
      }

      const match = /^\/api\/documents\/([a-f0-9-]{36})(?:\/(open|socket|access))?$/.exec(path)
      if (!match) return failure('Not found', 404)
      const [, id, action] = match
      const room = env.ROOMS.getByName(id)
      if (action === 'open' && request.method === 'POST') {
        const { share } = await readBody<{ share?: string }>(request)
        const result = await room.open(actor, typeof share === 'string' ? share : '')
        if (result?.role !== 'owner' && result && actor.signedIn) await directory.remember(actor.id, id)
        return result ? Response.json(result, { headers: { 'Cache-Control': 'no-store' } }) : failure('Document unavailable', 403)
      }
      if (action === 'socket' && request.method === 'GET') {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || request.headers.get('Origin') !== url.origin) {
          return failure('Same-origin WebSocket upgrade required', 403)
        }
        const protocols = request.headers.get('Sec-WebSocket-Protocol')?.split(',').map(value => value.trim()) ?? []
        if (!protocols.includes('nemodoc')) return failure('Unsupported protocol', 400)
        return room.fetch(new Request(url, { headers: {
          Upgrade: 'websocket', 'X-Nemo-Actor': JSON.stringify(actor), 'X-Nemo-Share': protocols.find(value => value.startsWith('share.'))?.slice(6) ?? '',
          'X-Nemo-Observe': protocols.includes('observe') ? '1' : '0',
        } }))
      }
      if (action === 'access' && request.method === 'GET') {
        const participants = await room.listAccess(actor)
        return participants ? Response.json(participants, { headers: { 'Cache-Control': 'no-store' } }) : failure('Owner access required', 403)
      }
      if (action === 'access' && request.method === 'PATCH') {
        const { participantId, rule } = await readBody<{ participantId?: unknown; rule?: unknown }>(request)
        if (typeof participantId !== 'string' || (rule !== 'link' && rule !== 'viewer' && rule !== 'blocked')) {
          return failure('Choose a participant and a valid access rule', 400)
        }
        const result = await room.setAccess(actor, participantId, rule)
        if (result === 'forbidden') return failure('Owner access required', 403)
        if (result === 'unknown') return failure('Participant not found', 404)
        return new Response(null, { status: 204 })
      }
      if (!action && request.method === 'PATCH') {
        const change = await readBody<{ title?: string; role?: string; signIn?: boolean; trashed?: boolean }>(request)
        const result = await room.configure(actor, change)
        return result ? Response.json(result) : failure('Owner access required', 403)
      }
      return failure('Not found', 404)
    } catch (error) {
      if (error instanceof InvalidBody) return failure('Send a JSON object of up to 4 KB', 400)
      return failure('The request could not be completed. Try again.', 503)
    }
  },
} satisfies ExportedHandler<Env>

export class CollaborationRoom extends DurableObject<Env> {
  private document = createDemoDocument()
  private boards = new Map<string, { name: string; state: ReturnType<typeof boardObjects> }>()
  private boardDirty = false
  private reviews = new Map<string, StoredThread>()
  private reviewsDirty = false
  private imageReads = new TokenBucket(80, 250)
  private roomImageReads = new TokenBucket(200, 50)
  private imageUploads = new TokenBucket(3, 10_000)
  private roomImageUploads = new TokenBucket(6, 3_000)
  private activeUploads = new Map<string, { actor: string; expiry: number }>()
  private reviewWrites = new TokenBucket(5, 3_000)
  private presenceUpdates = new TokenBucket(5, 160)
  private roomPresenceUpdates = new TokenBucket(36, 28)
  private info?: RoomInfo
  private grants: Record<string, string> = {}
  private knownParticipants = new Map<string, KnownParticipant>()
  private clients = new Map<WebSocket, Client>()
  private dirty = new Map<WebSocket, number>()
  private timer?: ReturnType<typeof setTimeout>
  private saving = false

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      this.info = await ctx.storage.get<RoomInfo>('info')
      this.grants = await ctx.storage.get<Record<string, string>>('grants') ?? {}
      for (const [key, participant] of await ctx.storage.list<KnownParticipant>({ prefix: participantPrefix })) {
        this.knownParticipants.set(key.slice(participantPrefix.length), participant)
      }
      const snapshot = await ctx.storage.get<Uint8Array>('snapshot')
      const boards = await ctx.storage.get<Board[]>('boards') ?? [
        { id: firstBoardId, name: 'Board 1', objects: await ctx.storage.get<BoardObject[]>('board') ?? [] },
      ]
      for (const { id, name, objects } of boards) this.boards.set(id, { name, state: boardObjects(objects) })
      for (const thread of await ctx.storage.get<StoredThread[]>('reviews') ?? []) this.reviews.set(thread.id, thread)
      if (snapshot) {
        this.document.destroy()
        this.document = new Y.Doc()
        Y.applyUpdate(this.document, snapshot)
      }
    })
  }

  async initialize(id: string, actor: Actor, title: string) {
    if (this.info) throw new Error('Document already exists')
    const now = Date.now()
    this.info = { id, owner: actor.id, title, createdAt: now, updatedAt: now, lastEditedBy: actor.name, lastEditedById: actor.id, trashed: false, share: null }
    await this.ctx.storage.put({ info: this.info, snapshot: Y.encodeStateAsUpdate(this.document) })
    await this.project()
  }

  private async project() {
    if (this.info) await this.env.DIRECTORY.getByName('directory').project(this.info, this.info.owner, this.info.trashed)
  }

  async rememberedAccess(actor: Actor) {
    return !!this.roleFor(actor, '')
  }

  async access(actor: Actor, token: string) {
    return this.roleFor(actor, token)
  }

  private roleFor(actor: Actor, token: string): Role | null {
    const info = this.info
    if (!info || info.trashed) return null
    if (actor.id === info.owner) return 'owner'
    if (!info.share || (info.share.signIn && !actor.signedIn)) return null
    if (token !== info.share.token && this.grants[actor.id] !== info.share.token) return null
    const rule = this.knownParticipants.get(actor.id)?.rule
    if (rule === 'blocked') return null
    return rule === 'viewer' ? 'viewer' : info.share.role
  }

  private rememberParticipant(actor: Actor) {
    if (actor.id === this.info?.owner) return
    const previous = this.knownParticipants.get(actor.id)
    if (previous?.name === actor.name) return
    const participant: KnownParticipant = { name: actor.name, signedIn: actor.signedIn, rule: previous?.rule ?? 'link' }
    this.knownParticipants.set(actor.id, participant)
    return this.ctx.storage.put(participantPrefix + actor.id, participant)
  }

  async readAsset(actor: Actor, token: string, id: string) {
    if (!this.roleFor(actor, token)) return failure('Document unavailable', 403)
    const retry = this.imageReads.take(actor.id) || this.roomImageReads.take('room')
    if (retry) return throttled('Image requests are busy', retry)
    const image = await this.ctx.storage.get<{ bytes: Uint8Array<ArrayBuffer>; type: string }>('image:' + id)
    if (!this.roleFor(actor, token)) return failure('Document unavailable', 403)
    if (!image) return failure('Image unavailable', 404)
    return new Response(image.bytes, { headers: { 'Content-Type': image.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  }

  private canUpload(actor: Actor, connection: string) {
    return [...this.clients].some(([socket, client]) => client.id === connection && client.actor.id === actor.id
      && socket.readyState === WebSocket.OPEN && client.expires > Date.now() && client.editing
      && this.roleFor(actor, client.token) === client.role)
  }

  async beginAssetUpload(actor: Actor, connection: string) {
    if (!this.canUpload(actor, connection)) return {}
    const now = Date.now()
    for (const [id, upload] of this.activeUploads) if (upload.expiry <= now) this.activeUploads.delete(id)
    if (this.activeUploads.size >= 4 || [...this.activeUploads.values()].some(upload => upload.actor === actor.id)) return { retry: 2 }
    const retry = this.imageUploads.take(actor.id, now) || this.roomImageUploads.take('room', now)
    if (retry) return { retry }
    const id = crypto.randomUUID()
    this.activeUploads.set(id, { actor: actor.id, expiry: now + imageUploadTimeout + 5000 })
    return { id }
  }

  async finishAssetUpload(id: string) {
    this.activeUploads.delete(id)
  }

  async storeAsset(actor: Actor, connection: string, image: NonNullable<Awaited<ReturnType<typeof readImage>>>) {
    return this.ctx.storage.transaction(async txn => {
      const used = await txn.get<number>('image-bytes') ?? 0
      if (!await this.canUpload(actor, connection)) return failure('An active editor seat is required', 403)
      if (used + image.bytes.byteLength > 8 * 1024 * 1024) return failure('This document has reached its image storage limit', 413)
      const id = crypto.randomUUID()
      await txn.put({ ['image:' + id]: image, 'image-bytes': used + image.bytes.byteLength })
      return Response.json({ id, width: image.width, height: image.height }, { status: 201 })
    })
  }

  async listAccess(actor: Actor) {
    if (actor.id !== this.info?.owner || this.info.trashed) return null
    return Array.from(this.knownParticipants, ([id, participant]) => ({ id, ...participant }))
  }

  async setAccess(actor: Actor, id: string, rule: AccessRule) {
    if (actor.id !== this.info?.owner || this.info.trashed) return 'forbidden'
    const participant = this.knownParticipants.get(id)
    if (!participant) return 'unknown'
    if (participant.rule !== rule) {
      const updated = { ...participant, rule }
      this.knownParticipants.set(id, updated)
      const stored = this.ctx.storage.put(participantPrefix + id, updated)
      this.refreshClientAccess()
      await stored
    }
    return 'updated'
  }

  async open(actor: Actor, token: string) {
    const role = this.roleFor(actor, token)
    if (!role || !this.info) return null
    const remembered = this.rememberParticipant(actor)
    if (actor.signedIn && role !== 'owner' && token === this.info.share?.token && this.grants[actor.id] !== token) {
      this.grants[actor.id] = token
      await this.ctx.storage.put('grants', this.grants)
    }
    await remembered
    const { owner: _owner, lastEditedById: _lastEditedById, share, ...info } = this.info
    return { ...info, role, share: role === 'owner' ? share : null }
  }

  async configure(actor: Actor, change: { title?: string; role?: string; signIn?: boolean; trashed?: boolean }) {
    if (!this.info || this.info.owner !== actor.id || this.info.trashed) return null
    if (typeof change.title === 'string' && change.title.trim()) this.info.title = change.title.trim().slice(0, 100)
    if (change.role === 'viewer' || change.role === 'editor') {
      this.info.share = { token: this.info.share?.token ?? crypto.randomUUID(), role: change.role, signIn: change.signIn === true }
    } else if (change.role === 'private') {
      this.info.share = null
      this.grants = {}
    }
    if (change.trashed === true) this.info.trashed = true
    const stored = this.ctx.storage.put({ info: this.info, grants: this.grants })
    this.refreshClientAccess()
    await stored
    await this.project()
    return this.info.trashed ? { trashed: true } : this.open(actor, '')
  }

  private refreshClientAccess() {
    for (const [socket, client] of this.clients) {
      const role = this.roleFor(client.actor, client.token)
      if (socket.readyState !== WebSocket.OPEN) continue
      if (!role) {
        this.clients.delete(socket)
        socket.close(4003, 'Access changed')
      } else if (role !== client.role) {
        const reset = client.editing && role === 'viewer'
        client.role = role
        client.editing = role !== 'viewer' && client.editing
        client.downgraded = reset || client.downgraded
        socket.send(JSON.stringify({ type: 'admitted', role, editing: client.editing, changed: true, reset, sequence: client.sequence }))
        if (reset) {
          socket.send(Y.encodeStateAsUpdate(this.document))
          socket.send(JSON.stringify({ type: 'board-snapshot', boards: this.boardSnapshot() }))
        }
      }
    }
    this.broadcastPresence()
  }

  async fetch(request: Request) {
    const actor = JSON.parse(request.headers.get('X-Nemo-Actor')!) as Actor
    const token = request.headers.get('X-Nemo-Share') ?? ''
    const role = this.roleFor(actor, token)
    if (!role) return failure('Document unavailable', 403)
    this.pruneClients()
    if (this.clients.size >= 15) {
      const { 0: remote, 1: socket } = new WebSocketPair()
      socket.accept()
      socket.send(JSON.stringify({ type: 'capacity' }))
      socket.close(4009, 'Room full')
      return new Response(null, { status: 101, webSocket: remote, headers: { 'Sec-WebSocket-Protocol': 'nemodoc' } })
    }

    const observe = request.headers.get('X-Nemo-Observe') === '1'
    const editing = !observe && role !== 'viewer' && this.editorCount() < editorLimit
    const { 0: remote, 1: socket } = new WebSocketPair()
    socket.binaryType = 'arraybuffer'
    socket.accept()
    const now = Date.now()
    const client: Client = { id: crypto.randomUUID(), actor, token, role, editing, observe, sequence: 0, tokens: 40, refill: now,
      expires: now + joinTimeout, scope: { text: false } }
    this.clients.set(socket, client)
    const remove = () => {
      if (this.clients.delete(socket)) this.broadcastPresence()
    }
    socket.addEventListener('close', remove)
    socket.addEventListener('error', remove)
    socket.addEventListener('message', event => this.receive(socket, client, event.data))
    const remembered = this.rememberParticipant(actor)
    if (remembered) this.ctx.waitUntil(remembered)
    socket.send(JSON.stringify({ type: 'admitted', role, editing, connection: client.id, saved: !this.dirty.size && !this.saving }))
    socket.send(Y.encodeStateAsUpdate(this.document))
    socket.send(JSON.stringify({ type: 'board-snapshot', boards: this.boardSnapshot() }))
    socket.send(JSON.stringify({ type: 'review-snapshot', threads: [...this.reviews.values()].map(thread => reviewFor(thread, actor)) }))
    this.broadcastPresence()
    return new Response(null, { status: 101, webSocket: remote, headers: { 'Sec-WebSocket-Protocol': 'nemodoc' } })
  }

  private pruneClients() {
    const now = Date.now()
    const count = this.clients.size
    for (const [socket, client] of this.clients) {
      if (socket.readyState === WebSocket.OPEN && client.expires > now) continue
      this.clients.delete(socket)
      if (socket.readyState === WebSocket.OPEN) socket.close(4010, 'Room connection expired')
    }
    if (this.clients.size !== count) this.broadcastPresence()
  }

  private boardSnapshot(): Board[] {
    return Array.from(this.boards, ([id, { name, state }]) => ({ id, name, objects: [...state.objects.values()] }))
  }

  private editorCount() {
    return [...this.clients.values()].filter(client => client.editing).length
  }

  private broadcast(message: string | Uint8Array, sender?: WebSocket) {
    for (const [peer, client] of this.clients) {
      if (peer === sender || peer.readyState !== WebSocket.OPEN || this.roleFor(client.actor, client.token) !== client.role) continue
      try { peer.send(message) } catch { this.clients.delete(peer) }
    }
  }

  private broadcastPresence() {
    const participants = [...this.clients.entries()]
      .filter(([socket, client]) => socket.readyState === WebSocket.OPEN && this.roleFor(client.actor, client.token) === client.role)
      .map(([, client]) => ({ id: client.id, name: client.actor.name, editing: client.editing }))
    this.broadcast(JSON.stringify({ type: 'presence', participants }))
  }

  private acceptEdit(socket: WebSocket, client: Client, sequence: number) {
    client.sequence = sequence
    this.info!.updatedAt = Date.now()
    this.info!.lastEditedBy = client.actor.name
    this.info!.lastEditedById = client.actor.id
    this.dirty.set(socket, sequence)
    this.scheduleSave()
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'accepted', sequence }))
  }

  private receivePresence(socket: WebSocket, client: Client, data: string, now: number) {
    if (data.length > 1800 || this.roleFor(client.actor, client.token) !== client.role || this.presenceUpdates.take(client.id, now)) return
    let frame
    try { frame = JSON.parse(data) } catch { return }
    if (typeof frame?.scope?.text === 'boolean') {
      const scope: PresenceScope = { text: frame.scope.text, boardId: this.boards.has(frame.scope.boardId) ? frame.scope.boardId : undefined }
      if (client.scope.text === scope.text && client.scope.boardId === scope.boardId) return
      client.scope = scope
      if (client.activity && !activityInScope(client.activity, scope)) this.publishActivity(socket, client, undefined, now)
      for (const [peer, state] of this.clients) {
        if (peer === socket || !state.activity || (state.activityAt ?? 0) < now - 8000 || peer.readyState !== WebSocket.OPEN
            || this.roleFor(state.actor, state.token) !== state.role || !activityInScope(state.activity, scope)) continue
        socket.send(JSON.stringify({ type: 'activity', id: state.id, activity: state.activity }))
      }
      return
    }
    if (this.roomPresenceUpdates.take('room', now)) return
    const value = frame?.activity
    let activity: Activity | undefined
    if (value?.surface === 'board' && this.boards.has(value.boardId) && Array.isArray(value.point) && value.point.length === 2
        && value.point.every((item: unknown) => typeof item === 'number' && Number.isFinite(item) && Math.abs(item) <= maxBoardCoordinate)
        && typeof value.tool === 'string' && /^[A-Za-z ]{1,24}$/.test(value.tool)) {
      activity = { surface: 'board', boardId: value.boardId, point: value.point, tool: value.tool }
    } else if (value?.surface === 'text' && relative(value.position?.from) && relative(value.position?.to)) {
      activity = { surface: 'text', position: { from: value.position.from, to: value.position.to } }
    } else if (value !== null) return
    if (activity && !activityInScope(activity, client.scope)) return
    this.publishActivity(socket, client, activity, now)
  }

  private publishActivity(socket: WebSocket, client: Client, activity: Activity | undefined, now: number) {
    const previous = client.activity
    client.activity = activity
    client.activityAt = now
    for (const [peer, state] of this.clients) {
      if (peer === socket || peer.readyState !== WebSocket.OPEN || this.roleFor(state.actor, state.token) !== state.role) continue
      const next = activity && activityInScope(activity, state.scope) ? activity : null
      if (!next && (!previous || !activityInScope(previous, state.scope))) continue
      try { peer.send(JSON.stringify({ type: 'activity', id: client.id, activity: next })) } catch { this.clients.delete(peer) }
    }
  }

  private receive(socket: WebSocket, client: Client, message: unknown) {
    const now = Date.now()
    if (this.clients.get(socket) !== client || client.expires <= now) {
      this.clients.delete(socket)
      return socket.close(4010, 'Room connection expired')
    }
    client.expires = now + idleTimeout
    if (typeof message === 'string' && message.startsWith('p:')) return this.receivePresence(socket, client, message.slice(2), now)
    client.tokens = Math.min(40, client.tokens + (now - client.refill) / 100)
    client.refill = now
    if (client.tokens < 1) return socket.close(4008, 'Update rate exceeded')
    client.tokens -= 1
    if (message === 'heartbeat') return this.pruneClients()
    if (message === 'seat') {
      const role = this.roleFor(client.actor, client.token)
      if (!role) return socket.close(4003, 'Access changed')
      this.pruneClients()
      if (client.observe || role === 'viewer' || (!client.editing && this.editorCount() >= editorLimit)) {
        socket.send(JSON.stringify({ type: 'seat-unavailable', reason: client.observe || role === 'viewer' ? 'read-only' : 'full' }))
        return
      }
      client.editing = true
      client.downgraded = false
      socket.send(JSON.stringify({ type: 'admitted', role, editing: true, seatRequested: true, saved: !this.dirty.size && !this.saving }))
      this.broadcastPresence()
      return
    }
    if (!client.editing && client.downgraded) return
    if (!client.editing || this.roleFor(client.actor, client.token) !== client.role) {
      return socket.close(4003, 'Write access denied')
    }
    try {
      if (typeof message === 'string') {
        if (message.length > maxBoardCommand) return socket.close(1009, 'Update is too large')
        const frame = JSON.parse(message)
        if (frame?.sequence !== client.sequence + 1) return socket.close(1008, 'Invalid edit sequence')
        if (frame.type === 'review-command') {
          if (message.length > 4096) return socket.close(1009, 'Comment is too large')
          const retry = this.reviewWrites.take(client.actor.id)
          if (retry) {
            client.sequence = frame.sequence
            socket.send(JSON.stringify({ type: 'review-rejected', sequence: frame.sequence, error: `Comments are being added too quickly. Try again in ${retry} seconds.` }))
            return
          }
          const result = applyReview(this.reviews, frame.command, client.actor, id => {
            for (const [peer, participant] of this.clients) {
              if (participant.id === id && peer.readyState === WebSocket.OPEN && this.roleFor(participant.actor, participant.token)) return participant.actor
            }
          })
          if (!result.thread) {
            client.sequence = frame.sequence
            socket.send(JSON.stringify({ type: 'review-rejected', sequence: frame.sequence, error: result.error }))
            return
          }
          this.reviewsDirty = true
          this.acceptEdit(socket, client, frame.sequence)
          for (const [peer, participant] of this.clients) {
            if (peer.readyState !== WebSocket.OPEN || this.roleFor(participant.actor, participant.token) !== participant.role) continue
            try { peer.send(JSON.stringify({ type: 'review-change', thread: reviewFor(result.thread, participant.actor) })) } catch { this.clients.delete(peer) }
          }
          return
        }
        if (frame.type !== 'board-command') return socket.close(1008, 'Invalid edit command')
        const rejectBoard = (error: string) => {
          client.sequence = frame.sequence
          socket.send(JSON.stringify({ type: 'board-rejected', sequence: frame.sequence, error }))
        }
        if (frame.command?.action === 'create-board') {
          const name = typeof frame.command.name === 'string' ? frame.command.name.trim() : ''
          if (!name || name.length > 48) return rejectBoard('Enter a board name up to 48 characters.')
          if (this.boards.size >= maxBoards) return rejectBoard('This document already has three boards.')
          const id = crypto.randomUUID()
          this.boards.set(id, { name, state: boardObjects() })
          const update = { type: 'board-created', board: { id, name, objects: [] } }
          this.boardDirty = true
          this.acceptEdit(socket, client, frame.sequence)
          this.broadcast(JSON.stringify(update), socket)
          socket.send(JSON.stringify({ ...update, sequence: frame.sequence }))
          return
        }
        const boardId = frame.boardId ?? firstBoardId
        const board = this.boards.get(boardId)
        if (!board) return rejectBoard('This board is unavailable.')
        const objectCount = [...this.boards.values()].reduce((count, item) => count + item.state.objects.size, 0)
        const change = applyBoardCommand(board.state, frame.command, objectCount)
        if ('error' in change) {
          return rejectBoard(change.error)
        }
        this.boardDirty = true
        this.broadcast(JSON.stringify({ type: 'board-change', boardId, change }), socket)
        this.acceptEdit(socket, client, frame.sequence)
        socket.send(JSON.stringify({ type: 'board-change', boardId, sequence: frame.sequence, change }))
        return
      }
      if (!(message instanceof ArrayBuffer) || message.byteLength > maxUpdate) return socket.close(1009, 'Update is too large')
      const frame = decoding.createDecoder(new Uint8Array(message))
      const sequence = decoding.readVarUint(frame)
      if (sequence !== client.sequence + 1) return socket.close(1008, 'Invalid update sequence')
      const update = decoding.readTailAsUint8Array(frame)
      const trial = new Y.Doc()
      try {
        Y.applyUpdate(trial, Y.encodeStateAsUpdate(this.document))
        Y.applyUpdate(trial, update)
        if (Y.encodeStateAsUpdate(trial).byteLength > maxCheckpoint) return socket.close(1009, 'Document storage limit reached')
      } finally {
        trial.destroy()
      }
      Y.applyUpdate(this.document, update)
      this.broadcast(update, socket)
      this.acceptEdit(socket, client, sequence)
    } catch {
      socket.close(1003, 'Invalid update')
    }
  }

  private scheduleSave() {
    if (!this.timer && !this.saving) this.timer = setTimeout(() => void this.flush(), 5000)
  }

  private async flush() {
    this.timer = undefined
    this.saving = true
    const batch = this.dirty
    this.dirty = new Map()
    const boardChanged = this.boardDirty
    this.boardDirty = false
    const reviewsChanged = this.reviewsDirty
    this.reviewsDirty = false
    try {
      await this.ctx.storage.put({
        info: this.info!, snapshot: Y.encodeStateAsUpdate(this.document),
        ...(boardChanged ? { boards: this.boardSnapshot() } : {}),
        ...(reviewsChanged ? { reviews: [...this.reviews.values()] } : {}),
      })
      for (const [socket, sequence] of batch) {
        if (socket.readyState === WebSocket.OPEN) {
          try { socket.send(JSON.stringify({ type: 'saved', sequence })) } catch { this.clients.delete(socket) }
        }
      }
      this.ctx.waitUntil(this.project().catch(() => undefined))
    } catch {
      this.boardDirty ||= boardChanged
      this.reviewsDirty ||= reviewsChanged
      for (const [socket, sequence] of batch) {
        if (!this.dirty.has(socket)) this.dirty.set(socket, sequence)
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'save-error' }))
      }
    } finally {
      this.saving = false
      if (this.dirty.size) this.scheduleSave()
    }
  }
}
