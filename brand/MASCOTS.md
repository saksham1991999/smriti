# Smriti mascots (plush)

Four plush-style mascots for Smriti, generated with the Mascot Designer skill
(`.agents/skills/Mascot Designer/mascot-designer/`) on 2026-11-04. They all carry
the same promise — **a friend who remembers with you** — with a different flavour each.
Character canon (cat/dog personalities, moods, pet-room) lives in `DESIGN.md` §6.3;
the logo they sit beside is in `brand/logo/` ("sprout and spark").

Status: **draft — owner picks final per mascot before production use** (same convention
as `design/mocks/assets`).

## The four

| Mascot | Is | Stands for | Signature feature |
| --- | --- | --- | --- |
| **Miso** | cream-and-orange plush cat, royal-blue collar, gold bell | The companion who sits with you while you revise and notices what is fading | The gold bell — it pings when it's time to revise |
| **Bruno** | golden-brown plush puppy, floppy ears, blue collar + gold tag | The friend who is always glad you came back and brings your revision to you | The gold tag on the blue collar — everything you learned, kept safe |
| **Gaju** | powder-grey plush elephant, cream inner ears | The one who never forgets — nothing you learn is ever lost | The trunk curled into a spiral — the shape of holding on |
| **Ankur** | green plush sprout with twin head-leaves | Your memory growing a little every day (the logo's sprout, alive) | The two leaves that perk upright when a memory clicks |

Brand colours used as accents (never as body colour): primary `#3557E8`, streak gold
`#F5A300`. Palette per mascot is in its `mascot.json`.

## What's in each folder (`brand/<Name>/`)

- `<Name>.mp4` — 32 s film of the mascot living in a demo iPhone app and Mac app, doing every move (with Smriti's own words).
- `<Name> character sheet.png` — name, meaning, palette, all moves.
- `ios/<Name>.xcassets` + `ios/<Name>View.swift` — drop-in SwiftUI kit (iOS 17+, macOS 14+): `<Name>View(move: .celebrate)`.
- `web/mascot.js` + `web/<slug>/` — web custom element: `<mascot-view src="/<slug>" state="hello">`.
- `png/` — every pose at 1024 px, transparent.
- `HOW TO USE.md` — full integration guide.
- Working files: `brief.json` (the design brief + film words), `mascot.json`, `concepts/`, `poses/`, `raw/` (incl. `attempts/`), `qa/`. Safe to gitignore `raw/` and `qa/` if the repo gets heavy.

## The moves, and where they belong in Smriti

| Move | Put it on |
| --- | --- |
| `idle` | default, wherever it rests |
| `appear` | first launch, sheet/modal opening |
| `hello` | onboarding, welcome back, sign-in done |
| `think` | loading, syncing, AI at work (waits over ~1 s) |
| `celebrate` | real wins only: deck completed, streak kept, milestone |
| `oops` | errors with a way out (no connection, sync failed) — always beside the fix |
| `sleep` | empty states, offline, night mode |
| `point` | one tip at a time: new feature, next step |
| `love` | thank you, rate us, favourites |
| tap | squish on touch, always on |

Manners: one mascot moment per screen; never on top of a button; `celebrate` earns its
place; words take the blame, never the person ("That didn't load", not "You failed").

## Platform notes

- **Web (site + web app)**: copy `web/mascot.js` and `web/<slug>/` into `public/`, load the module once, use `<mascot-view>`.
- **iOS/macOS (native SwiftUI)**: the `ios/` kit drops straight into an Xcode project.
- **Expo/React Native**: the SwiftUI kit does **not** drop in. Use the `png/` poses for static moments now; porting `web/motion.json`-style motion to Reanimated is a follow-up.
- Existing draft pet art in `design/mocks/assets/` (flat soft-3D style) is superseded by these plush packs once a mascot is approved per context.

## Where the mascots are wired (2026-11-04)

Runtime + pose folders live at `apps/site/public/mascots/` and `apps/web/public/mascots/`
(`mascot.js` + `miso/ bruno/ gaju/ ankur/`). Focus rule everywhere: **progress, status and
playful moments only — never inside an active lesson, mock or timed practice** (the pet may
appear only on pause/exit, break, and end-of-session screens).

**Web app** (`apps/web`) — animated through the design system's renderer seam, not per screen:
- `src/platform/mascotPet.tsx` implements `PetRenderer` (mood → move: happy→idle, excited/proud→celebrate, curious→hello, thinking→think, sleepy/tired/resting→sleep, sadButHopeful→oops; species cat→miso, dog→bruno; reduced motion → pose still) and is passed as `renderPet` in `App.tsx` (`UIProvider`). Every existing `PetView` / `PetAvatar` / `EmptyState pet` placement is now the animated plush pet: Home header avatar, streak check-in, review pre/post states, plan, search, guardian, parent, Feynman, voice, palaces, insights, labs, pet room, focus-mode setup and breaks.
- Explicit swaps: `LessonComplete` (was still `cat-celebrate`) → live `PetView mood="excited"` (celebrate + confetti, post-lesson only); `ProWelcome` (PAY-09) and the `MergeNotice` success dialog → live celebrate the same way; `NotFound` → sleeping pet; `ErrorView` → sad-but-hopeful pet beside Try again. `RouteLoading` deliberately stays a spinner (it also covers lesson loading).
- Onboarding `ONB-10` buddy step: the header pet is always present and switches species live (miso ↔ bruno) as the learner taps Cat/Puppy.
- Still-fallback art: `apps/web/public/assets/{cat,dog}-{base,celebrate,thinking,wave,sleepy,worried,proud,resting}.webp` are now plush 512px webp renders (used when the runtime is unavailable and by any direct `Illustration` slot, e.g. the paywall promo); alt texts in `src/assets/alt-text.json` updated to match.

**Marketing site** (`apps/site`, bilingual en/hi):
- `Base.astro` loads the runtime once; `Hero.astro` shows Miso (hello) + Bruno (idle) live instead of the static pets scene (alt text: `hero.mascotAlt` in `src/i18n/en.ts` + `hi.ts`); `CtaBand.astro` shows Miso (celebrate→idle); the 404 page shows Gaju thinking; `HowItWorks.astro` step 3 "Review and grow" shows Ankur (celebrate→idle) — the one live mascot on that screen, steps 1–2 stay static.
- Pricing, FAQ, TryLesson etc. stay static — one mascot moment per screen.

**Expo mobile** (`apps/mobile`) — static plush art this pass:
- `assets/illustrations/{cat,dog}-{base,celebrate,thinking,wave,sleepy,worried,proud,resting}.webp` replaced with plush 512px webp renders (same filenames, so ui-native's `PetView`/`Illustration` fallbacks show the plush pet everywhere mobile already renders a pet); alt texts in `illustrations.json` updated. Feature illustrations (cat-reading, cat-plant, cat-price-tag, cat-shield-key) keep the older draft style — new scene art is a follow-up.

**Not wired (follow-ups)**: animated mascot on Expo (ui-native's `renderPet` seam awaits an RN port of the motion); Gaju/Ankur inside the app (Ankur stays the streak-plant visual, PlantView untouched; Gaju is site-only for now); app icons from a mascot.
