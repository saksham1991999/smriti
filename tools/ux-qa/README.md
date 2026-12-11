# UX QA tools

Run from the Smriti repository root.

```sh
node tools/ux-qa/screen-quality.mjs
```

The command writes `docs/screen-quality-matrix.json` and `docs/ux-contract-frames.html`. The matrix
is generated from `docs/SCREENS.md`, the UX specs, and mock `data-id` attributes. The contract gallery
contains one frame for every planned screen without a high-fidelity mock. Each frame includes route
and entry metadata, shared chrome, ScreenFrame/Button/RouteResolver component slots, English and Hindi copy,
and subject, pet, and neutral asset slot metadata with applicable states.

`work/ux-qa/` is the output directory for browser screenshots, device evidence, and audit reports.

## Evidence commands

Run the web screenshot matrix after building the fake web app.

```sh
SHOTS_DIR="$PWD/work/ux-qa/screens" pnpm --dir apps/web exec playwright test e2e/screens.spec.ts --project=fake
```

The matrix covers the 27 high-value route and transition states declared in `apps/web/e2e/screens.spec.ts` at 390, 600, 1024 and 1440 CSS pixels in English and Hindi with light and dark colour schemes. The 155 screens without high-fidelity mocks use the generated contract gallery. The existing mobile Maestro flows are under `apps/mobile/maestro`. Device and provider evidence requires a connected simulator or device and is recorded separately from source coverage.

Generate the evidence inventory with `node tools/ux-qa/evidence.mjs`. It writes `work/ux-qa/evidence.json` and prints the same report. It reports available Playwright and Maestro flows, canonical screenshot and contract-frame paths, and provider checks that require a device.
