# pleasegodonehit

**Upload once. Bless every algorithm.** Distribute one video to 50+ accounts across
YouTube, Instagram, TikTok, X and Facebook.

Ported from a Claude Design mock to a real app.

## Stack

- **Astro** (SSR, `output: "server"`) on **Cloudflare Pages**
- **D1** (SQLite at the edge) via **Drizzle ORM**
- **TypeScript** (strict)
- **Tailwind CSS v4**

## Architecture

A thin edge layer over a fat lib layer.

```
src/
  pages/                 # edge: auth-check → call lib → shape response
    index.astro          #   landing page
    dashboard.astro      #   dashboard (5 screens, data from lib)
    api/
      distribute.ts      #   POST — fan a video out to platforms
      seed.ts            #   POST — protected demo-data loader (ADMIN_SECRET)
      theme.ts           #   POST — persist theme
  lib/                   # fat lib: one concern per file, named exports, explicit types
    schema.ts            #   Drizzle schema (single source of truth)
    db.ts                #   one shared D1 client, memoized per binding
    platforms.ts         #   platform presentation reference (pure)
    accounts.ts          #   account queries + view shaping
    videos.ts            #   library queries
    analytics.ts         #   analytics aggregation
    calendar.ts          #   current-week schedule
    distribute.ts        #   core pipeline — returns a structured report
    settings.ts          #   single-row config (upsert)
    seed.ts              #   idempotent demo seed (chunked for D1's 100-param limit)
    http.ts / errors.ts  #   edge helpers + error normalizer
  scripts/dashboard.ts   # client interactivity (screen switch, blast)
  styles/global.css      # Tailwind v4 tokens + design animations
```

## Local development

```bash
npm install

# 1. create the D1 database, paste the id into wrangler.toml
npx wrangler d1 create pleasegodonehit

# 2. apply migrations to the local D1
npm run db:migrate:local

# 3. run the dev server
npm run dev

# 4. load demo data (ADMIN_SECRET defaults to the [vars] value in wrangler.toml)
curl -X POST "http://localhost:4321/api/seed?secret=dev-secret-change-me"
```

Regenerate migrations after a schema change with `npm run db:generate`.

## Deploy (Cloudflare Pages)

```bash
npm run db:migrate:remote          # apply migrations to remote D1
npx wrangler pages secret put ADMIN_SECRET   # set a real secret
npm run deploy                      # astro build && wrangler pages deploy ./dist
```

## API

| Method | Route             | Notes                                             |
| ------ | ----------------- | ------------------------------------------------- |
| POST   | `/api/distribute` | `{ videoId, platforms[], timing }` → blast report |
| POST   | `/api/seed`       | `?secret=` guarded, idempotent demo loader        |
| POST   | `/api/theme`      | `{ theme: 'dark' \| 'light' }`                    |
