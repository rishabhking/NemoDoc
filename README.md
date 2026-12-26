# NemoDoc

NemoDoc is a real-time rich-text editor with a shared whiteboard, built with React, TypeScript, Tiptap, and Yjs. The local workspace supports private documents, editor and viewer links, guest access, and durable saves. A document supports up to five simultaneous editors and fifteen connected sessions.

## Quick start

Requires Node.js 22.19 or later.

```sh
npm ci
npm run dev
```

Open [NemoDoc locally](http://127.0.0.1:5173/). Use **Try a browser-only sample** to explore the editor without signing in. To create and share private documents, configure Google sign-in first.

## Configure Google sign-in

1. Create a project in [Google Auth Platform](https://console.cloud.google.com/auth/overview). Configure branding and the app audience. If the app is in **Testing**, add the accounts that will be used to sign in under **Audience → Test users**.
2. Create an OAuth **Web application** client. Register `http://127.0.0.1:5173/api/auth/google/callback` under **Authorized redirect URIs**. The server-side flow can leave **Authorized JavaScript origins** empty.
3. Run `cp -n .dev.vars.example .dev.vars`. Set the variables below in `.dev.vars`, which Git ignores. Restart the dev server after editing the file.

| Variable | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth client ID for the web application |
| `GOOGLE_CLIENT_SECRET` | Server-side OAuth client secret |
| `NEMODOC_OWNER_EMAIL` | Google account allowed to create documents in this instance |

Open the app using `127.0.0.1` so the hostname matches the callback. If Google reports `redirect_uri_mismatch`, check the scheme, hostname, port, and path. [Google OAuth client setup](https://support.google.com/cloud/answer/15549257)

## Try collaboration and recovery

1. Sign in with the configured owner account and create a document. New documents start private.
2. Select **Editor link** in the sharing settings, then click **Update access**. Open the copied link in a separate browser profile. Join as a guest or sign in, depending on the link settings.
3. Edit from either window and verify the change appears in the other. Use **Split view** or **Full board** to draw with a pen or pencil, add a rectangle or ellipse, or move an object with **Select**. Use **Eraser** to click one object or **Swipe eraser** to remove every whole object touched by the sweep.
4. A **Viewer link** grants read-only access, and switching sharing to **Private** revokes link access. Wait for **Saved** in the window that made the last edit before restarting the server. Reopen the document to verify that saved text and drawings were restored.

## Architecture

The Cloudflare Worker handles authentication and routes WebSocket connections to a SQLite-backed Durable Object for each document. The room checks permissions, relays Yjs updates, and stores checkpoints. **Saved** appears after SQLite confirms the write.

- [Architecture and message flow](docs/HLD.md)
- [Why NemoDoc uses Yjs](docs/adr/001-yjs-for-text.md)

## Build and deploy the sample

```sh
npm run typecheck
npm run build
npm run preview
```

Open the [production preview](http://127.0.0.1:4173/). The production build contains a static, browser-only sample. The private workspace and collaboration server run in development mode.

To publish the static sample, authenticate with `npx --no-install cf auth login`, set `workersDev: true` in [cloudflare.config.ts](cloudflare.config.ts), and run `npm run deploy`. Cloudflare serves static assets at no charge. [Cloudflare deployment guide](https://developers.cloudflare.com/cf/projects/) · [Static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
