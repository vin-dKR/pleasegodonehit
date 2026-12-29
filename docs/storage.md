# Private video storage

## Local verification

The [live YouTube command](../README.md#live-uploads-from-localhost) uses the same local storage as the preview. It runs both Workers in one [Miniflare instance](https://developers.cloudflare.com/workers/testing/miniflare/core/multiple-workers/) to share the queue broker. The automated integration test exercises that setup with isolated storage and intercepts provider traffic.

Use Node 24 or later and run `npm ci`. No Cloudflare login, real bucket, paid services, provider accounts or credentials are required for these tests.

```sh
node --import tsx --test tests/storage.test.ts tests/migrations.test.ts
npm run test:cloudflare
```

The first command uses SQLite with the checked-in migrations and an R2 fixture. It covers clean and populated databases, workspace ownership, size limits, invalid media, interrupted transfers, duplicate completion, cancellation, abandoned uploads, byte ranges and provider URL scope. The second command builds the Astro SSR app and starts two temporary Workers on loopback for about 17 seconds. Cloudflare’s local emulator runs the built Pages app and queue consumer with shared R2, D1 and Queues. A local test issuer exercises the WorkOS SDK’s session sealing, verification and refresh. The authenticated test user then connects three YouTube fixtures through separate OAuth callbacks. The test signs two PUTs, rejects wrong-length requests, uploads a generated MP4 through the S3 endpoint, replays completion and requests a partial preview. It confirms the draft twice concurrently, then checks that each of three channel jobs delivers the exact uploaded bytes once and becomes published only after the matching YouTube fixture confirms processing. Every outbound provider request is intercepted. The test also checks atomic daily and per-minute quota reservations under concurrency across the Pacific daylight saving transition.

For an interactive preview with publishing disabled, configure the named staging WorkOS application as described in the [main guide](../README.md). Then run the following commands at the repository root using Wrangler 4.115 or later.

```sh
npm run setup:local
npm run db:migrate:local
npm run build
npm run preview:media
```

Open `http://localhost:4321/dashboard`. The script generates an ignored local Wrangler project in `.wrangler/media-preview` using the [experimental local S3 endpoint](https://developers.cloudflare.com/r2/local-development/). It copies local authentication and encryption settings and optional YouTube OAuth settings, generates temporary S3 credentials and disables publishing. Drafts can preview all three YouTube visibility options. The private-only restriction still applies to actual uploads when `YOUTUBE_PRIVATE_ONLY=true`. Use single-line assignments without a leading `export` in `.dev.vars`. This interactive preview covers sign-in, optional YouTube channel connection, upload, draft storage and review. For the full publishing path with intercepted provider calls use `npm run test:cloudflare`. Astro's development server does not serve Wrangler's S3 endpoint. Use generated clips and keep Wrangler off tunnels and shared networks, since local development can expose bucket objects through loopback.

## Staging bindings

1. Use a dedicated **private** standard-jurisdiction bucket. Keep public access, public custom domains and r2.dev disabled. Bind the same bucket as `MEDIA` and the same database as `DB` on Pages and the queue Worker. The supplied configurations refer to `pleasegodonehit-staging-media`.
2. On both services set `R2_ACCOUNT_ID` to the Cloudflare account ID, `R2_BUCKET` to the exact bucket name and `APP_ORIGIN` to the canonical HTTPS app origin without a trailing slash. Generate [R2 S3 credentials](https://developers.cloudflare.com/r2/api/tokens/) limited to this bucket with Object Read & Write permission. Store `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in the services' secret stores. Keep them out of source, client JavaScript and logs. The Worker and Pages must share these values for TikTok delivery.
3. In the bucket's **Settings → CORS policy**, use the [dashboard format](https://developers.cloudflare.com/r2/buckets/cors/) below. Replace the example origin with the exact staging origin. Expose `ETag` so the browser can submit completion receipts.
4. Keep the default seven-day incomplete multipart expiration or configure an earlier cutoff longer than the 24-hour inactivity window. Enable the consumer's scheduled trigger for database and orphan cleanup. Do not apply time-based deletion to completed clips used by drafts or pending jobs.
5. For TikTok, [verify ownership of the app domain](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide) and allow HTTPS GET and HEAD on `/api/pull` without login redirects or interstitial challenges. The endpoint verifies a signed, expiring object capability. Exclude signed query strings from access logs and analytics. Keep TikTok disabled until domain verification and provider configuration are complete.

```json
[
  {
    "AllowedOrigins": ["https://staging.example.com"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 600
  }
]
```

## Limits and recovery

- Upload MP4 or MOV up to **4,000,000,000 bytes**. Use non-fragmented H.264 with a single movie index up to 8 MiB, one media-data box and optional AAC audio. A fast-start MP4 is a good choice. Provider constraints apply separately at review.
- Pages accepts small JSON commands only. The browser slices the file into 16 MiB parts and obtains a [ten-minute signed PUT](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) per part, scoped to its key, multipart ID, number, byte count and content type. A failing part gets three retries with fresh signatures. Reselect the same file in the same tab to recover after a connection loss. Resume checks the current workspace and hashes of each retained part. With browser storage disabled, automatic retries still work, but a page reload loses the receipts.
- Finalization checks ownership, part count, R2's completed object size, the server's draft tag, container structure, track and codec information, sample offsets and first AVC sample header. Only bounded ranges are read into memory. These checks cannot prove that every frame decodes or that a provider will accept the file.
- Duplicate checks use the [completed R2 multipart ETag](https://developers.cloudflare.com/r2/objects/upload-objects/#etags). With fixed partitioning it identifies a repeated byte-for-byte file, including renamed uploads. Re-encoded or edited copies may differ. The ETag is only used for exact-content matching. Access checks are independent.
- `/api/media?id=<draft-id>` checks the signed-in workspace and current object ETag. Meta receives a one-hour signed R2 GET only when the provider must fetch a clip. TikTok receives a signed URL under the verified app origin, valid for its one-hour pull window plus five minutes for initiation. YouTube and X use private R2 reads. Anyone holding a signed URL can use it within its scope until expiry. Do not save signed URLs in queues, logs or reports.
- A cancellation claims the active upload before aborting and deleting it. The scheduled cleanup handles up to eight interrupted or abandoned uploads per pass and retries incomplete cleanup later. A lost completion response is reconciled against the stored object before another completion attempt.
