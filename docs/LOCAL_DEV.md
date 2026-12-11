# Local development

How to run the whole of Smriti on one machine, without Docker. Postgres (16 or later) and Redis run
as native processes (`scripts/dev/db.sh`). The API, the worker, the web app and the mobile app run
from the workspace. The same scripts run on Linux and macOS.

## Prerequisites

- Node 22 and pnpm 10, then `pnpm install`
- Python 3.12 and uv, then `uv sync` in `apps/api` and in `apps/worker`
- Postgres 16 or later. `db.sh` finds the binaries in this order: `PGBIN`, `pg_config --bindir`,
  `/opt/homebrew/opt/postgresql@17/bin`, `/usr/lib/postgresql/16/bin`
- `redis-server` and `redis-cli` on the `PATH`

### macOS

1. Install the services: `brew install postgresql@17 redis`.
2. Install Pango for PDF export (the worker's `render_pdf` job uses WeasyPrint): `brew install pango`.
3. If `db.sh` picks the wrong Postgres, set `PGBIN=/opt/homebrew/opt/postgresql@17/bin`. Put the same
   folder on `PATH` when you run the web real-API e2e specs, because they call `psql`.
4. Optional: the per-student FSRS optimiser needs the `fsrs[optimizer]` extra (torch and pandas).
   Without it the `fsrs_optimise` job reports `optimizer_unavailable` and every student keeps the
   default parameters. To install it: `cd apps/worker && uv pip install 'fsrs[optimizer]==6.3.2'`.
   The next `uv sync` removes it again.

macOS has no `setsid` command. `stack.sh` uses Perl's `setpgrp` instead, so Ctrl-C still stops each
process and its children.

## One command: `pnpm stack`

```sh
pnpm stack                # reset the stack database, publish content/, start API, worker, web
pnpm stack --keep-db      # keep the database; create it only when it is missing
pnpm stack --no-web       # API and worker only
pnpm stack:mobile         # the stack, then apps/mobile/.env and Expo (see "Mobile" below)
```

`pnpm stack` runs `scripts/dev/stack.sh`, which does the following in order:

1. **Database.** `db.sh reset` (or `up` with `--keep-db`) on the `smriti_stack` database. This starts
   Postgres on port 54322 and Redis on port 56379, then applies `supabase/local/*.sql`, every migration
   and `supabase/seed.sql`, then `supabase/seed_dev.sql` (local only; release runs `migrate --seed`,
   which reads `seed.sql` alone). `seed_dev.sql` adds the dev quests for ME-20 and turns these flags
   on in the stack database (not in the `*_test` databases): `feature.voice_tutor`, `feature.feynman`,
   `feature.photo_doubt`, `feature.ai_notes`, `feature.live_mocks`, `feature.friends`,
   `feature.pdf_export` and `feature.little_learner`.
2. **Content.** Runs the real content publish (`@smriti/content-publish publish:local`) on `content/`
   into `.dev/stack/content`, as a local build (`--env local`): media that is not approved yet ships as
   unavailable and is listed in `publish-report.json` (`unapproved_media` and the warnings); only
   `--env production` refuses it. It then applies that folder's `metadata.sql` to the database and
   rebuilds `content.card_index` from the lesson files (`scripts/dev/card_index.py`), as the
   worker's `content_publish` job does.

   `tools/content-publish/out` stays the fixture course, which the API tests and the web e2e use.
3. **Processes.** Each one runs in its own process group, with its log in `.dev/stack/logs/`:
   - the API: `uvicorn smriti_api.main:app`, with `APP_ENV=local`, `JOBS_MODE=arq`, and
     `AI_PROVIDER` from your environment (default `fake`)
   - one arq worker process for **all** queues (`python -m smriti_worker all`): default (with the
     crons), pdf, content, media, notify and moderation
   - the web app in `dev:api` mode, so it talks to the real API with dev sign-in
4. **URLs.** Prints the URLs and waits. **Ctrl-C stops every process it started.** Postgres and
   Redis keep running; stop them with `pnpm db:down`.

| What | Where |
|---|---|
| API | http://127.0.0.1:8000 (OpenAPI at `/docs`, liveness `/healthz`, readiness `/readyz`) |
| Web app | http://127.0.0.1:5173 |
| Published content | `/v1/content/files/...` on the API (the CDN's job in production) |
| Logs | `.dev/stack/logs/{db,publish,api,worker,web}.log` |

### Settings

| Variable | Default | Notes |
|---|---|---|
| `STACK_DB` | `smriti_stack` | `db.sh` also makes `<name>_test` |
| `STACK_HOST` | `127.0.0.1` | The host the apps use. Any other value binds the API and web to `0.0.0.0`, and `API_PUBLIC_URL` uses it |
| `API_PORT`, `WEB_PORT` | `8000`, `5173` | The script stops if a port is taken |
| `REDIS_DB` | `5` | Redis is shared, so the stack uses its own index |
| `AI_PROVIDER` | `fake` | `agnes` needs `AGNES_AI_API_KEY` and the `AI_TIER_*_MODEL` names. The API also defaults to `fake` when `APP_ENV=local` and `AI_PROVIDER` is unset |
| `PGBIN` | found by `db.sh` | See "Prerequisites" |
| `ALLOW_DRAFT_BLUEPRINTS` | on when `APP_ENV` is `local` or `test` | Mocks and PYQ papers use draft (unreviewed) exam blueprints, so `GET /v1/mocks` lists papers locally. Off in every other environment |
| `CDN_BASE_URL` | unset | When a file is not in the local publish (for example approved media, which is only in R2), `GET /v1/content/files/...` redirects to this CDN. Unset, it returns 404 `content_file_missing` |

The stack sets these for the API and the worker: `CONTENT_LOCAL_DIR`, `CONTENT_MANIFEST_PATH`,
`CONTENT_ROOT`, `CONTENT_PUBLISH_REPORT_DIR`, `JOBS_MODE=arq`, `API_PUBLIC_URL` and `WEB_APP_URL`.
It sets these for the web app: `VITE_API_BASE_URL`, `VITE_AUTH_MODE=dev`, `VITE_APP_ENV=local` and
`VITE_APP_VARIANT=all`.

Fakes in the local stack, all named as such in code:

- `FakeRazorpay`, with the dev webhook secret. `POST /v1/dev/billing/approve` (body `subscription_id`, plus `link_token` on the PAY-17 link page) plays its `subscription.activated` webhook, so a test checkout turns Pro on
- the fake push and mail senders
- the dev auth routes `/v1/dev/auth/*`, which stand in for Supabase Auth: anonymous, Google,
  Apple (`POST /v1/dev/auth/apple`, same body as Google: `email`, `name`, optional `sub` and `link`),
  refresh and verify-otp
- the `fake` AI provider, unless you set another. Its image is a real 64x64 grey PNG and its speech is
  real silent MP3 frames, so pictures and read-aloud store, serve and play. Its role-play replies are
  JSON in the role-play shape, and its Feynman grades are JSON in the grader's shape (key point 0 covered)

Postgres, Redis, the API, the worker, the job queue and the content are real.

The Supabase Auth calls the local stack fakes (managed child identities, token hashes, the sign-up hook) still need one run against a real project: `docs/SUPABASE_SPIKE.md` lists each request and what to check.

## Mobile

`pnpm stack:mobile` (or `pnpm stack --mobile`) starts the stack, then does the following:

1. Writes these lines in `apps/mobile/.env` and keeps the other lines in the file:
   - `EXPO_PUBLIC_API_BASE_URL=http://<STACK_HOST>:8000`
   - `EXPO_PUBLIC_DEV_REVENUECAT_WEBHOOK_AUTH='Bearer dev-revenuecat-webhook'` (the header the local
     API accepts on `/v1/webhooks/revenuecat`). The app uses this value by default when `APP_ENV` is
     `local` or `test`, so a fake purchase works without this line
   - `EXPO_PUBLIC_SIM_BASE_URL=http://<STACK_HOST>:5173/sims` (the web app serves the sims)
2. Runs Expo (`pnpm --filter @smriti/mobile dev`) in the foreground on port 8081. Press `i` for the
   iOS simulator or `a` for the Android emulator. Ctrl-C stops Expo and the stack.
3. Puts `"expo-env.d.ts"` back in `apps/mobile/tsconfig.json` when `expo start` removes it.

`i` and `a` open the app in Expo Go. For a native debug build that loads from the same Metro, run
`pnpm --filter @smriti/mobile run run:ios` or `run run:android` (`expo run:ios` and
`expo run:android`; these need Xcode or Android Studio).

Each of these commands first copies a seed pack into the app (`apps/mobile/scripts/seed-pack.mjs`).
The variant is `SEED_VARIANT`, else `APP_VARIANT`, else `all`. The script uses the first folder that
has `seed/{variant}/{locale}/seed-pack.json` for both locales: `.dev/stack/content` (the stack's
publish), then `tools/content-publish/out`. Else it uses the fixture pack `fx`. Tests, lint and
typecheck always use `fx`.

| Device | Command | Notes |
|---|---|---|
| iOS simulator | `pnpm stack:mobile` | The simulator shares the Mac's network, so `127.0.0.1` works |
| Android emulator | `adb reverse tcp:8000 tcp:8000 && adb reverse tcp:5173 tcp:5173 && adb reverse tcp:8081 tcp:8081`, then `pnpm stack:mobile` | Recommended. `adb reverse` makes `127.0.0.1` on the emulator reach the Mac. Run it again after the emulator restarts |
| Android emulator, no `adb reverse` | `STACK_HOST=10.0.2.2 pnpm stack:mobile` | `10.0.2.2` is the emulator's name for the Mac. The API's content and file links then use `10.0.2.2`, so the web app in the Mac's browser cannot load them |
| Physical phone | `STACK_HOST=<Mac LAN IP> pnpm stack:mobile` | Phone and Mac on the same Wi-Fi. Find the IP with `ipconfig getifaddr en0`. Metro also uses this IP (`REACT_NATIVE_PACKAGER_HOSTNAME`) |

With a `STACK_HOST` other than `127.0.0.1`, the API and the web app listen on `0.0.0.0` (Metro always
does), so other machines on the network can reach them. Use this only on a network you trust.

## Smoke journey: `pnpm stack:smoke`

```sh
pnpm stack:smoke
API_PORT=18080 WEB_PORT=15173 STACK_DB=smriti_stack_b pnpm stack:smoke   # beside another stack
```

This starts the stack, runs `scripts/dev/stack_smoke.py` against it, stops everything, and exits
non-zero on the first failed step. The journey is all HTTP:

1. A guest session (`/v1/dev/auth/anonymous`).
2. Onboarding answers as sync events: the exam, class, birth year, level and daily goal.
3. The `jee-main-2027` manifest from `/v1/content/manifest`. It picks a Current Electricity topic
   (`phy.current-electricity.*`), downloads its Quick Revision bundle, and checks the bytes against
   the manifest hash.
4. Lesson events for that bundle's cards: started, each card viewed, completed.
5. A streak of 1 in `/v1/sync/state`.
6. Dev Google sign-in linked to the guest. The user id stays the same.
7. A practice drill on that topic. Each question is answered from the published practice bundle's
   answer key, and the server must mark it correct.
8. A tutor message (SSE), with the stack's `AI_PROVIDER`.
9. A web checkout (`/v1/billing/razorpay/subscription`), then a signed `subscription.activated`
   webhook. Pro must then be on in `/v1/billing/entitlement`.
10. The web app's index page (skipped with `--no-web`).

The journey writes no study content. Lessons and questions come from the published bundles.

## Other commands

| Task | Command |
|---|---|
| Databases only | `pnpm db:up`, `pnpm db:reset`, `pnpm db:down` |
| API tests | `cd apps/api && uv run pytest` (needs `pnpm db:up`; uses `smriti_test`) |
| Fixture content for tests | `pnpm --filter @smriti/content-publish publish:fixtures` |
| Two worktrees on one Postgres | `SMRITI_DB_NAME=smriti_a pnpm db:reset`, then point `DATABASE_URL` at it |

## Mobile Google OAuth

For a Supabase-backed mobile build, enable the Google provider and manual identity linking in the Supabase project. Add the following callback URLs to its redirect allowlist: `smriti-all://auth/callback`, `smriti-jee://auth/callback`, `smriti-neet://auth/callback`, `smriti-upsc://auth/callback`, and `smriti-ssc://auth/callback`. Configure the Google OAuth client in Supabase as described by the provider setup. Mobile opens the system browser and uses a PKCE authorization code; the local fake API continues to use the development provider.

## Web Google sign-in

Set the public `VITE_GOOGLE_WEB_CLIENT_ID` to the Google web client configured in Supabase. Add the web app origin to that client's authorized JavaScript origins. The app uses Google's button with a nonce; the development fake uses the test identity form. Production restore and guest merge are not yet available.
