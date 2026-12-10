---
type: doctrine
project: DeskcommCRM
---

# Tests and gates

> Extracted **literally** from `CLAUDE.md` («Tests» section) so the input file fits into the
> Claude Code 40k character limit. `CLAUDE.md` keeps the hard rule and points here;
> here is the complete text, with reasons and measurements. In disagreement, **this** text is valid (it is the original, copied literally), and `CLAUDE.md`'s summary is corrected.

```bash
pnpm typecheck   # tsc --noEmit -p tsconfig.typecheck.json (inclui tests/)
pnpm lint        # eslint next/core-web-vitals
pnpm test:unit   # Vitest (NÃO inclui tests/invariants/** — ver abaixo)
pnpm test:db     # Postgres efêmero + baseline install/update + 364 invariantes
pnpm test:e2e    # Playwright (requer dev server)
pnpm gov:verify  # typecheck + lint + lint:channels + lint:role-rank + test:unit
pnpm cercas      # só as cercas estruturais (projeto vitest "cercas")
pnpm test:journeys  # Playwright com tests/journeys/playwright.config.ts
pnpm format:check   # prettier
```

Just one test:

```bash
pnpm vitest run lib/foo/bar.test.ts         # um arquivo unit
pnpm vitest run -t "nome do caso"           # um caso pelo nome
pnpm test:db tests/invariants/x.test.ts     # um invariante (o script repassa os args ao vitest)
pnpm playwright test tests/e2e/x.spec.ts    # uma spec e2e
```

**⚠️ `test:unit` is NOT `tests/unit/`.** The script is `vitest run` **no path**, and it reaches
the entire repository — tests co-located at `lib/`, `app/`, `components/`, and `hooks/`
inclusive. Measured on 2026-08-28: `vitest run` reaches **566 files**; `tests/unit/` has **388**.
The 178 outside are 133 in `lib/`, 37 in `app/`, 3 in `components/`, 1 in `hooks/` and 4 in `tests/`.

Anyone who reads the script name and runs `vitest run tests/unit` gets a **smaller and easier green** without
realize you got it — and that's what happened in a PR: the suite was reported as green, and what
it was green, it was the cutout. The valid command is `pnpm test:unit`, without path.

Two sister traps, both paid on the same day:

- **Gate chosen is not suite.** `typecheck`, `lint`, `lint:channels` and the surrounding files
may all be green while the suite has 17 failures — none of them touch the file that
it broke. Before opening PR, run the suite, not the gates you remember.
- **Do not cut the output.** `| tail -8` saves the footer and throws away the file NAMES that
failed, which is the only data that allows them to reconcile later. Redirect and filter:

  ```bash
  pnpm test:unit > /tmp/vt.log 2>&1; echo "exit=$?"
  grep -aE "Test Files|Tests " /tmp/vt.log | tail -2                   # ← a AUTORIDADE
  grep -aE "^ *FAIL " /tmp/vt.log | sed 's/ > .*//' | sort | uniq -c   # arquivos + contagem
  ```

**The footer is the authority; the `grep FAIL` is convenience — and he can return
empty WITH faults.** Measured: running without TTY the default reporter sometimes
prints only the summary, and the names of the red files are never
writings. A round with `3 failed` produced a 629 byte log where `FAIL`
does not appear in any position — and the void of this probe reads exactly as
"no failure".

So **compare the two outputs before concluding** — and compare the line
  correct unit: `Test Files N failed` counts FILES, `Tests N failed` counts CASES, and the
`uniq -c` of `grep` adds CASES. Control is against the second line:

  ```bash
  r=$(grep -aE "^ *Tests " /tmp/vt.log | tail -1 | grep -oE "[0-9]+ failed" | head -1)
  g=$(grep -acE "^ *FAIL " /tmp/vt.log)
  echo "rodapé: ${r:-0 failed} | grep contou: $g"   # têm de bater
  ```

If they don't work, before diagnosing *"blind probe"* and re-running the entire suite
with `--reporter=verbose`, check if the divergence is explained by **failure of
collection or hook** (which Vitest prints in the dedicated section `Failed Suites`,
adding to the lines `FAIL` without entering the case footer `Tests ... failed`):

  ```bash
  grep -aoE "Failed Suites [0-9]+" /tmp/vt.log | grep -oE "[0-9]+"   # > 0 ⇒ arquivo/suíte falhou SEM ser por caso
  grep -aqE "^ *Test Files" /tmp/vt.log && echo "log inteiro" || echo "log truncado — o zero não vale"
  ```

The second command is necessary: the section only appears when there is a failure to
suite, so truncated log or command that did not run also returns zero.
If `Failed Suites` is > 0 (and the log is entire), the account closes: `Tests failed` + `Failed Suites` = `grep FAIL`.
The cause (collection syntax failure or `Hook timed out` in `beforeAll`) is in the log itself.
Reserve the *"blind probe"* diagnosis (replace with `--reporter=verbose`) for when
the sections also do not explain the divergence.

**And both can hit zero with the rejected suite.** Vitest leaves with
`exit=1` when there is an **unhandled error** during execution, even with all
tests passing — and this error appears in a THIRD line of the footer, which
neither of the two probes above read:

  ```
   Test Files  866 passed (866)
        Tests  8904 passed | 1 expected fail (8905)
       Errors  1 error          ← só o exit code viu isto
  ```

  Measured on 2026-09-15: `EnvironmentTeardownError: [vitest-worker]: Closing rpc
  while "onUserConsoleLog" was pending`, under load. Summary `0 failed`, `grep FAIL`
empty, exit 1. **The exit code is authoritative; the summary and grep help explain
it.** When the exit code disagrees with both, read the `Errors` line before concluding
anything:

  ```bash
  grep -aE "^ *Errors " /tmp/vt.log      # vazio é o esperado
  ``` (Comparar contra `Test Files` dá
false divergence: `2 failed` of files versus `7` of cases appears to be defective
of the probe and it's just a ruler changed.)

**Local red that is NOT yours:** `lib/ai/dispatcher/rate-limit.test.ts` fails in 5 cases, with
15s timeout each, when `.env.local` has `UPSTASH_REDIS_REST_URL`/`TOKEN` and Redis for the
which they point out is **not up** (in this repo it's the local `serverless-redis-http`, not the cloud).
`tests/setup/vitest.setup.ts` loads `.env.local` into `process.env`, and the module
only uses the in-memory counter when these variables are **absent**. Proven both ways.
In CI there is no `UPSTASH` none, so there the path is the counter in memory and the file passes.

**The invariants are not in `test:unit`.** `vitest.config.ts` excludes `tests/invariants/**` on purpose: this suite needs a real Postgres and runs via `vitest.db.config.ts`, orchestrated by `scripts/test-db.sh`. Just running `pnpm test:unit` and concluding "everything is green" is a false green — RLS isolation has not been exercised.

**Mandatory** checks on the protection branch of `main` (checked in the configuration, not just on paper):

- **`verify`** (`ci.yml`) — typecheck + lint + test:unit.
- **`invariants`** (`ci.yml`) — **fake job**: it doesn't run any suite; fails when the matrix `invariants-majors` does not close in `success`. The matrix is run, one leg per major of the Postgres that the product claims to support, and each leg makes two passes: `pnpm test:db` (baseline in install mode with `ON_ERROR_STOP=1` and update, plus invariants, including RLS isolation between 2 organizations) and `pnpm test:db:update` (updating a database WITH data). To find out which majors today, ask the file instead of this line: `awk '/^  invariants-majors:/,/^  [a-z-]+:/' .github/workflows/ci.yml | grep -A6 'matrix:'`.
- **`build-and-size`** (`perf.yml`) — `pnpm build` em Node 22.
- **`e2e`** (`e2e.yml`) — goes up Supabase local, applies `baseline.sql` and runs **all specs Playwright except the ones `FORA_DO_CI` declares** — **in PR that achieves something it measures**. PR only for documentation, testing another suite, fragment or workflow skips the parts (rule in `scripts/pr-alcanca-o-e2e.sh`, when in doubt it runs), and there the green `e2e` **does not test any screen**. The number came out of here on purpose: it rotted **five** times (the fifth on 2026-08-24, when `inbox-quem-manda.spec.ts` entered), and the condition that PR #242 set to stop recounting had already expired on the fourth. Whoever needs the number runs the command below — the command doesn't get old. Which ones are left out, and why, is what the variable itself says — **don't trust this line, read it**:

  ```bash
  git show origin/main:.github/workflows/e2e.yml | \
    python3 -c "import sys,re; y=sys.stdin.read(); print(sorted({s for _,c in re.findall(r'(FORA_DO_CI):\s*>-\n((?:[ ]{8,}.*\n)+)',y) for s in re.findall(r'[a-z0-9-]+\.spec\.ts',c)}))"
  ```

**This sentence has already aged THREE times, and is the paragraph that denounces aging statements.** It said "the **only one** outside is `vps-fresh-onboarding`" when the variable already listed two (2026-09-04, `inbox-tempo-real`); then he went on to say that the fresh installation journey was without a gate — and on 2026-09-19 **#983** (@webtecnica) put `vps-fresh-onboarding.spec.ts` to run on the CI, with WAHA and Redis for real, so the phrase became the opposite of the state.

That's why it leaves and doesn't come back: the question "does the fresh installation journey have a gate?" is answered by **command**, with the one above (which `FORA_DO_CI` declares) and with this one, which says who the CI **invokes**:

  ```bash
  git show origin/main:.github/workflows/e2e.yml | python3 -c "import sys,re; y=sys.stdin.read(); print('vps-fresh-onboarding no CI:', 'vps-fresh-onboarding.spec.ts' in {s for _,c in re.findall(r'(SPECS_PARTE_\d+):\s*>-\n((?:[ ]{8,}.*\n)+)',y) for s in re.findall(r'[a-z0-9-]+\.spec\.ts',c)})"
  ```

The two outputs close against each other because `tests/unit/e2e-cobertura-completa.test.ts` disapproves spec that is neither in `SPECS_PARTE_*` nor in `FORA_DO_CI`: absence of the first output is presence in the second, and no spec falls in the gap between the two.

What **doesn't** get old and that's what matters: `vps-fresh-onboarding` is the **P0** of the Visual QA doctrine because the fresh installation is the product that is sold. Having a gate does not eliminate testing on the screen (DoD 12) — gate proves that there was no regression, not that the experience was good. And the caveat at the beginning of the item still stands: in PR that skips the parts, the green does not show any screen, including the fresh installation.

**Don't trust `grep` in the entire file.** `grep -oE '[a-z0-9-]+\.spec\.ts' .github/workflows/e2e.yml | sort -u | wc -l` counts who is CITED, not who is INVOCATED: `FORA_DO_CI` is a YAML variable like the others and goes into the count. (Until 2026-08-14 this paragraph blamed "mentions in comments", and that is false — measured, the set of specs cited outside of variables is **empty**.) What runs are the `SPECS_PARTE_*`:

  ```bash
  ls tests/e2e/*.spec.ts | wc -l                    # quantas existem
  python3 - <<'PY'                                  # quantas o CI invoca
  import re
  y = open(".github/workflows/e2e.yml", encoding="utf-8").read()
  print(len({s for _, c in re.findall(r'(SPECS_PARTE_\d+):\s*>-\n((?:[ ]{8,}.*\n)+)', y)
               for s in re.findall(r'[a-z0-9-]+\.spec\.ts', c)}))
  PY
  ```

**Why is there no more number here.** The fix this paragraph called for was to put the prose under gate — `tests/unit/e2e-cobertura-completa.test.ts` also charging the text here. Removing the number is better and cheaper: there is nothing to police, and the difference between disk and CI remains monitored where it matters, in the test itself, which fails every new spec that is not in `SPECS_PARTE_*` or in `FORA_DO_CI` **with a written reason**. Prose that no gate reads is prose that diverges; prose that does not state a number has no way of differing.
- **`imagens-ok`** (`publish-image.yml`) — fails when any of the three Docker images do not build. **It is mandatory since 2026-08-13**; this file said the opposite in another paragraph (see the packaging doctrine above, already corrected).

All **five** are **required** — measured on 2026-08-14 in the protection branch:

```console
$ gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts|join(", ")'
verify, build-and-size, invariants, e2e, imagens-ok
```

Two fixes that this block has already paid for: `e2e` was added to the list after the file was written, and
the previous version said that it is "not yet mandatory"; then `imagens-ok` came in and the file
followed by saying "four". A screening that reads either version measures against the wrong ruler —
which is the #1 failure mode of the screening procedure. **Check the source before trusting
any list here**, with the command above.

**Where the jobs run.** The account has the Pro plan: up to **40** simultaneous jobs on GitHub machines
(measured 39 on 09/18/2026, with 180 in line). The heavy jobs of **our** work (push on `main`
and branch PR from this repository) can go to **own executor** (`infra/custom-executor/`)
when the repository variable `EXECUTOR_PROPRIO` is worth `ligado`; Fork PR always runs on GitHub,
and the publication of `main` too. Two rules that cannot be negotiated:

- **Fork guard lives on the machine, not in YAML.** In fork PR, GitHub runs the workflow
fork, which can rewrite `runs-on:`. The one who refuses is `infra/custom-executor/only-the-that-and-our.sh`,
recorded in the image as a runner input hook. Changing the expression of `runs-on` is not changing the
security — and relaxing your guard is.
- **Image that the park installs is never built on our machine.** `build-and-push` and
`promover-stable` are at `ubuntu-latest`; jobs `*-sobe` only go to the machine in PR.

Watched by `tests/unit/executor-proprio-so-roda-o-que-e-nosso.test.ts`. Emergency button:
delete the variable `EXECUTOR_PROPRIO` — new jobs are immediately returned to GitHub. **The merge queue
(merge queue) from GitHub is not available** in this repository (personal account; measured on 09/18/2026:
the rule is rejected with 422 and a common rule in the same format is accepted) — batch integration of the
screening (`triage/TRIAGEM.md` §3-quinquies) is what fulfills this role.

When working with schema, RLS, RBAC, assignment, scope, routing, follow-up, webhooks or automations: run `pnpm test:db` **locally** before opening PR. It's the only way that exercises the `baseline.sql` that the self-hoster actually applies.

---
