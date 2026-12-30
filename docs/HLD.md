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

One document room owns up to three named boards. A board ID routes commands to an ordered object collection. The room assigns object IDs on creation and checks the board limit and document-wide object limit before accepting edits. A legacy room exposes its existing drawing under Board 1 and writes the multi-board format at its next board checkpoint.

Split view and Full board use SVG world coordinates. The local camera changes the SVG view box. Pointer events invert the screen transform before creating or moving a mark. Strokes store relative points and an origin, and resizing scales the points within their bounds. PNG and SVG use the same shapes and a view box fitted to the committed content. PNG export caps each raster dimension at 4,096 pixels.

```mermaid
sequenceDiagram
    participant A as Drawing browser
    participant R as Document room
    participant B as Other participant
    participant S as SQLite
    A->>A: Preview the pointer gesture locally
    A->>R: Send completed board command with board ID and sequence
    R->>R: Check access, seat, and command
    R-->>A: Broadcast committed board change
    R-->>B: Broadcast the same change
    Note over R,S: Batch pending edits for about five seconds
    R->>S: Commit the board and text checkpoint together
    S-->>R: Write confirmed
    R-->>A: Acknowledge saved sequence
```

Text updates remain binary Yjs frames. Board moves update supplied position properties in server acceptance order. An erase removes the object ID, so later moves cannot recreate it. Viewers receive snapshots and committed changes, and mutation requires an editor seat. The browser keeps a submitted drawing visible until the room confirms or rejects it. Touch-first clients join as observers and use no editor seat.

The room routes temporary pointer and caret messages to clients viewing the same board or the text editor. Pointers carry board-world coordinates and a tool name. Text carets and selections carry relative Yjs positions. Presence has its own per-connection and room rate limits and expires after inactivity. It uses no edit sequence or SQLite writes.

## Rich text, pagination, and review

Paged and Unpaginated views share one ProseMirror editor and one Yjs text field. A manual page break is a block node in the document. Automatic screen breaks are local ProseMirror decorations derived from measured content and the selected A4 or US Letter aspect ratio. When a paragraph or table crosses a sheet boundary, the browser measures its rendered lines or table rows and places the next break at an editable model position. Rows joined by a rowspan travel together. An indivisible row or merged group taller than a sheet can extend that sheet. Browser printing uses its own pagination and the stored manual breaks.

The clipboard importer maps supported HTML into the editor schema through an element, style, and URL allowlist. The HTML exporter serializes the current schema and embeds authorized images in the downloaded file. The print action uses the same serialized text and images with print-specific styles. [Tiptap node API](https://tiptap.dev/docs/editor/extensions/custom-extensions/create-new/node) · [MDN printing](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Media_queries/Printing)

PNG and JPEG bytes live in the document room under generated asset IDs. Text stores the asset reference and dimensions. The upload endpoint requires a live editing connection for the same actor and room. The download endpoint rechecks read access. Uploads are limited to 1 MiB, 2,048 pixels per side, and 8 MiB of stored image data per document. The browser fetches authorized bytes and renders a temporary URL. HTML exports embed the bytes to remain readable after download.

Image reads and upload starts use separate per-account and per-room token buckets. Uploads start with three tokens per account and six per room. These refill at one token per 10 seconds and three seconds, respectively. At most one upload per account and four per room can be in progress, with a 15-second body-read deadline. HTTP throttles respond with `429` and `Retry-After`. Within an open document, the tab reuses its image reads for rendering and export and clears them on revocation or departure.

Comment threads store relative Yjs positions for both ends of the selection and a short quote. Readers resolve the anchor against their current text and see a detached thread when the range disappears. Comments and replies are authorized and authored by the room. They use the same edit sequence and durable checkpoint as text and drawing commands. The review limit applies across an account’s tabs and can reject a comment without closing its editor connection. A mention selects a connected participant, then the room stores the recipient identity and sends the browser an in-app indicator. [Yjs relative positions](https://docs.yjs.dev/api/relative-positions)
