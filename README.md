# PleaseGodOneHit

**Upload once. Bless every algorithm.** Sign in, connect accounts, store a private clip, then review exactly which accounts will receive it. The dashboard tracks a separate result for every destination.

## Local development

Use Node 24 and npm. Run these commands from the checkout. They install the locked dependencies, initialize ignored local settings and apply migrations only to the local D1 emulator.

```sh
npm ci
npm run setup:local
npm run db:migrate:local
```

Use the **PleaseGodOneHit** application inside the dedicated **PleaseGodOneHit** staging project in [WorkOS](https://dashboard.workos.com/). In the ignored `.dev.vars` file add two single-line assignments, `WORKOS_CLIENT_ID` and `WORKOS_API_KEY`, using only the named application's staging credentials. The client ID comes from the application settings. Use a server API key for that application. Keep secrets out of chat, source, logs and browser code. The [environment example](.dev.vars.example) lists the available settings. The initializer generates missing local keys and keeps existing values.

```sh
npm run build
npm run preview:media
```

Open [the dashboard](http://localhost:4321/dashboard) on **localhost**. Wrangler’s numeric loopback page links redirect to this host before sign-in. The OAuth callback and private API requests still require the exact configured origin. Sign up to start an empty workspace. Upload an MP4 or MOV with H.264 video and optional AAC audio, up to 4,000,000,000 bytes. Each network has additional limits. This preview uses local R2 with temporary credentials. It loads YouTube connection credentials when present and sets `PREVIEW_ONLY=true`. You can connect a channel and review a draft with Private, Unlisted or Public visibility. The server blocks publishing and scheduling. Other publishing credentials are omitted. For the full queue flow with simulated provider responses, run `npm run test:cloudflare`. For ordinary Astro development use `npm run dev`. The ordinary dev server has no local S3 endpoint. See [private storage](docs/storage.md) for details.

## AuthKit

Use [hosted AuthKit](https://workos.com/docs/authkit) and a dedicated environment for this project's identities. [WorkOS applications](https://workos.com/docs/authkit/applications) in one environment share users. Account deletion removes the WorkOS user from that environment. Keep unrelated products in separate environments. WorkOS creates a default application as well. This checkout uses the named application.

| Setting or action | Local | Example HTTPS staging |
| --- | --- | --- |
| APP_ORIGIN | `http://localhost:4321` | `https://staging.example.com` |
| Redirect URI | `http://localhost:4321/auth/callback` | `https://staging.example.com/auth/callback` |
| Initiate login URI | `http://localhost:4321/auth/login` | `https://staging.example.com/auth/login` |
| Sign-out return URI | `http://localhost:4321/` | `https://staging.example.com/` |
| Application logout (POST) | `http://localhost:4321/auth/logout` | `https://staging.example.com/auth/logout` |

Register the three URIs in WorkOS for the exact application origin. Replace the example host with the actual host. The app starts signup at `/auth/signup`. Logout invalidates the local session before redirecting to WorkOS. Browsers receive only secure, HttpOnly, host-only handles. A sealed session in D1 is validated on each private request. The app refreshes expired credentials under a lock and expires the local session after seven days.

[Social login](https://workos.com/docs/authkit/social-login) uses WorkOS staging test credentials when available. For a future production environment configure your own [Google web OAuth credentials](https://workos.com/docs/integrations/google-oauth) and [GitHub OAuth app](https://workos.com/docs/integrations/github-oauth). Register each **WorkOS-supplied provider redirect** in the provider console. Complete consent screen, domain and branding requirements. [Sign in with Apple](https://workos.com/docs/integrations/apple) needs Apple Developer membership, an enabled primary App ID, a Services ID, a verified web domain and return URL, the team and key IDs, a private key and any needed private relay email configuration. Enable each provider in AuthKit.

Google sign-in and YouTube publishing use **separate OAuth clients**. Connect a channel from Accounts even if you signed in with Google. Each new connection requires consent. No destination is selected automatically.

## Local YouTube test

Use [Accounts](http://localhost:4321/dashboard#accounts) → **YouTube** → **Connect**. Choose your Google account, verify the intended channel, then review the requested access at Google. The developer project is in Testing mode. Its owner is the initial test user. To connect a different Google account, the project owner must first add that address to the [test audience](https://console.cloud.google.com/auth/audience?project=pleasegodonehit-test). You can return to Accounts and use **Add another** for each additional channel.

For another checkout, set `YOUTUBE_PROJECT`, `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` from the dedicated Google web client in the ignored `.dev.vars` file. Its exact callback is `http://localhost:4321/oauth/youtube/callback`. Keep downloaded client JSON outside the repository. Restart the preview after local credential changes. Keep `PREVIEW_ONLY=true` for regular development and automated testing.

### Live uploads from localhost

**This mode can publish real videos on YouTube.** Finish any upload in progress and stop the preview with Ctrl+C. From the same checkout, run the following command.

```sh
npm run live:youtube
```

The command builds the dashboard and starts the local Pages and queue Workers on [localhost](http://localhost:4321/dashboard). It reuses the existing sessions, D1, R2 videos, draft revisions and connected channels. The launcher passes only the required authentication, encryption, YouTube and local storage settings to the Workers. It explicitly enables live YouTube publishing and all three visibility options for this process, overriding the preview and private-only flags without changing `.dev.vars`. To allow only private uploads, use `npm run live:youtube -- --private-only`. Neither command deploys anything.

1. Refresh the dashboard and look for **YouTube publishing is live**. Open the intended draft and verify every channel, title, visibility, declaration and scheduled time. Reopening a draft requires fresh rights and disclosure confirmation.
2. Review the counts for Private, Unlisted and Public. Use Private on all channels for a private test. Only press **Publish** or **Schedule** when ready to send real uploads. Each new channel upload uses one shared upload call.
3. Keep the computer awake and the server running. Check **Library → Post results** for each channel. The local scheduler runs at startup and every minute. Restarting the live command resumes already approved pending work. Cancel unwanted jobs before stopping.
4. Stop with Ctrl+C. Use `npm run preview:media` for a non-publishing preview. Do not expose the local server through a tunnel or run two processes against the same local storage.

## Publishing and operations

See [provider setup](docs/providers.md) for the five exact callback paths, required scopes, app review, pricing, quota requests, media constraints and test restrictions. Leave a provider unconfigured until the app has access. A configuration flag cannot establish approval.

1. Choose **Add another** to connect accounts. Search by handle or filter by group and provider. Reconnecting the same external account preserves its local ID. Disconnecting one Page leaves its siblings connected.
2. Open a specific saved draft or upload once. Choose accounts, edit options, confirm rights and disclosures, review the clip, then publish or schedule. Local times show the browser time zone and are stored as UTC instants. A scheduled time is the earliest start. A campaign deadline stops further publishing attempts. A provider may finish later.
3. Open **Library → Post results** or Calendar to inspect jobs. Cancel pending work, defer a quota-limited upload or reconnect and retry an eligible job. Check the provider directly when an irreversible response was lost. The app blocks unsafe replays. A TikTok inbox delivery still requires the creator to finish posting.
4. Choose several authorized YouTube channels for the same clip. Set each title, visibility and declarations separately. The app limits identical media to five distinct YouTube channels across submissions in a workspace to prevent flooding. Each channel uses one upload call. Other networks allow one original per clip. Eligible Facebook Pages can crosspost a confirmed original from the same draft. Duplicate checks also normalize X captions. Review substantially similar edits and campaign rights yourself. The app cannot determine content ownership or detect every re-encoding.

## Cloudflare staging

The repository's existing D1 ID is retained for compatibility. Verify the target before any remote operation. Use a dedicated staging database, private bucket, queue and Pages project. Local development needs none of these remote resources. The following are **operator commands** for a future authorized staging setup. Review plan limits and costs first.

```sh
npx wrangler d1 create pleasegodonehit-staging
npx wrangler r2 bucket create pleasegodonehit-staging-media
npx wrangler queues create pleasegodonehit-staging-publish
```

Set the staging database name and ID in **both** `wrangler.toml` and `wrangler.worker.toml`. Point the Pages project name at the dedicated staging project. Bind the same `DB`, `MEDIA` and `PUBLISH` as in the two config files. Set the bucket [CORS and lifecycle rules](docs/storage.md). Review and apply the checked-in migrations **once** to the intended staging database. For a renamed database use its new name in migration commands.

```sh
npx wrangler d1 migrations apply pleasegodonehit-staging --config wrangler.toml --remote
```

Set `APP_ORIGIN` and the nonsecret configuration from `.dev.vars.example` on each service. Use server secrets for credentials. Example commands prompt for the value without putting it on the command line.

```sh
npx wrangler pages secret put GRANT_KEY --project-name pleasegodonehit-staging
npx wrangler secret put GRANT_KEY --config wrangler.worker.toml
```

Use the same random 32-byte base64 `GRANT_KEY` on both services, kept outside D1. Also configure WorkOS credentials, bucket-scoped S3 keys and enabled social credentials on both. Set a separate random `SESSION_PASSWORD` of at least 32 characters on Pages. Use different keys in each environment. Back up keys securely. Changing the grant key requires migrating encrypted grants and checkpoints or reconnecting accounts. Redact request query strings and headers from observability systems, especially OAuth callbacks and media capabilities.

Pages handles SSR, uploads and approval. The separate Worker must run the queue consumer and one-minute cron with the same bindings. [Pages bindings](https://developers.cloudflare.com/pages/functions/bindings/) and [queue retries](https://developers.cloudflare.com/queues/configuration/batching-retries/) apply independently. D1 retains the job, immutable approval and encrypted progress. Messages contain a job ID only. Cron recovers missed sends and expired leases, dispatches due work fairly, expires old sessions, removes abandoned uploads, processes account deletions and refreshes YouTube profiles. Monitor consumer failures, scheduler health, deletion backlog, delivery delays and shared quota. Automated tests use only provider fixtures. The explicit live YouTube command is for creator-controlled uploads.

## Architecture

- **Astro** (SSR, `output: "server"`) on **Cloudflare Pages**
- **D1** (SQLite at the edge) via **Drizzle ORM** and bound transactional SQL
- **TypeScript** (strict)
- **Tailwind CSS v4**

```
src/
  middleware.ts          # auth, origin and request checks
  pages/
    index.astro          # landing page. Its plans are suggested prices only: no checkout, no enforced limits
    dashboard.astro      # dashboard navigation, library, editor and review
    auth/                # AuthKit sign-in, signup, callback and logout
    oauth/               # publishing callbacks
    api/                 # private workspace, media, approvals and job actions
  lib/
    schema.ts            # Drizzle schema including isolated legacy tables
    db.ts                # one shared D1 client, memoized per binding
    platforms.ts         # platform presentation reference (pure)
    auth.ts, security.ts # sessions, grants and single-use OAuth state
    accounts.ts          # destination discovery persistence and authorization
    providers/           # OAuth, eligibility, upload and status reconciliation
    storage.ts, media.ts # multipart R2 upload and media validation
    distribute.ts        # validation, revision checks and atomic approval
    outbox.ts, quota.ts  # durable dispatch, actions and shared capacity
    workspace.ts         # private library, calendar jobs and usage
  assets/clips/          # original rendered stills used on the landing page
  components/            # Logo, Crew, SiteNav, SiteFooter, Icon, Network, EmptyState, ThemeToggle
                         # NapToggle: stops the moving characters, see docs/brand.md
  scripts/
    dashboard.ts         # drafts, autosave, uploads, review and publishing
    navigation.ts        # hash routing, number keys and the ⌘K palette
    workspace.ts         # shared helpers, account browser, segmented controls, toasts
    post-options.ts      # per-destination fields, counters and review rows
    results.ts           # library wall, grouped results, analytics and calendar
    player.ts            # clip player, hover scrubbing and browser-made posters
    polish.ts            # drop anywhere, app overlay, readiness and the success moment
    brand/               # the crew: drawings, moves, animation engine, menu logo, lettering
    ask.ts               # in-app confirm and prompt dialogs
    icons.ts             # icon and network mark paths
    site.ts              # public pages: nav, mobile menu, section spy, footer and not-found scenes
    playpen.ts           # the stage where visitors can throw the crew around
    landing.ts           # practice drop simulation and plan finder
  styles/
    global.css           # entry, imports the three files below in order
    base.css             # tokens, type, buttons, fields, status (design system)
    app.css, landing.css # dashboard screens, public pages
worker/
  index.ts, consume.ts   # scheduled cleanup, queue delivery and recovery
```

Generate migrations after a schema change with `npm run db:generate`. Legacy demo data stays unowned and outside real workspaces. The seed endpoint returns 404. See [local verification and remaining checks](docs/testing.md).
