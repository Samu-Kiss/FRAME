# FRAME — Development Guide

Technical companion to the [README](../README.md). The full spec lives in
[TECHNICAL DOC.md](../TECHNICAL%20DOC.md) (§0 documents the implementation resolutions).

## Stack

Turborepo + pnpm monorepo:

| Package | What |
|---|---|
| `apps/web` | Next.js 15 App Router · Tailwind 4 · tRPC client |
| `apps/api` | Hono + tRPC 11 · Supabase auth verification · React-PDF exports |
| `packages/db` | Prisma schema + client with automatic changelog (`$extends`) |
| `packages/validators` | Shared Zod schemas |
| `packages/tsconfig` | Base TS configs |

Local dev runs **everything locally** (Supabase CLI in Docker). Production uses the
same code against **Supabase cloud + Vercel (web) + Railway/Fly (api)**.

## Local setup

Prerequisites: Node 22.9+, pnpm, Docker Desktop.

```bash
pnpm install

# 1. Start the local Supabase stack (Postgres + Auth + Storage)
npx supabase start
#    → copy the printed values into the env files:

# 2. Env files
cp apps/api/.env.example apps/api/.env          # SERVICE_ROLE key + DB URL
cp apps/web/.env.example apps/web/.env.local    # ANON key
cp packages/db/.env.example packages/db/.env    # DATABASE_URL + service role (for seed)

# 3. Create schema + demo data
pnpm db:migrate      # prisma migrate dev
pnpm db:seed         # demo project + demo user

# 4. Run both apps
pnpm dev             # web on :4000, api on :4001
```

> This repo's local Supabase is configured on ports **54341 (API) / 54342 (DB) /
> 54343 (Studio)** — shifted from the defaults so it can run alongside other
> local Supabase projects.

**Demo login:** `demo@frame.app` / `frame-demo-1234` — a fully populated commercial
production ("AFTERGLOW") with scenes, shots, people, tasks, locations, props,
equipment and a production day with parallel schedule blocks.

### Useful commands

```bash
pnpm test           # vitest (db diff, api: plans/rate limit/export queue/AI breakdown, validators)
pnpm typecheck      # tsc across the workspace
pnpm db:generate    # regenerate the Prisma client
npx supabase stop   # stop the local stack
```

## Architecture notes

- **Type safety end-to-end**: `apps/web` imports only `type { AppRouter }` from
  `@frame/api` — zero runtime coupling (§2.4 of the doc).
- **Changelog**: every mutation on tracked models is intercepted by the Prisma
  `$extends` client in `packages/db/src/index.ts`; the acting user flows in via
  AsyncLocalStorage. Diffs are JSONPatch-like (`packages/db/src/diff.ts`).
- **Permissions**: tRPC middleware chain `authed → project membership →
  permission guard → plan limits` in `apps/api/src/trpc.ts`.
- **Freemium**: `apps/api/src/config/plans.ts` is the single source of truth.
  The API is the only real gate; the UI just mirrors messages
  (`PLAN_LIMIT_EXCEEDED:*`).
- **Exports**: synchronous render in `apps/api/src/services/pdfExport.tsx`,
  uploaded to Supabase Storage, returned as a 1h signed URL. This module is the
  seam where the BullMQ worker plugs in later (§2.14).

## Production deploy

Same code, cloud env vars:

1. **Supabase cloud** — create a project; run `pnpm --filter @frame/db deploy`
   (`prisma migrate deploy`) against its `DATABASE_URL`.
2. **API** (Railway / Fly.io) — deploy `apps/api` with:
   `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
   `STORAGE_BUCKET=frame-assets`, `WEB_ORIGIN=<web URL>`, `NODE_ENV=production`.
   Start command: `pnpm --filter @frame/api start` (works without a `.env` file).
   **Required in production:** `WEB_ORIGIN` (comma-separated list allowed) — the API
   refuses to boot without it. **Behind a proxy** set `TRUST_PROXY_HOPS=1`
   (Railway/Render) or `TRUST_PROXY=fly` (Fly.io); otherwise every client is
   rate-limited under the proxy's IP. Optional: `REDIS_URL` (export queue),
   `ANTHROPIC_API_KEY` (AI breakdown), `RATE_LIMIT_*`, `RATE_LIMIT_IP_MAX`
   (pre-auth per-IP limit, default 1200/window), `AUTH_CACHE_TTL_MS` (token
   verification cache, default 60000, 0 disables) — see the table above.
3. **Web** (Vercel) — root `apps/web`, env:
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `NEXT_PUBLIC_API_URL=<api URL>`. Leave `NEXT_PUBLIC_SHOW_DEMO_LOGIN` unset in
   production (it shows the demo credentials on the login page; `true` locally).

The `SERVICE_ROLE_KEY` only ever lives in the API (§2.11 of the technical doc).

## Optional services & production hardening (v0.6)

All of these are off or have safe defaults, so local dev works with just Supabase.

| Feature | Env (API) | Notes |
|---|---|---|
| **Rate limiting** | `RATE_LIMIT_ENABLED` (on), `RATE_LIMIT_WINDOW_MS` (60000), `RATE_LIMIT_MAX` (300), `RATE_LIMIT_EXPENSIVE_MAX` (20) | In-memory fixed window per user id (fallback: first `X-Forwarded-For` hop — only safe behind a proxy that sets it). Expensive endpoints (exports, breakdown, weather, upload) have their own per-endpoint bucket. Per instance: multiple API instances need a shared store (`RateLimiter.consume()` in `apps/api/src/lib/rateLimit.ts`). |
| **Async exports** | `REDIS_URL`, `EXPORT_WORKER_INLINE` (true), `EXPORT_WORKER_CONCURRENCY` (2) | Without `REDIS_URL` exports render synchronously as before. With it, `exports.request` enqueues on BullMQ and the web polls `exports.status`. Run the worker separately with `pnpm --filter @frame/api worker` and `EXPORT_WORKER_INLINE=false`. |
| **AI script breakdown** | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (`claude-sonnet-5-5`), `ANTHROPIC_TIMEOUT_MS` (60000) | Pro/Team only. Any failure falls back to the deterministic parser. Very long scripts (>12 chunks) stay on the parser. |

**RLS + live sync.** Migration `20261204000000_rls_and_realtime` enables RLS on every
table with member-scoped `SELECT` policies for `authenticated` and no write
policies — all writes go through the API. The API connects as `postgres` (table
owner / `BYPASSRLS`), so it is unaffected; **don't point `DATABASE_URL` at a custom
role without `BYPASSRLS`**. The web subscribes to `postgres_changes`
(`apps/web/lib/realtime.ts`): notifications arrive live (5 min fallback poll) and
`useProjectLiveSync` invalidates tRPC queries when collaborators edit. Realtime
DELETE events are not RLS-filtered (they carry only the row id).

**Out of scope:** a **native mobile app** — a separate React Native/Expo product
against the same tRPC API. The PWA covers installable mobile use meanwhile.

> Weather uses [open-meteo](https://open-meteo.com) — free and keyless. The
> forecast only reaches ~16 days ahead, so it appears only for near-term shoot
> days; any failure degrades to no badge.

> The location map uses Leaflet + OpenStreetMap tiles (loaded client-side).
> PWA icons live in `apps/web/public/icons`; bump the SW cache name
> (`frame-shell-vN` in `public/sw.js`) when the shell changes. The service
> worker is registered only in production builds (it caches hashed
> `/_next/static` chunks cache-first, which would serve stale code under
> `next dev`).

> Slate PNG rendering needs a Chrome/Chromium binary (`CHROME_PATH` env var,
> falls back to the default install paths). It runs in a child process —
> puppeteer-core must never enter the API server's module graph, `tsx watch`
> deadlocks on it.

## README images

The visual README is generated from `docs/readme/product-summary.html` (a static
replica of `Product Summary.jsx`). To regenerate the PNGs after editing it:

```bash
# requires Chrome installed; uses puppeteer-core
node docs/readme/shoot.mjs
```
