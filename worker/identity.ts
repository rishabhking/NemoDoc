import { DurableObject } from 'cloudflare:workers'

export type Actor = { id: string; name: string; signedIn: boolean; canCreate: boolean }
export type DocumentInfo = { id: string; title: string; createdAt: number; updatedAt: number; lastEditedBy: string; lastEditedById?: string }
export type GoogleSettings = { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; NEMODOC_OWNER_EMAIL?: string }

export class Directory extends DurableObject<GoogleSettings> {
  private sql = this.ctx.storage.sql

  constructor(ctx: DurableObjectState, env: GoogleSettings) {
    super(ctx, env)
    this.sql.exec('CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, trashed INTEGER NOT NULL DEFAULT 0, touched INTEGER NOT NULL)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS joined (actor TEXT NOT NULL, document TEXT NOT NULL, PRIMARY KEY (actor, document))')
  }

  async session(key: string) {
    const value = await this.ctx.storage.get<{ actor: Actor; expires: number }>('session:' + key)
    return value && value.expires > Date.now() ? value.actor : null
  }

  async createSession(actor: Actor, previous?: string) {
    if (previous) await this.ctx.storage.delete('session:' + previous)
    const key = crypto.randomUUID() + crypto.randomUUID()
    await this.ctx.storage.put('session:' + key, { actor, expires: Date.now() + 7 * 86400000 })
    return key
  }

  async signOut(key: string) {
    await this.ctx.storage.delete('session:' + key)
  }

  async project(document: DocumentInfo, owner: string, trashed: boolean) {
    this.sql.exec('INSERT INTO documents VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, trashed=excluded.trashed, touched=excluded.touched',
      document.id, owner, document.title, Number(trashed), document.updatedAt)
  }

  async remember(actor: string, document: string) {
    this.sql.exec('INSERT OR IGNORE INTO joined VALUES (?, ?)', actor, document)
  }

  async list(actor: string, query: string) {
    return this.sql.exec<{ id: string; title: string; shared: number; trashed: number }>(
      `WITH matching AS (
         SELECT id, title, owner <> ? AS shared, trashed, touched FROM documents
         WHERE (owner = ? OR (trashed = 0 AND id IN (SELECT document FROM joined WHERE actor = ?)))
           AND instr(lower(title), lower(?)) > 0
       ), ranked AS (
         SELECT *, row_number() OVER (PARTITION BY shared, trashed ORDER BY touched DESC, id) AS position FROM matching
       )
       SELECT id, title, shared, trashed FROM ranked WHERE position <= 25 ORDER BY touched DESC, id`,
      actor, actor, actor, query,
    ).toArray()
  }
}

export function sessionCookie(request: Request, name: string) {
  return request.headers.get('Cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(name + '='))?.slice(name.length + 1)
}

export function cookie(url: URL, name: string, value: string, age: number) {
  const secure = url.protocol === 'https:' ? '; Secure' : ''
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`
}

const callbackPath = '/api/auth/google/callback'

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

export async function googleStart(url: URL, env: GoogleSettings) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.NEMODOC_OWNER_EMAIL) {
    return Response.json({ error: 'Google sign-in needs the local OAuth settings described in the README.' }, { status: 503 })
  }
  const state = crypto.randomUUID()
  const nonce = crypto.randomUUID()
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const google = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  google.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: url.origin + callbackPath, response_type: 'code',
    scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
  }).toString()
  return new Response(null, { status: 302, headers: { Location: google.href, 'Set-Cookie': cookie(url, 'nd_oauth', [state, nonce, verifier].join('.'), 600) } })
}

export async function googleCallback(request: Request, url: URL, env: GoogleSettings, directory: DurableObjectStub<Directory>) {
  const [state, nonce, verifier] = sessionCookie(request, 'nd_oauth')?.split('.') ?? []
  const code = url.searchParams.get('code')
  if (!state || !nonce || !verifier || url.searchParams.get('state') !== state || !code || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return Response.json({ error: 'Google sign-in expired or was cancelled. Start sign-in again.' }, { status: 400 })
  }

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error',
    body: new URLSearchParams({ code, grant_type: 'authorization_code', redirect_uri: url.origin + callbackPath,
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, code_verifier: verifier }),
  })
  if (!response.ok) return Response.json({ error: 'Google could not complete sign-in. Try again.' }, { status: 401 })

  // Only accept the ID token obtained directly from the fixed Google HTTPS token endpoint.
  // OIDC Core 3.1.3.7 permits issuer validation via TLS for this server-to-server flow.
  const { id_token: token } = await response.json<{ id_token?: string }>()
  const payload = token?.split('.')[1]
  if (!payload) return new Response('Google returned no identity', { status: 401 })
  const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))))
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) ||
      claims.aud !== env.GOOGLE_CLIENT_ID || (claims.azp && claims.azp !== env.GOOGLE_CLIENT_ID) ||
      claims.nonce !== nonce || typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now() ||
      typeof claims.sub !== 'string' || typeof claims.email !== 'string' || claims.email_verified !== true) {
    return new Response('Google identity could not be verified', { status: 401 })
  }

  const actor: Actor = {
    id: 'google:' + claims.sub, signedIn: true,
    name: typeof claims.name === 'string' ? claims.name.slice(0, 80) : 'Google user',
    canCreate: claims.email.toLowerCase() === env.NEMODOC_OWNER_EMAIL?.trim().toLowerCase(),
  }
  const key = await directory.createSession(actor, sessionCookie(request, 'nd_session'))
  const headers = new Headers({ Location: '/?signed-in=1', 'Cache-Control': 'no-store' })
  headers.append('Set-Cookie', cookie(url, 'nd_session', key, 7 * 86400))
  headers.append('Set-Cookie', cookie(url, 'nd_oauth', '', 0))
  return new Response(null, { status: 303, headers })
}
