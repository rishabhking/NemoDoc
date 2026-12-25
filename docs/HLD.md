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

**Live** means the browser and room completed their initial synchronization. The room's copy is in memory, so it can help a joining browser catch up while it runs. A future **Saved** state means SQLite confirmed the write and the room can recover that state after a restart.

## Day 2 design work

Introduce real document IDs and owner and collaborator roles before enabling networked editing on the hosted build. Add SQLite checkpoints before introducing a durable **Saved** signal. The room owns live editing and access decisions. The directory indexes accounts and documents.

For Google sign-in, use an OAuth web application client in the owner's Google Cloud project. Register the exact callback URI once the endpoint and Cloudflare host exist. The callback path planned for Day 2 is `/api/auth/google/callback`, with loopback used during development. Store the client secret as local and deployed configuration. [Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)

## Pagination feasibility

The Day 1 editor renders one flowing document. Chromium generated a four-page A4 PDF from an 85-paragraph print fixture with a temporary CSS page break. The interactive **Paged** mode needs a separate proof of concept for editable page overflow and how the caret moves as content flows across pages. Keep both editor modes backed by the same Yjs content. Test that selected text, manual page breaks, long paragraphs, and tables behave consistently before making paged editing the default.

Tiptap lists its Pages extension as paid. NemoDoc will need a free implementation for interactive pagination. [Tiptap Pages](https://tiptap.dev/docs/pages/overview) · [MDN printing](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Media_queries/Printing)
