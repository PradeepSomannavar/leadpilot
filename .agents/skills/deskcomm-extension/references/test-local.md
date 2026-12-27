# Testing the package before submitting — the honest path

Three rungs, from cheap to expensive. Climb only as far as your change requires, and **declare how far you climbed**
when you submit. "I validated the package, I did not bring up the environment" is a better report than a complete report
that nobody measured.

## Rung 1 — the real schema (30 seconds, no Docker)

```bash
bash .agents/skills/deskcomm-extension/scripts/validate-package.sh caminho/do/pacote.json
```

It needs a DeskcommCRM clone with dependencies installed. The script calls the **host's** `parseManifest()`
and `checkCompatibility()` — not a copy of the rules — and prints, when the package passes, the
catalog entry with `sha256` and `byte_length` already calculated. It exits 1 when the package is rejected.

It does not judge the content: an empty-of-meaning package passes here. Passing is the floor, not acceptance.

## Rung 2 — the rehearsal catalog (local, no Docker)

There is a lab catalog in `experiments/extensions/catalog/` — its own process, its own SQLite,
serving artifacts only on `127.0.0.1`. Its README has the sequence
(`init` → `make-example` → `publish` → `export` → `serve`), and the CRM admits the exported file through the
Extensions screen.

**Before using it, check what it validates against.** The CLI is a separate process and carries the
**its own** copy of the rules, written for the v1 contract:

```bash
grep -n "navigation.tasks\|tasks.open\|host_api" experiments/extensions/catalog/catalog.py
```

If the output still requires `permissions == ["navigation.tasks"]` and `capability == "tasks.open"`, the CLI
**refuses** a package that uses the new ports, and its `make-example` generates a package with
`host_api {"min":1,"max":1}` — which the current host considers incompatible. In that state, rung 2 only
works for single-port packages; for the rest, rung 1 is the validation that counts, and rung 3
is the proof. This is a limitation of the lab, not of your package — and it is a useful contribution in itself,
if you want to fix it.

## Rung 3 — the screen, in a VPS-style environment

It is what the repository's Visual QA doctrine requires of any visible change: a fresh database
applied from `supabase/baseline.sql`, the application in production mode, Playwright driving the front end. The extension
journeys already have specs (`tests/e2e/extensions-declarativas.spec.ts`,
`tests/e2e/extensions-recovery.spec.ts`, `tests/e2e/extensions-version.spec.ts`), and the environment recipe is in
the `deskcomm-contribute` skill.

For a **package**, this rung proves what no schema proves: the text fits on the screen, the button's
label tells the truth about where the click leads, and the card makes sense to someone who has never read your README.
If you cannot bring up the environment, say so when submitting — the screen proof stays with the reviewer,
and that is the public agreement.

## What to run if you changed the extensions' **code** (not just the package)

```bash
pnpm test:unit > /tmp/vt.log 2>&1; echo exit=$?
grep -aE "Test Files|Tests " /tmp/vt.log | tail -2
pnpm test:db; echo exit=$?     # toca schema, RLS ou as RPCs fn_extensions_*
```

`pnpm test:unit` **without a path** — the script reaches tests placed in `lib/` and `components/`,
which is where the service and extension-screen tests live. The database invariants
(`tests/invariants/extensions-declarativas.test.ts`) are not in `test:unit`: they run through `test:db`,
with real Postgres, and they are what exercises isolation, idempotency, and preconditions.
