# Local test report

Run from the project root with Node 24 or later and `npm ci`. The browser suite uses installed Chrome on macOS or Playwright Chromium elsewhere. Run `npx playwright install chromium` if the browser is missing. The integration suite needs loopback access. No real provider credentials are required.

| Check | Result |
| --- | --- |
| `npm test` | 64 passed, no skips |
| `npm run test:cloudflare` | 11 passed, including four storage tests also in the first suite |
| `npm run test:ui` | 40 passed in local Chrome at 1366 and 390 px widths |
| `npm run typecheck` | 98 files, zero errors, warnings or hints in diagnostics |
| `npm run build` | Astro SSR build passed. The Cloudflare adapter warns about runtime Sharp. Video validation does not use Sharp. |
| `npm run worker:check` | Dry run bundled the Worker with DB, MEDIA and PUBLISH. No deployment. |
| `npm run db:generate` | No schema drift |
| `npm run db:migrate:local` | Three migrations present, local integrity and foreign key checks clean |

## What ran

- The local preview accepted Private, Unlisted and Public YouTube drafts on desktop and mobile. Reopening kept the chosen visibility. Reviews created no jobs, and the server rejected every publishing attempt in preview. Private-only publishing environments rejected Unlisted and Public at both review and submission.
- The built Pages app and queue consumer ran under local workerd. The official WorkOS SDK used a test issuer with an ephemeral signing key. Signup, an expired access token, refresh, an empty dashboard, a separate YouTube OAuth grant, callback replay rejection and logout ran through the actual SSR routes. A cross-origin upload request was rejected.
- A generated H.264 clip padded past 16 MiB went through signed multipart PUTs, length rejection, finalization replay and range preview. Two simultaneous confirmations created one batch and three jobs. Three separate YouTube OAuth fixtures each received the same bytes exactly once with distinct titles, captions and visibility. Confirmed video IDs matched the selected channels and the shared quota fell from 100 to 97. The 4 GB boundary was validated separately without transferring 4 GB.
- SQLite tests covered concurrent batches at the per-clip limit, duplicate checks against earlier jobs, retrying a single failed YouTube channel without replaying two successes, tenant isolation, 100 YouTube grants and stable reconnects, multiple accounts on each other provider, 101 Page crossposts across distinct grants, expired and revoked access, disconnect during a live lookup, deletion, duplicate suppression, scheduling, retry isolation, lost responses, redelivery, partial success, processing failure and TikTok inbox delivery.
- The quota test ran two eligible requests for each of 100 customers. The first 100 started across 100 customers and the remaining 100 waited. Concurrent D1 reservations, the minute cap, project configuration and the Pacific reset across daylight saving changes were checked separately.
- The browser suite rendered the project’s actual templates and client scripts with a fixture identity and intercepted routes. It exercised empty states, dropping a file anywhere, in-app confirmations, readiness hints, results grouped by clip, the suggested pricing and its plan finder, the landing practice drop, shared branding and text sizes on public pages, the crew (where each character works, asleep until woken on devices that ask for less motion, napping, and keyboard play), the phone pricing layout, 500 connections, three YouTube selections saved through reload, per-channel visibility in review, disclosures, review, scheduling and independent result actions. A browser submission at each width also went through the SQLite-backed approval and consumer code.
- Wrangler applied the migrations to a clean local database, a copy of the existing demo and the checkout's local D1 state. The original 12 accounts, 6 videos, 24 distributions and 1 settings row were unchanged. Each database had zero real workspaces. The automated migration tests build fresh and populated SQLite fixtures.

## Speed checks

- The authenticated dashboard includes the first workspace projection in its private HTML. The browser needed zero further workspace reads for startup, 26 consecutive screen switches and opening cached clips. A large draft is fetched individually. Result updates no longer transfer the account list or library. The signing key was fetched once across sequential private requests. Logout still invalidated the session immediately.
- A fixture with 500 accounts took one D1 round trip for the workspace after session validation, down from eight separate calls. At 1,201 accounts it took three. Large library rows send only the title in place of content over 4,096 bytes until a draft is requested. The workerd trial with 501 accounts and 81 large drafts measured a 59,443-byte first D1 batch and one account continuation.
- Across 26 switches per viewport with 500 fixture accounts, local Chrome measured median handler plus synchronous layout times of 0.6 ms on desktop and 0.7 ms on mobile. The 95th percentiles were 2.0 ms and 1.9 ms. These sample measurements exclude painting, network time and actual device latency. The browser assertions cover request counts, retained player elements and synchronous navigation independently of timing.

## Still external

The creator confirmed live WorkOS sign-in. The local workspace recorded three active YouTube connections. The preview blocks publishing. The separate live launcher started on localhost, detected all three connections and matched the latest saved video in local R2. The live launcher’s public assets, queue, D1, scheduler and three-channel flow passed against isolated provider fixtures. Actual YouTube upload and processing, the other provider connections, approvals, pricing, remote D1, R2 CORS and lifecycle, Cron and remote queue delivery remain unverified. Every provider response in the automated suites was simulated. No real account received a post. No billing changes, deployment or remote migration ran.

Before any authorized staging trial, follow [AuthKit and bindings](../README.md), [private storage](storage.md) and [provider requirements](providers.md). Use dedicated test accounts. Inspect the actual dashboard status, provider ID, owner, visibility and media before accepting an integration as live.
