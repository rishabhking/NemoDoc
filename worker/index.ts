import { DurableObject } from 'cloudflare:workers'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as sync from 'y-protocols/sync'
import { collaborationPath, createDemoDocument, demoRoom, isLoopback } from '../src/demo'

interface Env {
  ROOMS: DurableObjectNamespace<CollaborationRoom>
}

const syncMessage = 0
const maxMessageBytes = 64 * 1024

export default {
  fetch(request, env) {
    const url = new URL(request.url)

    if (!import.meta.env.DEV || !isLoopback(url.hostname) || url.pathname !== `${collaborationPath}/${demoRoom}`) {
      return new Response('Not found', { status: 404 })
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required', { status: 426 })
    }

    if (request.headers.get('Origin') !== url.origin) {
      return new Response('Origin not allowed', { status: 403 })
    }

    return env.ROOMS.getByName(demoRoom).fetch(request)
  },
} satisfies ExportedHandler<Env>

export class CollaborationRoom extends DurableObject<Env> {
  private readonly document = createDemoDocument()
  private readonly clients = new Set<WebSocket>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)

    this.document.on('update', (update: Uint8Array, sender: unknown) => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, syncMessage)
      sync.writeUpdate(encoder, update)

      const message = encoding.toUint8Array(encoder)
      for (const client of this.clients) {
        if (client !== sender && client.readyState === WebSocket.OPEN) {
          try {
            client.send(message)
          } catch {
            this.clients.delete(client)
          }
        }
      }
    })
  }

  fetch() {
    const { 0: client, 1: server } = new WebSocketPair()

    // The local room keeps its document in memory. Checkpointing comes before hibernation.
    server.binaryType = 'arraybuffer'
    server.accept()
    this.clients.add(server)

    const removeClient = () => this.clients.delete(server)
    server.addEventListener('close', removeClient)
    server.addEventListener('error', removeClient)
    server.addEventListener('message', (event) => this.handleMessage(server, event.data))

    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, syncMessage)
    sync.writeSyncStep1(encoder, this.document)
    server.send(encoding.toUint8Array(encoder))

    return new Response(null, { status: 101, webSocket: client })
  }

  private handleMessage(server: WebSocket, message: unknown) {
    if (!(message instanceof ArrayBuffer) || message.byteLength > maxMessageBytes) {
      server.close(1009, 'Expected a bounded binary message')
      return
    }

    try {
      const decoder = decoding.createDecoder(new Uint8Array(message))
      if (decoding.readVarUint(decoder) !== syncMessage) return

      const response = encoding.createEncoder()
      encoding.writeVarUint(response, syncMessage)
      sync.readSyncMessage(decoder, response, this.document, server)

      if (encoding.length(response) > 1) server.send(encoding.toUint8Array(response))
    } catch {
      server.close(1003, 'Invalid synchronization message')
    }
  }
}
