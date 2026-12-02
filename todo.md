# To do

Open items from the mobile audit and the untangle work (merged to main on 2026-12-02).
Full findings: `../work/untangle/findings.html`. Knot diagram: `../work/untangle/diagram.html`. Both are outside the repo, next to it.

## Bugs

- [ ] **Buy Pro in release builds (bug 2).** RevenueCat is not built. Add the SDK, the keys and the store products. Today a store error shows the failed line on the paywall (`apps/mobile/app/paywall.tsx`).
- [ ] **Stable retry keys for the remaining writes (bug 4).** Feynman attempts, time requests, data export, account deletion and the social writes make a new idempotency key on each tap. Wrap each in `app.idempotent(intent, send)` (`apps/mobile/src/services/app.ts`).
- [ ] **Failed account merge (bug 1).** The app now signs in to the verified account and shows the generic error. The guest progress is not added, web shows no message, and the server still blocks sync for that guest (`apps/api/smriti_api/services/sync.py`). Decide the server rule and the copy.
- [ ] **XP shows twice after a late lesson save failure (bug 8).** If `completeLesson` throws after it adds XP, Try again adds it again until the next state pull.
- [ ] **Failing-first tests.** Bugs 8, 15, 19, 20 and 21, plus the timer, deletion check, first-visit retry and drill finish items of bug 24, have no test that fails without the fix.

## Knots not untangled

- [ ] **K11: two React versions.** lesson-player-web uses react 19.3.1; lesson-player-native and app-core use 19.2.3. Align them, then move the shared narration hook to `packages/lesson-core`.
- [ ] **D1: merge coordinator copied in mobile and web.** High risk (account data). Move to app-core with tests on both sides.
- [ ] **D2: `app.deps` reach-through.** About 130 uses in 54 files. Replace in batches.
- [ ] **D3: `safeSvg` contracts differ.** Each side has a passing test for its own contract. Pick one.
- [ ] **D4: stand-in "minutes studied" stat** in `apps/mobile/app/plan.tsx`. Product decision.

## Lower priority

- [ ] Fake API twins in mobile and web (dev only, large).
- [ ] Phosphor icon shims: remove when the icons move to tokens.
- [ ] 78 `as unknown as` casts and the `ponytail:` / `shortcut:` debt comments.
- [ ] Implicit state machines listed in `../work/untangle/findings.html`: most gaps closed with the bug fixes; not re-checked one by one.

## Not verified

- [ ] No native iOS or Android build was run after the fixes. Only the Metro export (`export:ios`), tests and the web build ran.
