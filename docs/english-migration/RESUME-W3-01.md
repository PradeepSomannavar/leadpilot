# W3-01 checkpoint — 2026-12-04

## Resume here

**Branch:** `en/W3-01-identifiers` in `C:/Users/Asus/lp-wt/W1-INTEGRATION`.
**HEAD:** `3392a0db1` (`en(W3-01): apply exported identifier map W2-EXP-01`), pushed to
`PradeepSomannavar/leadpilot`; local and remote are identical and the working tree is clean.
**Base:** `feat/english-code` at `ac6011341` (PR #55, W1 merged).

**Done: `W2-EXP-01.json` — 938 identifiers, 1,159 files.** Every changed line is a pure
substitution (`git diff --numstat` reports equal add/delete counts in every file). Typecheck is 0.
The focused 213-file suite (all files that mock a renamed module plus the guard tests touched by
hand) was compared file by file against a clean worktree of `ac6011341`: the same 19 files fail on
both, with the same test count once the last `moldeDoDegrau` assertion was updated. Those 19 are
pre-existing W1 failures; they are not W3 regressions.

**Not yet run for W3-01:** full `pnpm test:unit`, `pnpm lint`. Both are the ticket gate and must
run after the last map, with the same base comparison for the unit suite.

**NOT started: `W2-EXP-02.json`.** A dry run was interrupted at 850/1524 identifiers when the
session was saved. `--dry` wrote nothing and the apply command never ran, so there is nothing to
revert. Start it from a clean tree.

## Remaining maps, in order

`docs/english-migration/maps/04-identifiers/`:

| Map | Symbols |
|---|---:|
| W2-EXP-01 | 938 — **done** |
| W2-EXP-02 | 1,524 |
| W2-EXP-03 | 778 |
| W2-EXP-04 | 701 |
| W2-EXP-05 | 1,979 |
| W2-EXP-06 | 1,551 |
| W2-EXP-07 | 632 |
| W2-EXP-08 | 1,313 |
| W2-EXP-09 | 797 |

Per map: dry run, apply, typecheck, fix string-keyed references, repeat typecheck, commit, push.

```powershell
$env:NODE_OPTIONS='--max-old-space-size=8192'
node tools/english-migration/rename.mjs symbols docs/english-migration/maps/04-identifiers/W2-EXP-02.json --dry
node tools/english-migration/rename.mjs symbols docs/english-migration/maps/04-identifiers/W2-EXP-02.json
pnpm typecheck
git add -A; git commit -m "en(W3-01): apply exported identifier map W2-EXP-02"
git push origin en/W3-01-identifiers
```

One commit per map, as the ticket requires.

## What `rename.mjs symbols` does not catch

The tool uses the TypeScript language service, which misses four classes of reference. All four
were hit by EXP-01; expect them again.

1. **Re-export chains.** A symbol declared in `foo.ts` and re-exported by `barrel.ts` is not
   renamed in files that import it from `barrel.ts`. Typecheck reports
   `Module ... has no exported member 'oldName'`. Fix the consumers and the barrel by hand (or
   add the barrel as a second map entry with the same `new` name).
2. **`vi.mock` factory keys.** Tests mock a module with object keys named after its exports.
   `vi.mock("@/lib/x", () => ({ oldName: vi.fn() }))` keeps working as text but the real module
   now exports `newName`, so the test blows up at runtime even though typecheck passes.
3. **Source-reading guard tests.** Tests that `readFileSync` a file and assert
   `toContain("oldName(")` or `toMatch(/oldName/)` fail until the expectation is updated.
4. **Local collisions.** If a caller already has a local variable named like the new export
   (`const signupMode = await signupMode()`), rename the local, not the export. EXP-01 needed
   three: `signupModeValue`, `companyMfaRequired`, `deliveryKey`, and `owners` in the agenda page.

## Helper scripts used for EXP-01

Copies live in `test-results/english-migration/w3-01/` (ignored by git, local to this machine):

- `w3-01-fix-mocks.mjs` — scans every `vi.mock`/`vi.doMock` whose module has renames and replaces
  the stale key in the factory's file. It reported 202 files / 329 edits for EXP-01, then 0.
  Change the map path at the top before running it for the next map.
- `w3-01-exp01-precise.mjs` — lists remaining old names in files that import the declaring module
  or read its source. Triage the output: JSX prop names and same-named local fields are false
  positives; `toContain`/`toMatch` assertions and `describe("oldName")` are real.
- `w3-01-exp01-leftovers.mjs` — whole-repo word scan. Noisy because the same Portuguese name
  exists in modules owned by later maps; use it only to confirm a name is gone from its own files.
- `w3-01-bad-specs.mjs` — finds `vi.mock`/`import()` specifiers that do not resolve. It caught the
  fixer rewriting the *file path* `@/lib/auth/escritaDeAdminOuRecusa` to the new identifier.
  Never let a bulk replacement touch a module specifier.

## Before the full unit gate

- Run `pnpm lint`; expect 0 errors, warnings may differ slightly.
- Run the full `pnpm test:unit` and save the per-file failing set.
- Compare with a clean `ac6011341` worktree, not with the W1 aggregate alone. A baseline worktree
  is already at `C:/Users/Asus/lp-wt/W3-BASE` (detached at `ac6011341`, `node_modules` junction to
  `W1-INTEGRATION`). Rebuild with:
  ```powershell
  git worktree add --detach C:/Users/Asus/lp-wt/W3-BASE ac6011341
  New-Item -ItemType Junction -Path C:/Users/Asus/lp-wt/W3-BASE/node_modules `
    -Target C:/Users/Asus/lp-wt/W1-INTEGRATION/node_modules
  ```
- Invoke vitest through `.\node_modules\.bin\vitest.cmd run @files`; passing a single
  space-joined string through `pnpm` silently becomes one filter argument on Windows.
- Known pre-existing failures seen in the focused set: `motivo-do-meet.test.ts` expects
  `motivo.codigo` while the route already says `reason.codigo` on base; the `/app` shell tests,
  `salvarConfiguracaoDaInstalacao`, branding and platform-theme tests fail on base because W1
  changed text or `next/headers` mocks. Do not "fix" these as part of W3.

## After W3-01

Tag/PR for W3-01, then W3-02 (paths), W3-03 (schema), W3-04a–h (code against schema), W3-05/06.
W3-02 is the first one that moves files; do not fold path moves into W3-01.
