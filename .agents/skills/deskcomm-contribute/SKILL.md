---
name: deskcomm-contribute
description: 'Contribution guide for developers preparing code and pull requests, especially from forks. ALWAYS use when someone wants to contribute, fix a bug, implement a feature, open or update a PR, create a migration, resolve a conflict with main, or asks how to test, whether their branch is behind, or why CI failed — and before any commit in a clone that does not belong to the maintainer. Mirrors triage by measuring before the PR what maintainers measure afterward (branch staleness, migration triple, fork branding in the diff, release fragment, missing tests, visual proof), installing git hooks, and preventing rework and rejected PRs.'
metadata:
  publico: external contributor, agency developer, fork
  espelho-de: triage/TRIAGEM.md
---

# Contribute without rework

Contributors here rarely fail for lack of ability; they fail because they do not know the criteria.
Those criteria exist, but are spread across three documents (`CLAUDE.md`, `CONTRIBUTING.md`, and
the triage procedure, over 100 KB) and are applied **after** the PR by maintainers. This guide
applies the same criteria **beforehand**, on your side, so the PR is ready. The historical rejection
rate for fork PRs is zero. Rework is the bottleneck, and measurement prevents it.

## How to work

- **Advise; do not block.** Measure and show the results; only git hooks block, and only for
  irreversible actions (pushing to `main`, or a migration missing its required triple). A person
  who still wants to proceed can do so, knowing what triage will find.
- **Measure from the source; never copy numbers.** The required-check list, spec count, and CI
  coverage change every week; include the command that produced each claim.
- **State what you did not measure.** A PR that says "I did not run e2e because I don't have Docker"
  is better than one that claims every check passed. Maintainers verify what remains; that is the
  public standard.
- **Sabotage before saying "tested."** A test that does not fail when the fix is removed does not
  protect anything.

## Step 0 — identify the contributor

This step comes **before** bringing in `main` (Step 1), so do not assume the script exists in the
clone: forks created before 2026-09-10 may not have it, and this guide may have come from a global
installation. The command below looks for the script at the clone root (it works from any
subdirectory) and, if not found, in the three global directories where `instalar-guias.sh` puts
guides. Paste it as-is from wherever you are:

```bash
r="$(git rev-parse --show-toplevel 2>/dev/null)"; s=""
for g in ${r:+"$r/.agents/skills"} ~/.claude/skills ~/.agents/skills ~/.gemini/config/skills; do
  [ -f "$g/deskcomm-contribute/scripts/who-sou.sh" ] && { s="$g/deskcomm-contribute/scripts/who-sou.sh"; break; }
done
if [ -n "$s" ]; then bash "$s"; else
  echo "NÃO MEDIDO — não achei o quem-sou.sh ${r:+no clone $r }nem nas pastas globais dos guias." >&2
  echo "Instale os guias pelo comando de uma linha do README (https://github.com/melgarafael/DeskcommCRM#readme) e rode de novo." >&2
  false
fi
```

The result reflects the directory **where you ran the command**, not where the script lives:
outside a clone it is `contribuidor — fora de um clone git`, and it updates automatically when
you run it from inside the clone.

The result determines the rest of this guide. There are three outcomes:

- Starts with `mantenedor`: this guide stays quiet—maintainers have their own process (triage,
  gov-loop) and hooks in `loop/hooks`. Continue only if explicitly asked.
- Starts with `contribuidor`: continue. The script explains **why** (Git email in `.mailmap`,
  `gh` account, `gh`, and whether `origin` is a fork).
- Starts with `NÃO MEDIDO` (and the block exits with an error): the script is in neither the clone
  nor the global guide directories. This may be an older fork without a global installation or a
  terminal outside a clone. No one has been classified; do not treat the user as either a
  maintainer or contributor based on this result. Install the guides using the one-line command in
  the README, which the output points to, and rerun this step. It works from any directory,
  including a fork whose `main` does not yet contain the script.

## Step 1 — anchor to `origin/main`, never the working copy

```bash
git fetch origin
MAIN=$(git rev-parse --short origin/main); echo "main=$MAIN"
B=$(git merge-base origin/main HEAD)
  echo "atraso=$(git rev-list --count $B..origin/main) proprios=$(git rev-list --count $B..HEAD)"
comm -12 <(git diff --name-only $B origin/main | sort) <(git diff --name-only $B HEAD | sort)   # sobreposição
```

- A **new branch** starts from `origin/main` of **this** repository, with a name such as (`fix/what-it-fixes`),
  never from the fork's `main`: the fork's `main` carries installation-specific customizations
  (branding, `.env`, config), and a PR from it proposes all of them to the entire product. This has
  happened before: seven files containing a client's brand merged without conflict (PR #465).
- **Behind > 0** → merge `main` into your branch: `git merge --ff-only origin/main` if `own=0`,
  otherwise `git merge origin/main`. Never use `reset --hard` or `push --force`; they destroy work.
  Resolve conflicts by reading both sides (see "conflito" in `references/pre-voo.md`).
- **Overlap** (files also changed on `main`) is where conflicts arise: merge early, not at
  PR time.
- CI tests **the branch**, not the merge result (`strict=false` in `main` protection): a green
  check on a stale branch proves nothing about the merge.

## Step 2 — install the hooks (once per clone)

```bash
bash .agents/skills/deskcomm-contribute/scripts/install-hooks.sh
```

Only three guards: `pre-commit` rejects a new migration without an appendix in `baseline.sql`,
  without a `-- manifest: <descrição>` line in the `.sql` header in the same commit, or with a
migration number (`NNNN`) or timestamp already used in the **checked population**—the PRODUCT
main (the remote pointing to `melgarafael/DeskcommCRM`, whatever its name; on a fork,
`origin/main` is the fork's main and does not count), plus `refs/heads` and `refs/remotes`.
That population does not include open PRs; the hook message says so and points to
`pnpm checar:colisao-de-migration`, which also checks open PRs. `NNNN` comes from the canonical filename position
(`^[0-9]{14}_([0-9]{4})_`), and the rule is in `migration-populacao.sh`, in the repository root's `scripts/` directory (issue #1273);
`pre-push` rejects pushes to `main`; both hooks also warn (without blocking) when
the commit is signed as `root@…` or has no email—the work will not appear on the author's GitHub
profile. Maintainers use their own hooks (`loop/hooks`); the script refuses to overwrite them.

## Step 3 — before coding

- Read the doctrine for the area you will change: `deskcomm-doctrine` highlights the three most
  costly rules (multi-tenancy with RLS, the migration triple, and no feature naming a provider) and
  instructs you to read `CLAUDE.md` from `origin/main`, not a summary.
- Issue: comment "I'll take this" before coding; a maintainer will assign it. If there is no response within 48 hours, start and
  mention it in the PR. Do not duplicate an issue assigned to someone.
- System component (lead, agent, follow-up, screen, worker, metric)? Load `living-system`
  — the Living System Checklist is part of the Definition of Done.

## Step 4 — preflight before opening the PR

```bash
bash .agents/skills/deskcomm-contribute/scripts/pre-voo.sh
```

It reports, with each measurement and its command, what maintainers will check: branch staleness
and overlap, non-product files in the diff (branding, `.env`, fork config), secrets in the diff,
new `console.log` calls (lint only warns), new migrations and their required triple, hand-written
version sections in `CHANGELOG.md` (a blocker because releases are cut automatically), a `.changes/`
fragment, authority documents touched, and commit identity. See `references/pre-voo.md` for what
each item means and what to do.

Then run the gates that CI runs automatically—the full suite, not just the checks you remember:

```bash
rm -f tsconfig*.tsbuildinfo; pnpm typecheck; echo exit=$?
pnpm lint; echo exit=$?
pnpm lint:channels; echo exit=$?
pnpm test:unit > /tmp/vt.log 2>&1; echo exit=$?; grep -aE "Test Files|Tests " /tmp/vt.log | tail -2
pnpm test:shell; echo exit=$?          # se tocou hostgator-setup-kit/, Dockerfile* ou compose
pnpm test:db; echo exit=$?             # se tocou schema/RLS/RBAC (precisa de Docker)
pnpm build; echo exit=$?
```

Without a path, `test:unit` covers the entire repository, including tests alongside the code;
`vitest run tests/unit` is a smaller green check. Do not truncate output with `tail`: the summary
is authoritative, and failing test filenames are necessary to reconcile results.

## Step 5 — the missing test, and sabotage

Did behavior change? Then there must be a test that fails without your change. If there is none,
write one. Then **commit** and sabotage the fix: revert only the fix line (not the commit), predict
how many cases will fail and which ones, run the test, check the count, and restore the line. Put
"1 failure out of N, as predicted" in the PR. Sabotaging before committing has caused lost work
more than once.

## Step 6 — UI proof (if you changed UI or a user journey)

Repository doctrine: `curl` does not prove user experience. Use Playwright to drive the frontend
against a fresh database from `baseline.sql`, with optional environment variables **absent** (the
real state of a new installation). The complete local setup, in order and with prerequisites, is
in `references/local-e2e-recipe.md`. If you lack Docker or time, report what you did verify
(unit tests and any manual test, step by step) and say UI proof remains for the maintainer. That is
the public agreement, not a failure.

Add new specs to `SPECS_PARTE_N` in `.github/workflows/e2e.yml` (or `FORA_DO_CI` with a written
reason); `tests/unit/e2e-cobertura-completa.test.ts` rejects orphaned specs.

### If the flow goes through an AI agent, measure both sides

An acceptance case that goes through the agent **is not proven by its passing result alone**. Every
such case **must be paired** with a direct measurement of the tool using the **same raw input**:
through the UI and agent, and by calling the tool directly outside the agent. This is not "in
addition to"; it is "together with." **The pair is the unit of measurement**; one side alone does
not establish what was tested.

Include both measurements in the PR. The case counts as evidence only when **both agree**.

```
"quero 2 iphone 15"
   pelo agente     -> "é o 128 ou o 256?"        VERDE  (e o verde era real)
   pela ferramenta -> []                          VERMELHO
```

When they disagree, **you measured the model, not the tool**: the passing result measured the
model's ability to compensate for the tool, and the defect remains. That is how defect #476 passed
a test suite expected to catch it. The full rule and the case that led to it:
[`docs/doctrine/paired-verification.md`](../../../docs/doctrine/paired-verification.md).

The pair does **not replace** UI proof—the UI is still the only way to catch a prompt that does not
call the tool or an agent that escalates instead of serving the customer.

## Step 7 — the release fragment (not the CHANGELOG)

Did something change that a VPS operator will notice? Add `.changes/<kebab>.md`:

```markdown
---
impacto: capacidade_nova        # nada_mudou | capacidade_nova | exige_acao
secao: adicionado               # adicionado | alterado | corrigido
titulo: O que muda, na voz de quem usa
---
Um parágrafo do ponto de vista do operador. Sem título, sem ⚠. Crédito: @seu-usuario.
```


`pnpm release:conferir` validates the format. **Never** write `## [1.x.y]` in `CHANGELOG.md`:
release cutting is automatic, and a hand-written section once nearly published a version when a
PR was merged. Use `exige_acao` only if the operator must do something on the VPS (for example,
set a new required variable); in that case, the installer must prompt for it.

The fragment becomes the public release note: the website publishes `CHANGELOG.md` in three
languages at [deskcomm.com.br/changelog](https://www.deskcomm.com.br/changelog). Write for people
who have never seen the code.

**Changed a guide** (`.agents/skills/deskcomm-*`: its name, purpose, or invocation)? Run
`pnpm skills:sync` and note in the PR that the website's guides page
([deskcomm.com.br/guias](https://www.deskcomm.com.br/guias), `conteudo/guias.ts` in the
`deskcomm-site` repository) must be updated; otherwise it will teach a
guide that no longer exists.

Both pages are updated through a PR to `deskcomm-site`; a `404` on either link means that PR has
not landed yet, not that the path is wrong.

## Step 8 — the PR

- **Title** in the imperative and from the user's perspective (`fix(agenda): a consulta remarcada não
  some do dia` is a real example); use conventional commits. Portuguese is also accepted.
- **Body**: what changes for users; `Closes #N`; what you measured (commands and output, including the `test:unit` summary, sabotage, and UI proof); and a **"What I did NOT measure"** section. This separates measurements from reports.
- **Identity**: `git log --format='%an <%ae>' origin/main..HEAD | sort -u` — if `root@…` or an email that is not yours appears, the work will not show up on your profile. Fix it before pushing (`git config user.email`, `git commit --amend --reset-author` on your commits). Triage also uses this identity as the author when porting your work.
- **Maintainer edits**: with "Allow edits by maintainers" enabled (check with
  `gh pr view <n> --json maintainerCanModify --jq .maintainerCanModify`), triage may push a fix or
  merge `main` into your branch after notifying you in the PR. Before pushing again, run
  `git pull --no-rebase`—never `--force`.

What may look like an error after opening the PR—but is not—and how to track CI:
`references/after-the-pr.md`. Common contributor mistakes, with the PR numbers where they
occurred: `references/errors-recurring.md`.

## Never do these things

- `git reset --hard`, `push --force`, `rebase` of already-published commits, `stash pop` in a worktree
  that is not yours (the stash is shared between worktrees and imports somebody else's work).
- Do not edit an already-applied migration; fix it with a new forward migration and another appendix.
- Do not touch a worktree with uncommitted changes that is not yours.
- Do not change the product's brand constants, screen titles, or `.env` for "your installation"—
  those belong in the database and under Settings › Brand; including them in a PR leaks customizations.
- Do not close your own PR because you think you "caused a fuss." Three people have done so despite
  having done nothing wrong.
