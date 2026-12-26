# NemoDoc

NemoDoc is a portfolio project for writing and drawing together. The local workspace supports private documents, share links, and durable text saves. See the [architecture walkthrough](docs/HLD.md) for the collaboration flow.

## Run locally

Use Node.js 22.19 or newer. From the repository folder, run:

```sh
npm ci
cp -n .dev.vars.example .dev.vars
npm run dev
```

### Set up Google sign-in for development

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), select or create a project. If prompted, configure Branding with the app name **NemoDoc** and your support and developer contact email. Choose **External** for the audience and leave the app in **Testing**. Add the account you will use under **Audience → Test users**.
2. Go to **Clients → Create client → Web application** and name it **NemoDoc Local**. Add `http://127.0.0.1:5173/api/auth/google/callback` under **Authorized redirect URIs**. The server-side flow can leave **Authorized JavaScript origins** blank.
3. Put the client ID and client secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the ignored `.dev.vars` file. Set `NEMODOC_OWNER_EMAIL` to your Google email. Restart the dev server after saving the file. Open NemoDoc in a regular browser using `127.0.0.1`, which matches the registered callback.

A `redirect_uri_mismatch` means Google received an address that differs from the one registered on the client. Compare the scheme, hostname, port, and callback path. [Google OAuth client setup](https://support.google.com/cloud/answer/15549257) · [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)

### Test a private document and a save

1. Open [127.0.0.1:5173](http://127.0.0.1:5173/), sign in as the owner, and create a document. Open its address in a private window and confirm the document stays closed there.
2. In the owner window, choose **Editor link**, leave **Require Google sign-in** unchecked, and select **Update access**. Copy the link into the private window and join with a guest display name.
3. Type from the guest window. The owner window should show the edit live. Wait for **Saved** in the window where you typed. Reload the guest window to check that the browser still has its guest session.
4. In the owner window, change the link to **Viewer link**. The guest editor should become read-only. Then switch sharing to **Private** and verify the old link loses live access.
5. Stop the dev server with `Ctrl+C`, run `npm run dev` again, and reopen the document as the owner. The room restores the saved text from its SQLite checkpoint. The **Try a browser-only sample** link is available for practice without signing in.

## Build and preview

```sh
npm run build
npm run preview
```

Open [127.0.0.1:4173](http://127.0.0.1:4173/). Vite turns the React and TypeScript source into HTML, CSS, and JavaScript. The production build serves an editable sample that lives in the current tab. The [Cloudflare configuration](cloudflare.config.ts) attaches the identity directory and WebSocket rooms only in development mode. The public preview route is paused.

## Deploy the public sample

1. Create and verify a [Cloudflare account](https://dash.cloudflare.com/sign-up). Use **Workers Free** in your own account. A `workers.dev` address is sufficient.
2. Run `npx --no-install cf auth login` and approve the sign-in in your browser. Run `npx --no-install cf auth whoami` to confirm.
3. To make the sample publicly accessible, set `workersDev: true` in `cloudflare.config.ts`, run `npm run deploy`, and open the HTTPS URL the CLI returns. The checked-in setting keeps the route paused.

The production deployment contains static files only. The deployment command uploads files through the Cloudflare CLI. Opening and editing the sample then requires only the static files from the same site. Cloudflare includes static asset storage and requests at $0. [Cloudflare CLI sign-in](https://developers.cloudflare.com/cf/get-started/) · [Cloudflare static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

## Learn the Day 1 code

| Learn this | Find it here | Try it |
| --- | --- | --- |
| **React state and effects.** State holds values the UI renders. An effect opens and cleans up the connection as the component mounts and unmounts. | [Browser app](src/main.tsx) | Find which state makes the status change from Connecting to Live. [React Quick Start](https://react.dev/learn) |
| **HTTP and WebSockets.** An initial HTTP request upgrades to an open connection, so the browser and room can both send messages. | [Worker endpoint](worker/index.ts) | In DevTools → Network → WS, open the collaboration connection and watch binary frames as you type. [MDN WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API) |
| **Yjs and convergence.** Each browser applies its own edit immediately. Browsers that receive the same Yjs updates converge even when updates arrive in different orders. | [Decision record](docs/adr/001-yjs-for-text.md) | Add words at different ends of a paragraph in two windows. Explain how both words reach each window. [Yjs document updates](https://docs.yjs.dev/api/document-updates) |
| **Synchronization and saving.** A synchronized change can exist in room memory. A saved change survives a server restart after storage confirms the write. | [Architecture](docs/HLD.md) | Watch a second browser display an edit during Saving. After Saved appears, restart the local server and compare the reopened document. |

For structured study, start with **Full Stack Open Part 0**, especially the browser/server and developer console sections. Follow with **React Quick Start** for components and state. Use **MDN Learn Web Development** for JavaScript fundamentals or **Full Stack Open Part 9** for TypeScript practice. [Full Stack Open Part 0](https://fullstackopen.com/en/part0/fundamentals_of_web_apps/) · [React Quick Start](https://react.dev/learn) · [MDN Learn Web Development](https://developer.mozilla.org/en-US/docs/Learn_web_development) · [Full Stack Open Part 9](https://fullstackopen.com/en/part9/)
