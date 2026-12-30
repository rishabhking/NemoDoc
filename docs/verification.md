# Release verification

The [hosted workspace](https://nemodoc-preview.rishabhsagargupta.workers.dev/) uses Cloudflare Workers for HTTP and WebSockets and SQLite-backed Durable Objects for the session directory and document rooms. The hosted runtime has its own data and uses server-side OAuth secret bindings.

## Verification results

| Check | Environment | Result |
| --- | --- | --- |
| Shared bundle and deployment configuration | Local build | Type checking and Cloudflare dry run passed. The bundle declares the two Durable Object bindings and contains no local OAuth values. |
| Authorization, live editing, and recovery | Local emulator with isolated Chrome sessions | Guest and sign-in-required links, role downgrade and revocation, synchronized text and drawings, eraser conflicts, and restart recovery passed. OAuth used a simulated provider. |
| Room admission | Local emulator | Five active editors, a sixth read-only editor candidate, a fifteen-session cap, and seat recovery passed. |
| Clean entry, sample, and API boundaries | Hosted Cloudflare deployment with an isolated Chrome session | The workspace loaded, the Google redirect carried the hosted callback, signed-out reads and writes were denied, and cross-origin writes were rejected. The browser-only sample edited and reset as expected. Six application API calls were observed during the smoke test, with no document mutations. |
| Real Google sign-in, WSS collaboration, and reopen | Hosted Cloudflare deployment | A disposable owner-created document admitted five editors, sent overflow connections into read-only mode, and granted an editor seat after a tab closed. Separate guest sessions verified live text and drawing changes. A clean guest session recovered the saved text and drawing after the test tabs closed. The test observed 22 application API requests, seven room WebSockets, and thirteen outgoing frames. |
| Viewer permissions | Hosted Cloudflare deployment | A fresh viewer session saw the saved text and board. The editor was read-only and drawing tools were unavailable. |
| Share-link revocation | Hosted Cloudflare deployment | After the owner made the document private, a fresh browser using the old link received HTTP 403. It obtained no guest session and saw neither text nor drawings. Live disconnection on revocation was verified in the local emulator. |
| Rich-text editing and export | Local emulator with isolated Chrome sessions and manual browser testing | Paged and Unpaginated views shared one document and synchronized manual breaks. Representative clipboard fixtures covered headings, lists, links, and tables. Manual testing confirmed that both modes worked with content pasted directly from Word and Google Docs. The test also covered formatting, find and replace, anchored comments, replies and mentions, protected inline images, and viewer HTML export. A manual break produced two pages in a short US Letter PDF fixture. |
| Long paragraphs, multi-page tables, and editor rate limits | Local emulator and isolated Chrome sessions | A single 1,000-word paragraph and 96-row table flowed across multiple sheets. Edits beyond a page break reached the other session, and switching modes preserved the text and table rows. Local burst tests checked upload limits across tabs, HTTP `429` and `Retry-After` for image traffic, and continued editing after a comment was throttled. |

The screen paginator keeps merged table row groups together. A row or merged group taller than a sheet can extend that sheet. The multi-room workload, release-wide browser and accessibility checks, remaining whiteboard tools, and offline replay are separate verification work.

## Hosted walkthrough

1. Register the exact hosted callback in the OAuth web client’s **Authorized redirect URIs**. The path is `/api/auth/google/callback` on the HTTPS workspace origin. Keep a separate entry for the local callback. If Google returns `redirect_uri_mismatch`, compare the client ID and exact URL, including the trailing slash. [Google OAuth redirect guidance](https://developers.google.com/identity/protocols/oauth2/web-server#authorization-errors-redirect-uri-mismatch)
2. Sign in as the configured owner and create a disposable document. Verify that an isolated browser session cannot open its unshared address.
3. Set an Editor link that permits guests. Join from separate browser sessions and check that the owner and guests collectively get five editing seats. The next eligible join opens read-only. Close an editing tab and request its seat from the waiting tab.
4. Edit text and draw a shape from separate tabs. Verify that peers see both changes and that the sending tabs reach **Saved**. Close the test tabs and reopen the document to check recovery in a new browser session. The local restart check additionally tears down and recreates the server runtime with the same SQLite storage.
5. Change the link to Viewer and check that a connected guest loses write access. Then turn sharing off and verify that the guest loses live access and the old link cannot be used to rejoin.

## Free-tier operation

The Cloudflare account returned zero subscriptions before and after deployment. The deployed stack uses static assets, Workers Free, and SQLite-backed Durable Objects. Static asset requests are free. Dynamic Worker requests have a 100,000-request daily allowance. Durable Objects have separate daily allowances that include 100,000 requests, 13,000 GB-seconds of duration, five million SQLite rows read, and 100,000 rows written. The allowances are account-wide. [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) · [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

Use **Workers & Pages → NemoDoc Worker → Metrics** to inspect hosted usage. Browser request counts help characterize a test; provider metrics determine quota consumption. Close test tabs when finished so idle connections release their seats. To pause the hosted workspace, disable its `workers.dev` route under the Worker’s **Settings → Domains & Routes**. The shared deployment configuration enables the route when it is next deployed. [Workers metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/) · [workers.dev routes](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
