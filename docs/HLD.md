# NemoDoc high-level design

## Day 1 deployment and room

```mermaid
flowchart LR
    A[Browser A: Tiptap and Yjs] -->|WebSocket| W[HTTP Worker]
    B[Browser B: Tiptap and Yjs] -->|WebSocket| W
    W -->|Route the day-one room| R[Durable Object: in-memory Yjs document]
    P[Public sample browser] -->|HTTPS| S[Worker static assets]
```

Vite serves the browser app and a local Cloudflare Workers runtime. The Worker checks for a loopback development URL and a same-origin browser WebSocket handshake, then routes the connection to one Durable Object. A Durable Object gives both browsers the same server-side meeting point for the document. That room owns the current shared document and broadcasts updates to connected peers.

The [public Day 1 deployment](https://nemodoc-preview.rishabhsagargupta.workers.dev/) serves static files only. Its editor runs in the current tab, and configuration puts the Worker entrypoint and Durable Object binding in the development build. Cloudflare serves public static requests and stores these assets for free. [Cloudflare static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

```mermaid
sequenceDiagram
    participant A as Browser A
    participant W as HTTP Worker
    participant R as Room
    participant B as Browser B
    A->>W: Upgrade the room WebSocket
    W->>R: Route connection to the room
    A->>R: Send Yjs state vector
    R->>A: Send missing document updates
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
4. The other browser applies the same update to its own Yjs document. Tiptap renders the new text there. A late browser exchanges state with the room to catch up.

The room's in-memory copy can help a joining browser catch up while it runs. **Saved** means SQLite confirmed the write and the room can recover that state after a restart.

## Day 2 · Private rooms and saving

Google returns an authorization code. The server exchanges it directly with Google, validates the identity claims and nonce, and issues an opaque session cookie. The allowed Google email may create documents. A guest session can only exercise permissions granted by a share link. The room checks access before sending the initial snapshot and checks current role and admission again before accepting each write.

The local directory uses a SQLite-backed Durable Object to index documents and hold browser sessions. Each document has a separate SQLite-backed room. This keeps the Day 2 prototype self-contained; the SRS recommends D1 for the eventual directory. The first directory request is limited to a recent page of 25 documents.

The browser numbers its updates for the lifetime of a socket. The room relays accepted edits immediately. About every five seconds while dirty, the room stores the Yjs checkpoint and edit metadata together. The `saved` message acknowledges the sequence covered by the completed write. The editor switches from **Saving** to **Saved** only after the acknowledgment covers its latest local update. Rejoining reads the room’s current state, and a new runtime restores the latest checkpoint from storage. Full offline replay and per-user permission overrides are later planner chunks.

| Role | Join the room | Submit edits | Manage sharing |
| --- | --- | --- | --- |
| Owner | Yes, with the owner’s session | Yes, with an editor seat | Yes |
| Editor | Yes, through a valid grant | Yes, with an editor seat | |
| Viewer | Yes, through a valid grant | | |

The join response sends an `admitted` message with the role and seat, followed by the current Yjs snapshot. Each write is a binary frame with a sequence number and Yjs update. `accepted` confirms that the room applied it, while `saved` confirms the persisted checkpoint. An editor-to-viewer change sends a fresh snapshot so the viewer’s local copy contains the room’s accepted state. The room closes a socket when its read permission is revoked.

Editor seats belong to active connections. The browser sends a heartbeat after joining and periodically while connected. The room removes closed and expired connections before assigning a seat. A seat request either upgrades the reader or returns a reason the seat is unavailable.

For local Google sign-in, register `http://127.0.0.1:5173/api/auth/google/callback` on the owner’s OAuth web application client and put the credentials in the ignored local configuration. Keep the public route paused. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)

## Pagination feasibility

The Day 1 editor renders one flowing document. Chromium generated a four-page A4 PDF from an 85-paragraph print fixture with a temporary CSS page break. The interactive **Paged** mode needs a separate proof of concept for editable page overflow and how the caret moves as content flows across pages. Keep both editor modes backed by the same Yjs content. Test that selected text, manual page breaks, long paragraphs, and tables behave consistently before making paged editing the default.

Tiptap lists its Pages extension as paid. NemoDoc will need a free implementation for interactive pagination. [Tiptap Pages](https://tiptap.dev/docs/pages/overview) · [MDN printing](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Media_queries/Printing)
