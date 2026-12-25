# NemoDoc

NemoDoc is a portfolio project for writing and drawing together. The first checkpoint is a live rich-text editor in a single local room. The [public Day 1 sample](https://nemodoc-preview.rishabhsagargupta.workers.dev/) lets you try the editor in your browser. See the [architecture walkthrough](docs/HLD.md) for the local collaboration flow.

## Run locally

Use Node.js 22.19 or newer. From the repository folder, run:

```sh
npm ci
npm run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173/) in a normal window and a private window. Wait for **Live** in both. Add a word at the start of the paragraph in one window and at the end in the other. Both windows should display the same result. Try formatting a word in bold, then reload one window while keeping the other open.

The room lives in server memory during this checkpoint. Restarting the development server resets it. Use sample text for the exercise. To see the connection for yourself, open DevTools → Network → WS in each window and watch the messages as you type.

## Build and preview

```sh
npm run build
npm run preview
```

Open [127.0.0.1:4173](http://127.0.0.1:4173/). Vite turns the React and TypeScript source into HTML, CSS, and JavaScript. The production build serves these files as an editable sample that lives in the current tab. The [Cloudflare configuration](cloudflare.config.ts) attaches the WebSocket room only in development mode. Google owner sign-in and persistent shared rooms are Day 2 work.

## Deploy the public sample

1. Create and verify a [Cloudflare account](https://dash.cloudflare.com/sign-up). Use **Workers Free** in your own account. A `workers.dev` address is sufficient.
2. Run `npx --no-install cf auth login` and approve the sign-in in your browser. Run `npx --no-install cf auth whoami` to confirm.
3. Run `npm run deploy` from this folder, then open the HTTPS URL the CLI returns.

The production deployment contains static files only. The deployment command uploads files through the Cloudflare CLI. Opening and editing the sample then requires only the static files from the same site. Cloudflare includes static asset storage and requests at $0. [Cloudflare CLI sign-in](https://developers.cloudflare.com/cf/get-started/) · [Cloudflare static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

## Learn the Day 1 code

| Learn this | Find it here | Try it |
| --- | --- | --- |
| **React state and effects.** State holds values the UI renders. An effect opens and cleans up the connection as the component mounts and unmounts. | [Browser app](src/main.tsx) | Find which state makes the status change from Connecting to Live. [React Quick Start](https://react.dev/learn) |
| **HTTP and WebSockets.** An initial HTTP request upgrades to an open connection, so the browser and room can both send messages. | [Worker endpoint](worker/index.ts) | In DevTools → Network → WS, open the collaboration connection and watch binary frames as you type. [MDN WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API) |
| **Yjs and convergence.** Each browser applies its own edit immediately. Browsers that receive the same Yjs updates converge even when updates arrive in different orders. | [Decision record](docs/adr/001-yjs-for-text.md) | Add words at different ends of a paragraph in two windows. Explain how both words reach each window. [Yjs document updates](https://docs.yjs.dev/api/document-updates) |
| **Synchronization and saving.** A synchronized change can exist in room memory. A saved change survives a server restart after storage confirms the write. | [Architecture](docs/HLD.md) | Reload one browser, then restart the local server. Compare what happens to the current paragraph. |

For structured study, start with **Full Stack Open Part 0**, especially the browser/server and developer console sections. Follow with **React Quick Start** for components and state. Use **MDN Learn Web Development** for JavaScript fundamentals or **Full Stack Open Part 9** for TypeScript practice. [Full Stack Open Part 0](https://fullstackopen.com/en/part0/fundamentals_of_web_apps/) · [React Quick Start](https://react.dev/learn) · [MDN Learn Web Development](https://developer.mozilla.org/en-US/docs/Learn_web_development) · [Full Stack Open Part 9](https://fullstackopen.com/en/part9/)
