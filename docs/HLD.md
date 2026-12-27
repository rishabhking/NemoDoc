# NemoDoc high-level design

## Runtime and deployment

```mermaid
flowchart LR
    A[Browser A: Tiptap and Yjs] -->|WebSocket| W[HTTP Worker]
    B[Browser B: Tiptap and Yjs] -->|WebSocket| W
    W -->|Route by document ID| R[Durable Object: document room]
    P[Public sample browser] -->|HTTPS| S[Worker static assets]
```

Vite serves the browser app and a local Cloudflare Workers runtime during development. In the hosted workspace, Cloudflare serves the static browser assets, handles API requests, and upgrades authorized connections to WSS. The Worker checks the session and same-origin handshake, then routes the connection to the document’s Durable Object. That room owns the current text and whiteboard and broadcasts updates to connected peers.

The default build is a static sample whose editor runs in the browser tab. Development and shared deployment modes declare the collaboration Worker and Durable Object bindings. The shared mode enables the configured `workers.dev` route and receives OAuth values through server-side secret bindings. The local and hosted runtimes maintain separate storage. [Cloudflare static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

```mermaid
sequenceDiagram
    participant A as Browser A
    participant W as HTTP Worker
    participant R as Room
    participant B as Browser B
    A->>W: Upgrade the room WebSocket
    W->>R: Route connection to the room
    R-->>A: Send room admission and current state
    A->>A: Tiptap applies a local edit to Yjs
    A->>R: Send binary Yjs update
    R->>R: Apply update to the room document
    R->>B: Send update to the connected peer
    B->>B: Apply update and render the new text
```

See the [Yjs decision record](adr/001-yjs-for-text.md) for the synchronization trade-off.

### Follow one edit

1. React renders the editor and connection label. Tiptap turns the keystroke into an edit to the structured document.
2. The Tiptap collaboration extension applies the edit to the local Yjs document, so the typing browser updates immediately.
3. The browser sends a binary Yjs update over an open WebSocket. The room decodes it, applies it, and relays it to the other browser.
4. The other browser applies the same update to its own Yjs document. Tiptap renders the new text there. A newly joined browser receives a room snapshot before subsequent updates.

The room's in-memory copy can help a joining browser catch up while it runs. **Saved** means SQLite confirmed the write and the room can recover that state after a restart.

## Private rooms and durable saves

Google returns an authorization code. The server exchanges it directly with Google, validates the identity claims and nonce, and issues an opaque session cookie. The allowed Google email may create documents. A guest session can only exercise permissions granted by a share link. The room checks access before sending the initial snapshot and checks current role and admission again before accepting each write.

The directory uses a SQLite-backed Durable Object to index documents and hold browser sessions. Each document has a separate SQLite-backed room. The directory searches titles before limiting results to 25 candidates in each section.

The room is authoritative for document access. The directory indexes titles and Trash status, then the Worker checks remembered access in the room before returning **Shared with me** results. A document in Trash remains in storage and appears in the owner’s Trash list. The room denies fresh opens and closes existing sessions when the document is trashed.

The browser numbers its updates for the lifetime of a socket. The room relays accepted edits immediately. About every five seconds while dirty, the room stores the Yjs checkpoint and edit metadata together, including board state when it changes. The `saved` message acknowledges the sequence covered by the completed write. The editor switches from **Saving** to **Saved** only after the acknowledgment covers its latest accepted local update. Rejoining reads the room’s current state, and a new runtime restores the latest checkpoint from storage.

| Role | Join the room | Submit edits | Manage sharing |
| --- | --- | --- | --- |
| Owner | Yes, with the owner’s session | Yes, with an editor seat | Yes |
| Editor | Yes, through a valid grant | Yes, with an editor seat | |
| Viewer | Yes, through a valid grant | | |

The join response sends an `admitted` message with the role and seat, followed by text and board snapshots. Each write carries a sequence number. `accepted` confirms that the room applied it, and `saved` confirms the persisted checkpoint. An editor-to-viewer change sends a fresh text snapshot so the viewer’s local copy contains the room’s accepted state. The room closes a socket when its read permission is revoked.

An owner can restrict a known account or guest identity to Viewer or block it while the link still works for others. The rule is persisted in the document room and can only reduce what the current link allows. An editor-to-viewer transition releases the seat and sends authoritative text and board snapshots. Revocation closes that identity’s live connections with code `4003`, and the browser returns to an access screen. Other connections keep their existing access.

Editor seats belong to active connections. The browser sends a heartbeat after joining and periodically while connected. The room removes closed and expired connections before assigning a seat. A seat request either upgrades the reader or returns a reason the seat is unavailable.

For local Google sign-in, register `http://127.0.0.1:5173/api/auth/google/callback` on the owner’s OAuth web application client and put the credentials in the ignored local configuration. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)

## Shared whiteboard

The document room owns one whiteboard. The board uses a common SVG coordinate system in Split view and Full board. Strokes keep relative points and an origin, so moving one changes its position without rewriting the points. The room assigns object IDs on creation. Older text-only rooms open with an empty board and keep their saved text.

```mermaid
sequenceDiagram
    participant A as Drawing browser
    participant R as Document room
    participant B as Other participant
    participant S as SQLite
    A->>A: Preview the pointer gesture locally
    A->>R: Send completed board command with sequence number
    R->>R: Check access, seat, and command
    R-->>A: Broadcast committed board change
    R-->>B: Broadcast the same change
    Note over R,S: Batch pending edits for about five seconds
    R->>S: Commit the board and text checkpoint together
    S-->>R: Write confirmed
    R-->>A: Acknowledge saved sequence
```

Text updates remain binary Yjs frames. Board commands and room presence use JSON messages on the same connection. Board moves update supplied position properties in server acceptance order. An erase removes the object ID, so later moves cannot recreate it. Viewers receive snapshots and committed changes, and mutation requires an editor seat. The browser previews the gesture locally and keeps the submitted result visible until the room confirms or rejects the command.

## Pagination feasibility

The editor renders one flowing document. Chromium generated a four-page A4 PDF from an 85-paragraph print fixture with a temporary CSS page break. The interactive **Paged** mode needs a separate proof of concept for editable page overflow and how the caret moves as content flows across pages. Keep both editor modes backed by the same Yjs content. Test that selected text, manual page breaks, long paragraphs, and tables behave consistently before making paged editing the default.

Tiptap lists its Pages extension as paid. NemoDoc will need a free implementation for interactive pagination. [Tiptap Pages](https://tiptap.dev/docs/pages/overview) · [MDN printing](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Media_queries/Printing)
