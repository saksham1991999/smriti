# UX review toolchain

This file records the review tools used for Smriti UI work. These tools inspect source or a local
build. They do not receive production data and are not shipped in the app.

## Pinned sources

| Tool | Scope | Pin | Licence |
|---|---|---|---|
| `impeccable` (optional) | Product-aware critique, audit, harden, adapt and polish | `https://github.com/pbakaus/impeccable` at version 4.8.0 (commit pin pending) | Not checked: the installed skill has no licence file |
| Vercel Agent Skills | Web and React Native review rules | `vercel-labs/agent-skills@5a37a6329fbad3666c3207392a6a7c0110e92efb` | MIT |
| Web Quality Skills | WCAG, performance and best-practice review | `addyosmani/web-quality-skills@afa8da942115f2961fdbfa80807ea0b232ff6c00` | MIT |
| Playwright MCP | Browser automation and accessibility-tree evidence | `@playwright/mcp@0.0.86` from `microsoft/playwright-mcp@1c3292069e5e04b6f206734eaa64464c6fc10cea` | Apache-2.0 |

`impeccable` is optional. Its licence is not recorded and it has no commit pin yet, so it is not part of the default toolchain. Add it to the review loop only after both are recorded in the table above.

Storybook MCP was reviewed but is not part of the default setup because the repository already has
native and web galleries. Add it only if those galleries cannot expose a needed component state.

## Review loop

1. Generate the screen quality matrix with `node tools/ux-qa/screen-quality.mjs`.
2. Verify the nine-batch mapping with `node tools/ux-qa/batch-coverage.mjs`.
3. Start the web gallery and inspect required panes with Playwright MCP.
4. Run the web accessibility and responsive checks, then the focused Native and Maestro checks.
5. Store screenshots, device evidence, and reports under `work/ux-qa/`, which is rebuildable output.
6. The verified browser evidence for this pass is the Playwright CLI fake journey for 27 high-value route and transition states in English and Hindi. The 155 screens without high-fidelity mocks remain represented by contract frames. Playwright MCP remains a separate manual gate. Axe checks run in the existing web journey suite.

In a read-only checkout, set `UX_QA_OUTPUT_DIR=/tmp/smriti-ux-qa` before running the matrix command.

External tools must remain review-only. Do not add them to production dependencies or give them write
access to Supabase, payment providers, analytics stores or user content.
