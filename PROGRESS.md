# Smriti build progress

Last updated 2026-11-04. Branch `claude/project-thread-vnixsy`. Screen-by-screen status for iOS, Android and web is in `docs/PARITY.md`; this file is the summary of what is done and everything that is left.

## Where the build stands

- A previous run reported 75 of 75 workspace tasks passing and 543 content files with no errors. This has not been independently repeated in the current checkout.
- Test counts at the last run (1 Nov 2026): API 593 passed (2 skipped) and worker 26, on an isolated local Postgres and Redis; app-core 292, lesson-core 111, lesson-player-web 68, lesson-player-native 35, sim-bridge 56, site 70, web unit 155, i18n 28, and mobile Jest 214 (7 live suites skipped). Web and mobile typecheck pass. The mobile Jest run needs `--forceExit` because open handles remain after the tests. Merge recovery and sync are also covered by targeted database and shared-client tests.
- Nothing built on 1 Nov 2026 was run on a device or simulator. Maestro flows 10 to 14 (plan, link a teen, consent, photo doubt, role play) are written and listed in `apps/mobile/maestro/config.yaml`, but not run.
- Guest erase now refuses to remove a queued merge source or an account that was linked after its guest token was issued. A durable erase claim blocks new links and merges until Auth completes deletion; a valid guest token can retry after a lost success response. Web keeps its local data when the erase request fails. These protections are tested against isolated Postgres and Redis; the Auth database triggers still need verification on hosted Supabase.
- Web and mobile can add confirmed guest progress to an existing account. They keep the guest session until the copy completes and show the restored account after recovery from a lost response or restart. Parent-only accounts need an additional confirmation before conversion. Both flows pass against the local API with development identities; web and native mobile also pass with simulated Google/Supabase providers. Shared-device discard, account-specific local databases and real-provider verification remain. The isolated iOS simulator build could not access Keychain because its generated signature lacked a usable entitlement; the new simulator merge flow is not verified.
- Web and mobile both run the full journey from guest to Pro against the real local API: onboarding, a lesson, streak, sign-in prompt, Google link (dev auth), paywall, fake payment, Pro.
- Mobile has a Google OAuth PKCE system-browser flow for learner and separate parent sessions, with retryable server finalisation. It needs a configured Supabase Google provider and callback allowlist; real-account sign-in, strict sign-in consent and the native Google SDK remain unverified or unimplemented.
- Web has Google's sign-in button for learner and separate guardian sessions, retryable link finalisation and the server-versioned guardian notice. Real-account sign-in and merge need verification.
- Nothing is deployed. Every real account (Supabase, Railway, Cloudflare, Google, Apple, stores, payment providers) still has to be created by the owner (see `docs/DEPLOY.md`).
- No content is released. `content/releases.json` is empty, so a production publish builds nothing until the owner releases a chapter.

## Completed

### Planning and design
- PRD, TRD, APP_FLOW, UX_FLOW, DB_SCHEMA, IMPLEMENTATION_PLAN, SCREENS, per-area flow and UX docs.
- AGENTS.md, DESIGN.md, design tokens (WCAG AA checked), "Sunny Subjects" UI, HTML mocks for every main screen.
- Logo "Sprout and spark" with app icons, favicons and lockups.
- Content skills in `skills/`: syllabus-mapper, exam-blueprint, lesson-author, question-author, pyq-ingest, mnemonic-maker, visual-director, anim-maker, sim-builder, model-3d-sourcer, audio-maker, content-qa.

### Backend (apps/api, FastAPI)
- Auth: dev auth locally, Supabase token shape, guest (anonymous) accounts, Google link, merge API and worker, Sign in with Apple token revocation on account deletion. Existing-account merge is implemented in the clients but still needs real-provider verification.
- Sync: offline-first outbox protocol, contract v1.7 (`docs/contracts/sync.md`: test-out, chapter reset, placement marks), shared test vectors with app-core.
- Learning: lessons and progress, streak with freezes, plant and pet, XP, quests, shop, FSRS spaced repetition, comeback plans, insights (calibration, weak areas, sleep review), memory palaces synced across devices. `learn.activity_days` and `learn.concept_mastery` are owner read and server write (migration `20261101100001_learn_server_write.sql`).
- Today's plan: `GET /v1/plan/today` and `POST /v1/plan/today/changes` (contract `docs/contracts/plan.md` v1.0, migration `20261101110001_daily_plan_basis.sql`), tested on the real local API.
- Content: the manifest path default is `manifests/{exam}.{locale}.json`, the same path the publisher writes. Read-aloud audio is cached by the voice for each language.
- Practice: drills by concept, chapter and difficulty, PYQ practice, weak spots, daily challenge, free quota, answer checking shared with lesson-core.
- Mocks: built from official blueprints, server timers, section locking, autosave, negative and partial marking, reports with percentiles from real attempts only, live mock rooms and leaderboards.
- AI: tutor chat with streaming, retrieval over published content (full-text search), guardrails and minors' rules, photo doubts with similar questions, Feynman explain-back, role play, voice tutor seam (Gemini Live), speech endpoints. Model names come only from config.
- Accounts and safety: guardian consent (DPDP) with notice version from config, consent cancel, parent linking for existing teens, managed child accounts, Parent mode, time limits and time requests.
- Money: Razorpay (web) and RevenueCat (mobile) behind a billing interface with a fake, ₹99/month and ₹1 first month, grace, cancel, refunds, family plan seam, child pay links ("Send to my parent").
- Social: friends, invites, leagues, Duos, squads, duels, shared decks, preset cheers only.
- Notifications: push tokens, Expo push sender, quiet hours, daily caps, minors' rules, weekly parent email.
- Analytics: event intake with server-side age and consent policy, ClickHouse store (local file in dev), readiness summary for the progress screen.
- Exports: PDF formula sheets and progress reports (WeasyPrint, Hindi fonts).
- 50 SQL migrations with row-level security and RLS tests for every user table.
- CI checks that the generated api-client is up to date.

### Worker (apps/worker, arq)
- Content publish, media generation through Agnes, notifications, PDF, league and duo roll-ups, duel sweep, squad quests, deck moderation, parent digest, retention, FSRS optimiser job (reports unavailable without its library).

### Web app (apps/web, React + Vite)
- Four tabs, English and Hindi, Night Colour, offline support with a service worker, code-split routes under the 350 KB budget.
- Onboarding, guest mode, sign-in prompt, Google link and confirmed guest merge, guardian consent, Parent mode with a separate grown-up session. The merge still needs real-provider verification.
- Home, Learn (subject, chapter, topic), lesson player, memory review, decks, focus mode, comeback, insights, memory palaces, Labs with real sims, practice drills, mixed drill, mocks and reports, live mock room, readiness cards, tutor, Feynman, voice screen, Me, pet room, shop, quests, streak check-in, paywall and Pro, notifications and push, settings, teen link requests.
- Today's plan (HOME-02, HOME-03: a page below 600 px, a panel above it, a dialog to change it); the Home plan row and hero follow the plan.
- Social behind `feature.friends`: Friends tab, username, add friends with QR, inbox, person sheet, league with week result and rules, leaderboards (friends, squad, all-India), Duos and Duo detail, squads, duels with SSE, rematch and async waiting, shared decks, cheers, report and block.
- Link a teen (SET-18, the grown-up's side), with the teen link `/guardian/link/{code}` and the request link route.
- Role play in lessons, lesson narration (the Listen control, muted by the Settings "Sounds" switch), in-lesson sim tasks, and Labs [Check task], [Next task] and [Finish lab]. Photo doubt (AI-16 to AI-19) behind `feature.photo_doubt`, with crop and rotate, follow-up chat and an offline queue.
- Playwright end-to-end tests on a fake API and on the real API, axe accessibility checks, screenshots in both languages and themes.

### Mobile app (apps/mobile, Expo SDK 57)
- One codebase built per exam (JEE, NEET, UPSC, SSC, all), SQLite storage, background sync, secure token storage, local notifications, home screen widget data.
- Onboarding, guest mode, Google browser OAuth, an Apple sign-in integration, and a paywall with a RevenueCat seam.
- Home, Learn with subject map and chapter actions (test-out, reset, downloads), lesson player, review with Undo, Labs with real sims and full screen, practice and mocks, practice history and progress, share card, tutor.
- Little learner mode (three tabs, stories, songs, play), Parent mode, social, Feynman, voice, memory palaces, insights, live mocks.
- Today's plan (HOME-02 screen, HOME-03 60% sheet); the Home plan row, the hero and the widgets follow the real plan, and the widget's Plan link opens `/plan`.
- Photo doubt rebuilt on the shared session, with the guardian gate, the AUTH-18 hand-off and an offline queue (one photo, in the app only), behind `feature.photo_doubt`.
- Role play in lessons, lesson narration with real audio (expo-audio) and the "Sounds" setting, and in-lesson sims with orientation handling.
- Content delivery: the app fetches `/v1/content/manifest`, checks bundle hashes, fetches bundles on demand and falls back to the seed pack.
- Social: QR codes, username (SOC-03), week result (SOC-09), leaderboards (SOC-10), the duel countdown (SOC-17), Duo detail (SOC-25) and the activity feed.
- Link a teen (SET-17, SET-18), guardian consent (AUTH-18 to AUTH-23, without an Apple button or copy-link on native) and account deletion (AUTH-13; no data-export link yet, and AUTH-17 is not shown automatically after sign-in).
- Jest tests including the full guest-to-Pro journey, Maestro flows 01 to 14 written (not run, no simulator here), iOS and Android exports build.

### Shared packages
- app-core (all business rules for both apps), lesson-core, content-schema, config and flags, i18n catalogues (EN and HI), analytics catalogue, tokens, ui-web and ui-native component sets, lesson players for web and native (lessons, stories, songs, play), api-client, sim-bridge.
- Shared for both apps: the plan store (`createPlanStore`, `mapServerPlan`, the offline plan and queued changes) and the photo-doubt state machine (`PhotoDoubtSession`) in app-core; the role-play session (`RolePlaySession`) in lesson-core; the `renderRolePlay` slot, one `renderSim` / `SimSlot` and the narration port in both players.
- The UI strings that builders kept in pending files (plan, social, consent, account, AI and role play) are now in the catalogues. The web app still reads its own copies from `apps/web/src/i18n-pending/` until its code switches to the catalogue.

### Content (written through the skills, all awaiting a person's review)
- Exam data: exam files, blueprints from official notices, syllabus graph, exam maps, coverage reports.
- Chapters at 100% coverage for their exams:
  - Physics: Current Electricity, Units and Measurement, Motion in a Straight Line, Motion in a Plane, Laws of Motion, Work Energy and Power, Systems of Particles and Rotational Motion (its 8 QA findings are fixed through the content skills; still `status: review`).
  - Chemistry: Chemical Bonding and Molecular Structure.
  - Maths: Sets, Relations and Functions (class 11 intro and class 12).
  - Biology: Cell the Unit of Life, Biomolecules, Cell Cycle and Cell Division.
  - Class 1 maths: "Mango Treat" (numbers 1 to 9) with a storybook, a chant and play activities.
- One official PYQ paper: JEE Main 2026, 2 April Shift 1, checked against NTA's final key.
- Agnes images for every slice, with provenance logged.
- Nine sims in the Labs catalogue: Ohm's law circuit, simple pendulum, convex lens bench, acid-base titration, motion graphs, projectile launcher, friction on an incline, collision track, flywheel and cord. Motion graphs and projectile launcher await review; the last three are built (requests `generated`), await approval, and pass the harness tests on web only. `sim.json` is backfilled for simple pendulum, convex lens bench and acid-base titration.

### Deploy and operations
- Dockerfiles for API and worker, Railway config with a release migrator, Cloudflare Workers config for web, site and CDN, R2 layout, security headers, app links (AASA and assetlinks).
- GitHub Actions: CI (lint, types, tests on Postgres and Redis, content check, e2e) and deploy workflows (staging on main, production on tag with approval).
- Sentry on API, worker and web with personal data scrubbed. `pnpm env:check` keeps `.env.example` honest.
- `docs/DEPLOY.md` first-deploy runbook, `docs/LOCAL_DEV.md`, `docs/SUPABASE_SPIKE.md`.
- Release gate (`content/releases.json`) so only reviewed, 100%-covered chapters reach production.
- Sims use one layout, `sims/{id}/{version}/`, for deploy, the web app and the phones, with `public, max-age=300` on the CDN.
- Marketing site: the Devanagari font is subset by shaping (51 KB to 22 KB) with `font-display: optional` (Hindi CLS 0.235 to 0), and the hero image no longer grows on load. `pnpm --filter @smriti/site lcp:check` and `.github/workflows/site-perf.yml` check it; the worst LCP is 1.58 s (lcp-check) and 1.65 s (Lighthouse).

### Round 2 (3 Nov 2026)
From the builders' reports. New mobile screens ran in the Expo web preview against the real local API; none ran on a device. Real Google, Apple, Supabase, Razorpay, RevenueCat and Gemini were not used.
- Push and deep links: web and mobile open a real screen for every link in `services/notify.py`; an unknown link opens Learn. Mobile handles `{scheme}://auth/callback` and a push tapped on a cold start (not run on a device).
- Accounts: a web guest merge resets the plan and account queries as a sign-in does. Web hides the Google button without `VITE_GOOGLE_WEB_CLIENT_ID`; mobile hides Google and Apple unless dev auth or Supabase mode can complete them. Local mobile Apple sign-in uses `DevAppleSignIn` through `/v1/dev/auth/apple`. Web guest sign-in sends a Turnstile token when `VITE_TURNSTILE_SITE_KEY` is set (not tested with a real Supabase project).
- Duels: a push to `/duel/{code}` resolves through `GET /v1/duels/code/{code}` on both apps. Web has the SOC-20 live invite banner (polls every 10 s) and [Play now] and [Not now] in the room.
- Web: photo doubt crop and rotate (AI-17), follow-up chat and an offline queue; a lesson header mute toggle (the Settings "Sounds" setting); Feynman from the tutor ("Teach it back"), with the voice mic only while `feature.voice_tutor` is on.
- Both players show a labelled placeholder when a card image fails to load.
- Web money: PAY-03 [Send to my parent] makes a payment link; the PAY-17 page `/pay/child/{token}` ran on the real API with the fake approve step.
- Mobile Me: [Restore purchases] and [Manage Pro] (the RevenueCat SDK is not linked, so a restore reports an error in RevenueCat builds). The Memory hub hides Decks, Techniques and Focus (no screens). The live mock in the mock list opens MOCK-03.
- Mobile: AUTH-26 add a child (classes 1 to 7), AUTH-25 profile picker (Partial), pet room (ME-04), shop (ME-17, ME-18, treats and freezes only) and quests (ME-20).
- Mobile: SOC-05 camera QR scan (expo-camera), role-play mic with dictation and the first-time demo, a Gemini Live voice transport with real mic streaming, one way at a time (not tried against real Gemini), native recording, and analytics batches to `EXPO_PUBLIC_ANALYTICS_URL` with the real consent and opt-in state. None ran on a device.
- Web parent mode: the PIN (SET-13, a salted hash in localStorage; no server endpoint), the SET-18 add-child dialog with AUTH-26 and AUTH-20 consent, and SET-19 with request and allow (its guard is mounted in the shell for managed children; a returning learner on a new browser lands on Learn; the Hindi first route is 334.7 KB of 350 KB). Web labs: the readings strip, [Record reading], LAB-06, skip task and full screen. Web role play: the mic and the first-time demo (behind `feature.voice_tutor`, hidden without MediaRecorder).
- Question media and maths (MOCK-02, MOCK-22, PRC-11, PRC-12, SOC-18): the API returns `media` and `math` on attempts, solutions and the daily challenge; the publish pre-renders maths into `content.question_bodies.math` (migration `20261103140001`). Web renders with KaTeX at runtime; mobile shows the pre-rendered maths.
- Web pet room, shop and quests use the same app-core helpers as mobile; the quest claim balance, the `cards_reviewed` title and the daily reset are fixed.

### Round 3 (4 Nov 2026)
Closed in code, with tests run in this checkout.
- API: `auth.max_children_per_guardian` is enforced on managed child create (403 `child_limit_reached`; the owner's flag, null means no limit). Child create takes `school_class` (1 to 8, which must match the age band) and stores it in the profile settings. `mock_reminder` links to `/live/{id}`; `export_ready` (a PDF book) and the new `data_export_ready` (a copy of the data, its own line of copy) link to `/exports/{id}`.
- API search: `GET /v1/pyq?q=` full-text on the question stem, and `GET /v1/search?q=` full-text over published concepts, topics and PYQs (HOME-05). The PYQ half is scoped to the learner's exam.
- API data export (DPDP, PRD §16.4): `POST /v1/exports/data` (once a day) queues a JSON copy of the student's rows across 50 tables, each capped, on the same `app.exports` row and `export_ready` push. Worker job `render_data_export` runs on the pdf queue; the push is `data_export_ready`, with its own line of copy. Switching accounts on web clears the exports queries, as it clears Parent mode's. `packages/api-client` is regenerated.
- Web: the exports screen at `/me/exports` (lists exports, opens a ready one through its signed link, asks for a copy of the data). Search calls `/v1/search` for topics and PYQs when online, with a PYQs scope. Push links open `/live/{id}` and `/me/exports`.
- Web and app-core: a review plan item opens the review session (`/review`), not the memory hub (`/memory`).
- Mobile: the work an earlier sub-agent left partly done was checked and finished. It covers the SET-11 analytics switch, the ME-08 revival screen (`/revival`), ME-21 downloads (`/downloads`), ME-23 exports (`/exports`, with the data copy and the AUTH-13 link), the SOC-20 duel invite banner, SOC-24 league rules, and the add-child form, which now sends the class.
- Content: `\ce{Ph-N+#N Cl-}` in `content/questions/chem/amines/diazonium.pyq.json` is now `\ce{Ph-N2+ Cl-}` (both locales). The content gate passes.
- Maestro: flows 08 and 09 are in the run order, so all 14 flows run.
- Tests: API full suite 612 passed, 2 skipped (ruff, format and mypy clean). Mobile Jest 245 passed, 7 skipped (the live suites), 0 failed. Two stale expectations were updated: the parent test (the child's name is now found as the heading and the group title), and the `/books` link. The widget test now expects `/review` for review items. New: `apps/mobile/test/exports.ui.test.tsx`, `apps/web/test/exports.test.tsx` (the panel: a ready book opens, the data copy is requested, the daily limit says so), and API tests `test_search.py`, `test_data_export.py`, plus cases in `test_managed_children.py` and `test_practice.py`. Web Vitest 174 passed. app-core Vitest 303 passed. Typecheck 31 of 31, lint 29 of 29, content check passed.

Not done, and why
- Web i18n: `apps/web/src/i18n-pending/` (8 files) is still read by 7 modules, with about 42 call sites. Those strings render, but they are not in the shared catalogue. Mobile merges its own pending strings into the catalogue at runtime (`src/i18n/pending.ts`), so it works, but it is still debt.
- No PDF book composer exists on any platform, so a book can only be made through the API.
- Owner or external decisions: the Terms and Privacy links need the public URLs (brand and domain). RevenueCat needs the store account and the SDK (not installed). Real Google, Apple, Razorpay, Gemini and Deepgram checks, device runs and Maestro runs need accounts and hardware.
- Web: PAY-17 inside Parent mode needs an API decision. The child-pay link is made from the child's session, and the parent has no session for a managed child. SOC-05 camera scan, the AUTH-25 profile switch, and the little-learner screens are not built.
- Mobile: duel rematch and async challenges, and SOC-21 deck preview and sharing. Schools and city leaderboards need an institution directory in the API.
- Plan: the HOME-01 "Next review in" line, and the offline swap edge noted above.
- Content: 7 PYQ figure images still need approval. Content coverage is 18% for JEE Main and 16% for NEET, nothing is approved, and `content/releases.json` is empty. These need human review, and the AGENTS.md rules say the content is produced by the skills, not by hand.
- Web Playwright (e2e) was not run in this session. It needs the browsers, and the fake API has no `/v1/search` or export handlers yet.

## In progress now
- Web: palace sync on the shared store, the remaining streak check-in variants.
- Mobile: readiness cards, Apple re-auth on deletion, mobile Sentry (needs a Sentry account).
- Both apps send test-out, undo, chapter-reset and placement events with local writes. Web supports chapter and single-topic test-out, confirmed reset and placement, with review cards tested on a second browser against the local API. Fixture placement questions pass UI and two-device tests. Published placement sets, the plan-footer entry, subject overflow placement and native-device verification remain.
- Pet reactions in the players.
- Content: Gravitation next.
- An independent end-to-end verification run, written up in `docs/E2E_REPORT.md`.

## Left to do

### Owner decisions
- Deepgram voice names for each language (D3). Deepgram Flux has Hindi and Indian-accent English voices; samples are in `/mnt/project-files/smriti/voice-samples/flux/`.
- Approve the three new sims (friction on an incline, collision track, flywheel and cord) and the Rotational Motion content.
- Whether the option order of authored MCQs is shuffled at runtime. Every original authored MCQ has option "a" as the answer, and the players do not shuffle options. PYQ option order must not change.
- Whether to keep `font-display: optional` for Devanagari on the marketing site.
- Plan defaults: the 60-day exam window, a drill of 5 questions at 60 s each, and 20 s per lesson card.
- Real-provider checks (Google, RevenueCat, Apple) and device builds.
- The photo-doubt maths renderer on mobile: MathJax adds 678 KB gzip; KaTeX needs a WebView.
- Which exam id for NEET: `neet-ug-2026` (used now, because the official 2027 bulletin is not published) or a 2027 id.

### Round 2 gaps
- Content: there are no `daily` questions; every blueprint is a draft, so the mock list is empty; 7 question images are not approved; there is no study content for UPSC, SSC, JEE Advanced and boards classes 2 to 12. The NEET profile id is `neet-ug-2026`, because the official 2027 bulletin is not published.
- Release builds need the real publish output as the seed pack. Without it, the app uses the `fx` fixture pack.
- PAY-17 inside Parent mode (SET-14 child card).
- The fake mobile API has no pet, shop, quest or child handlers.
- Web's SET-11 analytics switch is stored on the device only; mobile's syncs to the profile.
- A universal link with a variant path prefix does not match a route.

### Needs the owner
- Final brand name and domain (`packages/config/brand.json`), then create every account in `docs/DEPLOY.md`: Supabase, Railway, Cloudflare and R2, Google OAuth, Apple developer and Sign in with Apple, Play Console, App Store Connect, EAS, Razorpay, RevenueCat, Resend, ClickHouse, Sentry, Gemini, Deepgram, Agnes (key in the environment).
- Review and approve content and images, then release chapters in `content/releases.json`.
- Approve the class 1 images (under-10 rule), and have someone build the six Rive tracing guides.
- Confirm the proposed values for XP, duels, voice limits, Feynman, anti-cheat, live mocks, link-request expiry, role-play turn caps and the other flags marked "proposed" in `packages/config/src/flags.ts`.
- Say whether a memory review (not only a lesson) should confirm a "Find my level" placement mark.
- Confirm the little-learner play rules (five play kinds, try again then hint then guided answer, one star per round).
- Family plan seats and price, nickname and squad word lists, mascot names, the Hindi app name.
- Embedding provider for tutor search (full-text search works until then).
- A policy for exact technical figures in PYQs (sims, Agnes, or licensed scans).
- The official URL of the NEET UG 2026 re-exam question paper (the answer keys are recorded).
- Legal text for privacy, terms and children's data pages.
- Supabase checks in `docs/SUPABASE_SPIKE.md` against a real project.
- A designer to smooth the logo SVG before store submission.

### Product work still open
- MEM-19 mnemonic forge (the spec needs a matching rule per technique).
- Palace extras: drag canvas, spot notes, "Put them back", room art (needs Agnes images).
- Voice tutor on mobile: a test against real Gemini and on a device. Native glyph mask for tracing.
- Social extras: the SOC-05 camera scan on web, and school and city leaderboards (both apps; no institution directory or school and city profile write in the API yet). On mobile: duel rematch and async challenges, the squad crest and name picker, shared deck preview and sharing one of yours.
- Today's plan: the HOME-01 "Next review in {duration}" line (the copy and the due time are not written yet); an offline time rebuild can drop a swap that was made on another device; the mobile goal ring counts plan minutes, not study minutes.
- Photo doubt on mobile: full crop controls and step-by-step maths rendering.
- PAY-17: the web link page (`/pay/child/{token}`) is built; still open are PAY-17 in Parent mode (SET-14 child card), its Terms and Privacy links, and a test with real Razorpay Checkout.
- Search: formula search (no formula index yet). Concept hits from `/v1/search` have no web screen to open yet.
- Web: the profile switch (AUTH-25). API: set `onboarding_completed_at` at ONB-14 (today web adopts a server profile that has an exam).
- Mobile: cosmetics, separate local databases per profile (AUTH-25), the real RevenueCat SDK (not installed), little-learner native audio (a one-line follow-up in `features/little/media.ts`), the account deletion data-export link and showing AUTH-17 after sign-in, and the Apple button and copy-link on the consent screens.
- Live mock reminders and calendar on mobile; Feynman follow-up questions.
- Insights heat map and filters; progress cards for subject mastery and trend.
- "Send a cheer" for parents (no API route).
- The web app reads its pending UI strings from `apps/web/src/i18n-pending/*.json`; switch it to the catalogue and delete those files. `SOC.offline_banner` and `SOC.failed` have no screen id, so they are not in the catalogue yet. A person should review `tutor_social:AI-18.queued_row` ("Waiting for internet" / "इंटरनेट का इंतज़ार"), which a builder wrote, and choose one text for the four SET-18 and AUTH-27 strings where web and mobile differ.
- More art from Agnes: palace rooms, league crests, a few scene illustrations.
- Native widgets compiled and tested on devices; Maestro flows 01 to 14 run on a simulator; the iOS rotation unlock for sims checked on a device.

### Content still to write
- Every remaining chapter for every exam (JEE Main is about 9% covered, NEET about 7 to 10% per subject, class 1 has one maths chapter; UPSC, SSC, JEE Advanced and boards classes 2 to 12 have no study content). A subject ships only at 100% coverage.
- More official PYQ papers, starting with NEET once its paper URL is known.
- Rotational Motion: a human reviewer; check the NCERT citations for the ring card and for L = I omega against the PDF; check the Hindi term for tangential acceleration.
- Narration audio for every lesson once voices are chosen.
- Sims requested by lessons (motion graphs so far).

### Before launch
- First real deploy to staging, then production, following `docs/DEPLOY.md`.
- Device testing on iOS and Android, store listings, app review.
- Load test and a security review.
