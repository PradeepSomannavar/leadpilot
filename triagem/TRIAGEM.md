# TRIAGEM.md — the PR screening procedure

This file is the entire procedure. The `/triagem-de-pr` command is just the port.

**Why does it exist, in numbers measured on 2026-08-04:** in 60 days — window that covers 100% of the
repository history — six external humans opened 16 PRs. **Fifteen merged, zero closed.**
The bounce rate is zero. The bottleneck was never quality: the 7 PRs from the same contributor
they waited **5h08min** between being opened and the CI starting, and then they went from green to merge in 25
minutes. A first-time contributor PR spent hours with zero workflow executions, zero
reviews, and an `Vercel :: FAILURE` as the only check — the first thing he saw from this project.

Logo: **this screening is not a gatekeeper.** It is an unlocker that, after unlocking,
check carefully. Both things in that order.

And the rigor needs to be real, because branch protection **does not require human review** (`required_pull_request_reviews`
is absent; the 7 PRs mentioned were merged with `reviews=0`). There is no net beneath you. Error
yours enters `main`.

---

## 0. Anchor — the pass that stops the costliest mistake

```bash
git fetch origin
MAIN=$(git rev-parse origin/main)
```

From now on, **all** gate config reads `git show origin/main:<path>`. Never from the disk.

Reason, measured: the work checkout of this repository was already in a branch that **did not have**
`scripts/lint-channels.ts`, didn't have `.github/workflows/e2e.yml` and still used Node 20 on
`perf.yml`. A triage reading the disk would run 4 gates where `main` requires 6, and would declare a PR green
which the IC disapproves.

The short SHA of `main` goes into **every** statement from then on. Number without SHA does not compare.

---

## 0-bis. The queue is not what is open

`gh pr list --state open` is not the queue. A PR closed **by the author himself**, without any verdict
ours, it's wasted work — not his decision. It has happened **five times** in this house, and the doctrine
it only registered the symptom ("three people closed their own PR thinking they had made a mistake") without turning
pass. Turn now:

```bash
gh pr list --state closed --limit 20 --json number,author,closedAt,mergedAt \
  --jq '.[] | select(.mergedAt == null) | "#\(.number) \(.author.login) \(.closedAt)"'
# para cada um, as DUAS perguntas:
gh api repos/{owner}/{repo}/issues/<n>/timeline --jq '.[]|select(.event=="closed")|.actor.login'
gh pr view <n> --json comments --jq '[.comments[]|select(.body|test("pass=9|pass=10"))]|length'
```

**On 09/08/2026 the scan yielded another six, and the pattern became clear:** #612 (@CristianoFF43,
closed **29 minutes** after opening), #622 (@rafaelbatistazz, **3min34s**), and #421/#423/#424/#425
(@rafaeskytrabalho, **all four in the same second**). Human comments on the six: **zero**. Within
of them, nine patch-and-test fixes — including the commitment reminder that never
fires, the AI has no place to record a custom field, and the calendar day zone that makes the time offered
disappear from the next appointment. The phrases they closed with ("opened in the wrong repo", "canceling",
"noise") are from people apologizing for existing. **None were wrong.**

**The third question, which was missing here and is the only one that decides:** *the defect is still alive in
`main` today?* No response due to file name similarity, and **trace is not rescue** —
`git log --grep="#<n>"` finding commit proves that someone changed the subject, not that the content entered
(a rescue from this house took 3 of 16 files, correctly). And a test at `main` with a similar name
is not the same test: `barra-lateral-nao-flutua` and `barra-lateral-nao-perde-o-sticky` measure things
different. Read his diff and check the line.

**Closed by the author + zero verdict from us = recover.** On 09/06/2026, @maugarciasa closed #595 and
#596 **in the same second**, two hours after opening. It took three repairs measured **in
production**: a fixed model id (`claude-haiku-4-5`) that killed the flywheel on every installation
non-Anthropic; the organization's credential being ignored in favor of the `.env` key; and a footer
announcing for eight days a version that was not on the air. The three were still alive at `main`.

Recovering is **not** merging his branch. It is to extract what is useful for **any** installation, with
`--author` preserved, and leave out his fork configuration. At #596, what was left out
included `release.yml` with `&& false` in both jobs — **right** in the fork (does not inherit the GitHub App from
upstream, and he explained this in the comment), and that here it would turn off the project's release cutoff
whole, in silence. It's the same line as pass 8: what serves everyone enters; what serves one, no.

And the metric that this moves is pass 10 — the time between opening the PR and the first human response.
Two hours of silence were enough for three production repairs to almost get lost.

---

## 1. Welcome — in minutes, without an evaluation line

In this order:

1. Release the fork CI. **`gh pr checks` DOES NOT show workflow stopped waiting for approval** — it
lists only what has already started, so a stuck PR appears as if it had no check at all, and the
welcomed promises "I just released" without having released it. The probe that sees is the field
`conclusion`, and the command is this, always, before anything else:

   ```bash
   SHA=$(gh pr view <n> --json headRefOid --jq .headRefOid)
   for id in $(gh api "repos/{owner}/{repo}/actions/runs?head_sha=$SHA" \
                 --jq '[.workflow_runs[] | select(.conclusion=="action_required")] | .[].id'); do
     gh api -X POST "repos/{owner}/{repo}/actions/runs/$id/approve"
   done
   ```

**The key is `head_sha`, never the name of the branch** — it is finding 17 of this file, applied
here. `head_branch` is a name that the contributor chooses, and a fork that opened the PR from
his `main` makes the filter match the upstream's `main`; with two forks like this at the same
time, the loop approves the wrong PR run, which is executing third-party code without review.
The exchange fixes a second gift defect: `actions/runs` without `?head_sha=` returns the
**30 most recent** and filters on the client, and the density of this repo exceeds 400 runs/day —
that is, the 30 cover minutes, and the example in the paragraph below is a PR of **6 days**.
By filtering on the server by `head_sha`, the set is already small and the pagination is no longer
exist as a problem.

   Medido: the PR #176 was open for **6 days** and, when the triage arrived, the 4 workflows were in
`action_required` from the first push. The latency of 5h08min that this file mentions is not
runner slowness — it's PR waiting for a human to click.
2. Apply `triagem:recebido` + the labels `area/*` derived from the diff.
3. Post the welcome — template in `references/resposta-ao-contribuidor.md`, *Welcome* section.

**CI release is the first triage command, before reading the diff.** Measured on 2026-09-03: in a queue of 26 PRs, **12 workflows** from five contributors were stuck at `action_required`, one of them for more than a day — and three PRs had **zero** executions at `head_sha` (see failure mode 17). Every minute between opening the PR and releasing is pure latency, which is the bottleneck this document exists to kill. Release first; evaluate later.

The welcome **does not contain technical judgment**. It is this, and only this, that makes it safe to be automatic:
she cannot be wrong about the merit because she does not talk about the merit. It says three things — the IC is
being released, where to look at what stops the merge, and when the verdict comes. The text lives in
`references/resposta-ao-contribuidor.md`, espelhado em `.github/workflows/acolhida.yml`.

Every comment in this screening opens with the invisible anchor `<!-- triagem-de-pr:v1:pass=N -->`. Read the
existing anchors before writing: **welcome is never posted twice.**

---

## 2. Damage radius — decides how much is spent

| the PR rings | mandatory passes |
|---|---|
| only `.md`, `docs/` | 3, 9, 10 |
| just `package.json`/lockfile | 3, 4 (dependency line), 9, 10 |
| `app/`, `components/`, `lib/` | all |
| `supabase/` | all, with reinforced pass 4 |
| `hostgator-setup-kit/`, `docker-compose*`, `Dockerfile` | all + installation from scratch + **external GET** |
| `.github/workflows/` coming from fork | all + reading line by line |

Small PR doesn't pay for expensive pipelines. This is not economics: slow screening reintroduces exactly the
latency that it exists to kill.

---

## 2-bis. Change target — core, extension, or both

For a change in behavior, record the destination and reason before reconciliation. The law
is the [extensions doctrine](../docs/doctrine/extensoes.md) (DoD item 18); the criterion was
approved in PROG-017, section 2 (internal decision document, outside the public repository; the ruler that applies to PR is in [`docs/doctrine/extensoes.md`](../docs/doctrine/extensoes.md)).
The core must remain useful with zero extensions; niches can add capabilities without
determine the operation of all facilities.

| Destination | What supports the classification |
|---|---|
| Core | Common operation or shared assurance: identity, authorization, isolation, audit, contracts and shipping chain. Behavior corrections already delivered remain in the responsible component. |
| Extension | Additional journey, appearance, integration or specialization with own configuration, data and maintenance, the absence of which does not compromise common operation. |
| Both | A generic point needed in the core and an extension that consumes it. State the real consumer, the contract and the proof of both sides. |
| Infrastructure/documentation | Change in build, CI, installation kit, internal tool or documentation, including correcting behavior of these components (one `update.sh` that failed is infrastructure). Product behavior correction is at the destination of the component that corrects it: core or extension. Indicate the surface it maintains. |

Being useful to several sectors does not require a resource to be connected to everyone. It's also not enough
call a plugin folder: a candidate needs expected installation path, permissions,
compatibility, updating, deactivation and preservation of data. If a border is not yet
exists, record the dependency; Don't advertise an SDK or isolation that hasn't been shipped yet.

**During platform construction**, classifying as extension is target guidance, not
requirement that the contributor use a non-existent tool. Preserve the work, separate the
generic part when this maintains the intention and only takes the product choice still open
to the maintainer. An urgent fix doesn't wait for the entire platform to be ready. Resources now
distributed will only be extracted with demonstrated equivalence and explicit migration; this
Classification does not authorize removing or disconnecting them.

In the review, walk through three relationships: what the change uses, who depends on it, and what external flaws
can change it. Contract compatibility, old queues, revocation and export/anonymization
they enter the test when they are reached by the diff. The opinion records the destination; the publication and
the merge remains subject to the authorization boundary of this procedure.

---

## 3. Gates — in the merge preview, not in the branch

`strict=false` in the protection branch: a PR can be merged without being rebased in `main`. The IC tests
**a branch**; what goes into production is **the merge**. Mount the preview and run it there:

```bash
git merge-tree --write-tree origin/main <sha-do-pr>
```

It's the only way to get independent convergence — two sides that changed the same thing in different ways
textually compatible and semantically incompatible. This does not generate conflict and does not appear in
any gate.

Gates da `main`: `typecheck`, `lint`, `lint:channels`, `test:unit`, `test:shell`, `test:db`, `build`.
Merge must-haves — **five**, and don't trust this list: measure.

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection \
  --jq '.required_status_checks.contexts|join(", ")'
# em 2026-08-14: verify, build-and-size, invariants, e2e, imagens-ok
```

This line listed **three** — `e2e` and `imagens-ok` were missing, which are precisely the ones that
cover the artifact that the self-hoster installs. A screener reading it would declare "passed the
mandatory" having run 3 out of 5, within the document that `CLAUDE.md` points to
like where measuring against the wrong ruler is failure mode number one.

**The preview needs to become a worktree, otherwise nothing will be run on it.** `merge-tree` returns a *tree*,
and tree is not checked out. There are two commands, and without them pass 3 remains in theory:

```bash
T=$(git merge-tree --write-tree origin/main <sha-do-pr>)
C=$(git commit-tree $T -p origin/main -p <sha-do-pr> -m "prévia do merge (não publicar)")
git branch -f previa/<n> $C && git worktree add ../wt/previa-<n> previa/<n>
```

Delete the two at the end (`git worktree remove`, `git branch -D`) — they aren't going anywhere, and the
passe 12-bis cobra o disco.

Measure exit code **direct**. `cmd | tail` returns the exit of `tail` — false green.

---

---

## 3-bis. Measure the COST of the measurement before paying it

Pass 3 tells you to rotate the gates in the merge preview. He doesn't say when this is **redundant**, and
this omission costs hours when there is a queue.

Two numbers decide, and they are both cheap:

```bash
B=$(git merge-base origin/main pr-<n>)
git rev-list --count $B..origin/main                                   # ATRASO
comm -12 <(git diff --name-only $B origin/main | sort) \
         <(git diff --name-only $B pr-<n>     | sort) | wc -l          # SOBREPOSIÇÃO
```

| delay | overlay | what the preview might have that the branch didn't | what to do |
|---|---|---|---|
| 0 | 0 | **nothing** — the preview IS the branch | do not turn any gate; read the branch CI |
| >0 | 0 | only **semantic** coupling (`main` changed a contract that the PR uses) | run `typecheck` — this is what gets the changed signature — and read |
| >0 | >0 | independent convergence: compatible text, incompatible semantics | run **everything** in the preview. It is the case that pass 3 exists to catch |

Measured on 2026-09-03, with 21 PRs open: **16 had 0 delay and 0 overlap**. Rotate the battery
complete in 16 would have cost CPU hours to reproduce, byte by byte, a green that the IC already had
published — while contributors waited. Latency is the bottleneck of this repository; spend the
clock proving what has already been proven is pass 3 working against the reason it exists.

⚠️ **Delay 0 has an expiration date: it expires on its own first merge.** As soon as a PR
enters, all others are delayed ≥1 — and the table row changes. See 3-ter.

---

## 3-ter. When there is a FILA, the risk changes location

With a PR on the table, the risk is the PR against `main`. With twenty, the dominant risk is **a PR versus the
other** — and no gate in the world measures it, because at the moment the IC runs both of them it still doesn't
encontraram.

Before merging anything, assemble the matrix:

```bash
for a in $LISTA; do for b in $LISTA; do
  [ "$a" -lt "$b" ] || continue
  L=$(comm -12 <(git diff --name-only $(git merge-base origin/main pr-$a) pr-$a | sort) \
               <(git diff --name-only $(git merge-base origin/main pr-$b) pr-$b | sort) \
       | grep -v '^\.changes/')
  [ -n "$L" ] && echo "#$a x #$b -> $L"
done; done
```

`.changes/` leaves the account on purpose: fragments are new files with their own name, they never collide,
and keeping them in the result hides the collisions that matter behind noise.

What the matrix returns is usually **a bunch of pairs and a hub file**. Measured on the same date:
of the 21 PRs, 15 were completely independent; the 7 collisions were concentrated at `lib/i18n/dicionario.ts`
(4 PRs) and a pair at `.github/workflows/release.yml`.

The consequence is the work order, and it is the opposite of intuitive:

1. **Independent first**, in any order, without re-measuring anything in between.
2. **Cluster last**, in series, **re-measuring the preview with each merge** — because the second of the pair
There was no longer a delay of 0 the moment the first one entered.

Merging in the order in which the PRs appear on the screen is what produces the conflict that no one understands.
where it came from.

### ⚠️ Array per FILE is necessary and NOT sufficient

Measured on the same day, and it is the correction that this pass requested a few hours after being written: the PRs
**#497 and #498 have ZERO file overlap**, each with the five mandatory green checks
against `main` — and **the merge preview of the two is red**.

```
#498  acrescenta o job  publish-image.yml::promover-stable
#497  acrescenta GATILHO_ESPERADO, um mapa que exige igualdade de CONJUNTO
      entre os jobs de .github/workflows e as chaves do mapa

merge dos dois → Tests 1 failed | 13 passed (14)
                 AssertionError: Um job apareceu ou sumiu em .github/workflows.
                 +   "publish-image.yml::promover-stable"
```

The class is this, and it applies far beyond this pair:

> **A test that holds a repository INVENTORY — jobs, screens, tables, routes — collides with
> any PR that changes this inventory, without touching any common file.**

File A declares the world; file B changes the world. No `git merge-tree` flags it, no `comm`
of file names sees, and — as branch protection runs with `strict=false` — **whoever merges
per second, it enters without re-running the IC and leaves `main` red**, in either order.

This base has several of these inventories, and they all have the same property:
`tests/unit/navegacao-completude.test.ts` (telas), `tests/invariants/rls-isolation.test.ts` (a lista
fixed `TABLES`), `tests/unit/e2e-cobertura-completa.test.ts` (specs), `GATILHO_ESPERADO` (jobs).

**How to cover the hole, free of charge:** after assembling the matrix per file, make a second one
scan — for each PR in the queue, does diff **add or remove** an inventory entry?

```bash
gh pr diff <n> | grep -E "^[+-]  [A-Za-z0-9_-]+:$"        # jobs de workflow (com controle positivo)
gh pr diff <n> --name-only | grep -E "registry\.ts|rls-isolation|e2e-cobertura|GATILHO"
```

If **some** PR changes the inventory and **someone** changes his declaration, the two are coupled
even with an empty file intersection — and the amendment belongs to the PR **of the map**, because the map is
artefato dele.

And note the structural outcome: with `strict=false`, this class **has no gate**. Or the branch
protection now requires the updated branch, or some check runs in the merge preview. While not
run, this pass is the one covering it — at hand.

---

## 3-quater. Red that is not from PR — three origins, three outcomes

Measured in a row of 18 PRs on 2026-09-04: **most of the reds were not from PRs.** The three
origins read the same in `gh pr checks`'s summary and call for opposite actions. Distinguishing is the pass, and
the cost of making a mistake is having a contributor fix what didn't break.

| origin | what does she look like | how to confirm | what to do |
|---|---|---|---|
| **Saturation of YOUR machine** | failures with `Test timed out in 15000ms` / `Hook timed out in 10000ms`; never an assertion | run **the same isolated files**. If they turn green, it was a load | ignore — and do not write "N failed" in the verdict without this note |
| **Runner infra** | `address already in use`, `failed to bind host port`, 2-3 min job | read the STEP log, not the job log. A job that dies in 2m38s did not run any tests | `gh run rerun <id> --failed` |
| **Run before fix** | red on a PR whose cause you just fixed at `main` | compare the `head_sha` of the run with the head of the PR | `git merge origin/main` in the PR branch and let the CI remeasure — only if it allows editing by maintainers, warning in the PR before and without `--force` (pass 8); if it doesn't allow, close+reopen (mode 18) |

The error this avoids has a name: **I ran the suite with build, Playwright, Supabase and six agents
on the same machine, I saw 3 red ones, and almost reported them as a contributor's defect.** Rotated
isolados: `exit=0, 11 passed`. And `ci` of `main` was green in the same base SHA — which is the
cheapest control of all and takes ten seconds.

> **The short rule:** timeout is not an assertion. Before assigning a red to a PR, ask
> *who else was using this machine* and *did this job run as a test?*

### A fifth, and it is the most convincing: the visual QA environment ruined the tree

Setting up the screen proofing environment **changes the worktree**, and three of these changes make the suite
unitary unit fail for reasons that have nothing to do with the PRs. Measured on 09/06/2026, when turning the
N-way account (pass 11-bis) in the SAME worktree where visual QA had run: **13 files
red**, and none were of the five PRs.

| what the setup does | what disapproves |
|---|---|
| `mv supabase/migrations /tmp/...` (this is what the CI does, so `supabase start` does not apply the chain) | `manifest-x-migrations`, `kind-check-migration-x-baseline`, `migracao-nao-arma-ninguem`, `migrations-nao-encolhem-vocabulario` — directory is EMPTY |
| `cp .env.e2e .env.local` (the seed requires it) | `rate-limit` and everything that validates env: `tests/setup/vitest.setup.ts` loads `.env.local` into `process.env` |
| handwritten proof specs at `tests/e2e/` | `e2e-cobertura-completa` — spec on disk that CI does not declare |
| capturas em `.superpowers/evidence/` | `evidencia-citada` |

The symptom is perfect: a big, plausible red, right after joining five PRs — exactly
where you **expect** the interaction to appear.

**The rule:** the visual QA worktree is disposable and **is not used to run gate**. N's account
Vias wheel in a clean tree. Before you believe any suite red there:

```bash
git status --porcelain | wc -l          # tem de ser 0
ls supabase/migrations/ | wc -l         # tem de ser >0
ls .env.local 2>/dev/null               # tem de NÃO existir
```

And `CLAUDE.md`'s reconciliation denounces this for free: in that round the footer said `14 failed`
and `grep -c FAIL` counted `17`. The two numbers measure different things, but the divergence is the
invitation to look at WHICH files — and there the names tell the whole story.

---

### First of all: in a MATRIX workflow, the available footer is HALF

When an array job fails, GitHub **cancels the siblings**. The canceled brother dies before the
summary block: does not print `N failed`, does not list the specs and does not show any assertion — only the
`✘` of the progress line, which no one is looking for.

Resultado: the correct discipline of this house — *"the footer is authority, grep is convenience"* —
finds **the footer of one half** and reads it as the whole. And the error is always in the optimistic direction.

Measured on 2026-09-07, in PR #613:

```
e2e-parte (1): completed/failure   → 4 ✘, COM rodapé (`3 failed`, um dos ✘ é um test.fail)
e2e-parte (2): completed/cancelled → 7 ✘, SEM rodapé nenhum
```

The screener counted **4** and wrote this in the briefing of six agents. The number was **10**, out of 9
spec files — and **8 of those files were pre-existing and untouched**, which changes the verdict of
*"fix what you brought"* to *"the PR breaks functionality already delivered"*. It only appeared because a
skeptical was **counting the `✘`** instead of reading the footer.

**The account, before any conclusion about a matrix workflow:**

```bash
gh run view <id> --json jobs --jq '.jobs[]|select(.name|startswith("<job>"))|"\(.name): \(.conclusion)"'
gh run view <id> --log > /tmp/full.log
for p in 1 2; do echo "parte $p: $(grep -acE "^<job> \($p\).*✘" /tmp/full.log)"; done
```

Brother with `conclusion: cancelled` is **proof that there are unreported failures on the other side**. And to
requesting a rerun, note that `gh run rerun --failed` refers to `failed`: confirm that the **canceled** job
also came back (`status: in_progress` on both of them) before waiting for him.

---

### And there is a fourth origin: the probe you wrote yourself

Before believing in an infra diagnosis, check if the command that produced it **exists**.

```bash
timeout 15 docker ps 2>&1 | head -3; echo "exit=$?"     # ⚠️ ERRADO, e otimista
```

`timeout` **does not exist on macOS**. The `2>&1` throws `command not found` into the pipe, and the
`echo` reports the exit of `head` — **zero**. The probe that seems to say *"the Docker is fine"* is
saying *"`head` worked"*. Measured in this house on 09/06/2026, with the Docker daemon indeed
out of the air; the real outcome came from:

```bash
docker ps > /tmp/d.log 2>&1; echo "exit=$?"; head -2 /tmp/d.log   # exit=1, daemon fora
```

And the outcome matters more than it seems: with the daemon down, `pnpm test:db` — the mandatory check
`invariants` — it is impossible for **all** agents at the same time, and each one's verdict
needs to say this in `NÃO MEDIDO` instead of inheriting the optimistic phrase. Check out the daemon in pass 0,
together with the 12-bis record: these are the two screening instruments that fail silently.

---

## 3-quinquies. Big queue — batch integration, and the gate it hides

**Trigger: more than ~10 PRs open.** Below that, trie and merge one by one. Above, one by one is the
wrong decision **for the full range**, and the reason is measured before starting (the light track has a rule
below):

```bash
# A população é a LISTA DE ABERTOS, nunca o `for-each-ref` de refs/tri/: uma
# `refs/tri/N` é uma CÓPIA, ela sobrevive ao fechamento do PR (medido em
# 19/09/2026: 323 refs/tri contra 35 PRs abertos, 288 delas de PR que não está
# aberto) e ela pode estar VELHA. `--limit 1000`, e não 100 nem o padrão 30.
git fetch --force origin $(for n in $(gh pr list --repo melgarafael/DeskcommCRM \
  --state open --limit 1000 --json number --jq '.[].number'); do
  printf "pull/%s/head:refs/tri/%s " "$n" "$n"; done)
for n in $(gh pr list --repo melgarafael/DeskcommCRM --state open --limit 1000 \
  --json number --jq '.[].number'); do
  # `if d=$(…)` e não `git diff | sed || echo`: num cano o status é o do `sed`,
  # e o `|| echo` nunca disparava.
  if d=$(git diff --name-only origin/main...refs/tri/$n 2>/dev/null); then
    printf '%s\n' "$d" | sed "s/^/$n\t/"
  else
    echo "$n	NAO MEDIDO: a cabeça não veio no fetch — refaz o fetch desse PR e meça de novo"
  fi
done | cut -f2 | sort | uniq -c | sort -rn | head
```

The `for-each-ref --format='%(refname:short)' refs/tri/ | sed 's#refs/tri/##'` that
was here and returned `tri/1005` (the `:short` already cuts `refs/`) and the `git diff`
next one came out with `fatal: ambiguous argument` — the entire probe returned empty and
317 lines of error. If he comes back, it's with `--format='%(refname)'` and
`sed 's#^refs/tri/##'`, and still the right list is OPEN
(#1273).

Measured on 09/14/2026, with 74 PRs open: `lib/i18n/dicionario.ts` played by **25** PRs,
`supabase/migrations/MANIFEST.md` for **23**, `supabase/baseline.sql` for **21**. There everyone
adds in the same place, so **each merge breaks the next one** — and the taxpayer pays
next, who receives in a clean PR a conflict that is not his.

And the list of PRs for this integration is **OPEN**, never the list of `refs/tri/`:
local copy survives PR closure and may be old (item 3-quinquies,
above; and the comparison `headRefOid` of `complemento.sh`).

The path is an **integration branch**, with `git merge --no-ff` of each head. Three things do
this works, and each has already failed when absent:

1. **Really merge, never squash.** The head needs to become `main`'s ancestor — that's how the
GitHub closes the PR as **Merged**, with the author's name. Confirmed on 14/09: the 14 from batch 1
they closed `MERGED` alone. Squash would close them as `CLOSED`, which is what discourages those
contributed for free.
2. **Appendix conflict is resolved by having BOTH SIDES** (`dicionario.ts`, `baseline.sql`,
`MANIFEST.md`, `lib/audit/actions.ts`, the `e2e.yml` lists). If the file is not from
appendix, **stop and solve by hand** — an `Sidebar.tsx` in the middle of this is a semantic conflict.

**Two pitfalls of this resolution, both paid on 9/14:**

**(a) It is not valid when both sides add the SAME key.** #744 and #806 translated
the same 24 dictionary entries; sticking with both produced repeated properties and
`TS1117`. In a file with 8 thousand lines, this is not seen when reading the diff — the one who sees it is `tsc`. After
solve by appendix, **run typecheck before proceeding**, and when deduplicating prove that nothing
disappeared with the normalized name (`"Alertas"` and `Alertas` are the same property; compare with
quotation marks indicate six "lost" keys, which are precisely the duplicates).

**(b) The loop that aborts the merge also undoes what had already been resolved.** If the script resolves the
file A and rejects B, `git merge --abort` takes A along. When re-merging by hand to
treat B, it's easy to give `git add` to A **still raw** — and commit conflict marker. That's what
   aconteceu: 16 lines of `<<<<<<<` in `AGENTS.md`, taken by
`tests/unit/sem-marcador-de-conflito.test.ts` and not by my rereading. After any
merge redone by hand, the control is one line:

   ```bash
   git grep -n '^<<<<<<<\|^>>>>>>>' -- . && echo "PARE: marcador versionado"
   ```
3. **Measure whether the merge HAPPENED, not whether there was a conflict.** `git diff --diff-filter=U` empty either
say "no conflict now" — even when the merge was not even attempted because a hook
blocked the previous commit. The right measure is for `HEAD` to have walked:

   ```bash
   antes=$(git rev-parse HEAD); git merge --no-ff ... ; [ "$antes" = "$(git rev-parse HEAD)" ] && echo "NÃO andou"
   ```

This cost me two rounds on 9/14: the loop reported "OK, no conflict" for six PRs that the
`pre-commit` had blocked, and the log read from above looked like success.
4. **Before choosing who enters: read the BODY and draft status — ancestry by SHA
does not see stacking by CONTENT.** On 9/15, `git merge-base --is-ancestor` between #861, #862 and
#865 replied "independent", and #865's body said *"stacked draft — contains the commits
from #861 and #862"*. The author had **recreated** one of the commits (new SHA, identical patch).
probe that responds "is it stacked?" compares PATCH, not tip:

   ```bash
   git log --oneline origin/main..refs/tri/<topo>                     # os commits do topo, um a um
   git show <commit> | git patch-id --stable                           # mesmo patch-id = mesmo trabalho
   git cherry -v refs/tri/<base> refs/tri/<topo>                       # "-" = já está na base
   ```

Integrating base and top in the same batch makes the same content enter paths twice
   diferentes: conflict in the entire base file or, worse, clean merge with appendix block
duplicate. **And PR in draft does not enter the batch.** Draft is the author saying "I didn't finish";
it is measured and commented on (the security review counts as an advance comment), but integrating it
take away from him the rebase that he himself announced.

### Light lane doesn't wait for batch — automatic merge in PR itself

**Owner's decision, 09/18/2026.** Light belt PR (small, mandatory green checks, test that
covers changed behavior, nothing in schema, permissions, security, money, installation or
external effect) **does not enter in batch**. Once the reading is approved, it receives the automatic merge and enters
alone when the checks turn green:

```bash
gh pr merge <n> --auto --merge      # merge de verdade, nunca squash — mesma razão do item 1 acima
```

**Why, measured (15–18/09/2026, 249 PRs merged):** PR expected merge **after** green
3.7 h on the median and 28.7 h on p90 — more than the entire IC cycle (0.7 h on the median). The wait was
by lot, not by CI. Batch remains the right tool where it protects something: file
of appendix (`baseline.sql`, `MANIFEST.md`), migration and interaction between PRs of the complete track. THE
GitHub's merge queue, which would do this for us, is **not available** in this
repository (personal account; rule is refused with 422).

Four precautions, each with the probe:

1. **Dependency between PRs.** If the PR depends on another still open, it goes with the batch. Check it out
before calling: the body of the PR and `git diff --name-only origin/main...refs/tri/<n>` against the
files of other candidates.
2. **The CHANGELOG ceiling** (section below). The automatic merge fragments are at `main`
waiting for the next cut. Before assembling a batch, count `ls .changes/*.md | wc -l`: if the
light strip has already filled the ceiling, **cut version before batch**.
3. **The network is the CI of `main`**, which runs after each merge. `main` red because of a
automatic merge is the first thing the round fixes, before any batch.
4. **Version cutoff window.** While a cutoff is announced and has not yet come out, PR whose
fragment declares `impacto: capacidade_nova` or `exige_acao` **does not receive `--auto`**, and what already
had received is turned off until the cut-off (`gh pr merge <n> --disable-auto`). Automatic merge does not
look at the calendar: entering the middle of the window, it converts the announced patch into a minor — that was the
point raised on 18/09, with 1.35.1 waiting for #1196. PR `nada_mudou` continues as normal.

**Absence of fragment is not `nada_mudou`.** PR that touches `app/`, `lib/`, `components/`,
`workers/`, `hooks/` or `supabase/` and does not contain a fragment with `impacto:` is **UNCLASSIFIED**:
doesn't get `--auto` in the trimming window until someone writes the fragment — the triator writes,
   creditando o autor (§12). A sonda anterior
   (`git diff --name-only origin/main...refs/tri/<n> -- .changes/ | xargs -r grep -h '^impacto:'`)
returned **empty** in this case, and the empty was read as "not `capacidade_nova`": the #1211
(`utm_adset`/`utm_ad`/`utm_placement`, new capacity) entered like this, without note, in the middle of the window
from 1.35.1. It had a second blind spot: `grep` read the fragment in the tree of whoever runs the
probe, where the PR file does not exist. The probe that distinguishes the three outcomes:

A second signal, cheap and complementary to the diff (idea from the Maestro PRs session): PR whose **title**
starts with `feat` or has "capacity" and has no fragment is UNCLASSIFIED even if the diff looks like
small or stay out of product folders. Title that cannot be read counts as NO
CLASSIFIED — probe fails closed. The probe that distinguishes the outcomes:

   ```bash
   sonda_da_janela() {  # uso: sonda_da_janela origin/main refs/tri/<n> <n>
     local base=$1 head=$2 n=${3:-} arquivos fragmentos toca impactos titulo motivos=""
     arquivos=$(git diff --name-only "$base...$head")
     toca=$(printf '%s\n' "$arquivos" | grep -cE '^(app|lib|components|workers|hooks|supabase)/')
     fragmentos=$(git diff --name-only --diff-filter=AM "$base...$head" -- '.changes/*.md')
     # O fragmento é lido do PR (git show), nunca da árvore de quem roda a sonda.
     impactos=$(printf '%s\n' "$fragmentos" | while read -r f; do
       [ -n "$f" ] && git show "$head:$f" | grep -h '^impacto:'; done)
     if [ -n "$impactos" ]; then
       printf '%s\n' "$impactos" | sort -u
       return
     fi
     [ "$toca" -gt 0 ] && motivos="toca $toca arquivo(s) do produto"
     if [ -n "$n" ]; then
       if titulo=$(gh pr view "$n" --json title --jq .title 2>/dev/null) && [ -n "$titulo" ]; then
         printf '%s' "$titulo" | grep -qiE '^feat|capacidade' &&
           motivos="${motivos:+$motivos; }o título diz \"$titulo\""
       else
         motivos="${motivos:+$motivos; }título do #$n não lido"
       fi
     fi
     if [ -n "$motivos" ]; then
       echo "NÃO CLASSIFICADO: $motivos — e não traz fragmento com impacto"
     else
       echo "sem fragmento; não toca o produto; título sem sinal de capacidade"
     fi
   }
   ```

Positive control, measured on 18/09 — the probe must indicate #1211 before being used:

   ```console
   $ sonda_da_janela 976707c3a 1594de0d6 1211      # o #1211, sem fragmento
   NÃO CLASSIFICADO: toca 3 arquivo(s) do produto; o título diz "feat(atribuicao): conjunto, anúncio e posicionamento atravessam o link do site" — e não traz fragmento com impacto
   $ sonda_da_janela origin/main refs/tri/1202 1202  # fragmento nada_mudou
   impacto: nada_mudou
   ```

Only `impacto: nada_mudou` releases `--auto` into the window. `capacidade_nova`, `exige_acao` and
**UNCLASSIFIED** wait for the cut.

### ⚠️ The gate the batch hides: `build`

`typecheck`, `lint`, `lint:channels`, `test:unit`, `test:shell` and `test:db` **do not build the
app**. Measured on 9/14: batch 2 passed all six, with 823 test files and 194 invariant files
green, and **o `build` broke on the CI** — `FATAL: An unexpected Turbopack error occurred: Is a
directory (os error 21)`, when emitting `.nft.json`.

The cause was a glob of `outputFileTracingIncludes` that matched a pnpm **platform symbol**.
None of this is achievable by testing: the defect lives in **emit**, not in import.

> **In a batch, run `pnpm build` before opening the PR.** It is the most expensive gate and the only one that covers the
> entire class of "the artifact cannot be assembled" — which is precisely the artifact that the self-hoster
> instala.

### The ceiling of CHANGELOG imposes the rhythm of the train: one batch, one release

The section that fragments of `.changes/` would produce has a ceiling in bytes — the cutoff that the
`agent.sh` applies to the tagged file. In addition, the VPS owner receives the cut text in the
half, or worse: the screen changes the history to *"this history may not reach your version"*.

**The person measuring this is `pnpm release:acervo-cabe`, and it does NOT run at `pull_request`.** Until 09/20/2026
measurement lived within `tests/unit/changelog-cabe-na-tela-da-vps.test.ts`, therefore in `verify` —
mandatory status check — and failed the PR of those who couldn't fix it: with 43 fragments
accumulated, the PRs #1377 and #1363 turned red without touching `.changes/`, and the message sent the
contributor mop up third party fragment. Today `ci.yml` collects the collection outside of `pull_request`,
where whoever sees red is the one who can pay it by cutting release — and the ** command warns before
burst**, when another cycle the size of the current one would no longer fit.

In a batch train this becomes a **rule of order**, not a defect to be fixed. Measured on 9/14:

```
lote 2 sozinho ...... 31 fragmentos → cabe, 1.21.0 + minor = 1.22.0
lote 3 (herda o 2) .. 42 fragmentos → 40.667 bytes, REPROVA
lote 4 (herda os 2) . 42+ fragmentos → REPROVA
```

The red from lot 3 is not from lot 3: it is his **carrying the fragments from lot 2**. When batch 2
enters and the release is cut, the 31 are consumed and the next one comes back.

> **Logo: each batch cuts its version before the next comes in.** It's not a process preference —
> is what the changelog ceiling allows. Stacking four lots and cutting one release only blows the roof,
> and the problem is never a fat fragment: it is a stacked batch.

**This has changed place, not value: the lot no longer turns red when the collection is full.** Like the
measurement has left `pull_request`, the integration PR turns green and red only appears later, in the
push from `main`. The medicine remains the same and remains yours — so run the ** command before
to merge the batch**, instead of waiting for `main`'s CI to warn:

```bash
ls .changes/*.md | wc -l          # quantos fragmentos este lote carrega
pnpm release:conferir             # e que versão eles produzem juntos
pnpm release:acervo-cabe          # e se essa versão ainda cabe na tela da VPS
```

The last one leaves with `::warning::` while there is still slack and with `::error::` when there is no longer any slack — both
In these cases, the fix is `pnpm release:cortar`, never add `head -c` from `agent.sh`: whoever cuts the text is
the script ALREADY installed on the client's VPS, and increasing the number here exchanges an honest red for a
customer without warning.

---

### The CI queue is finite, and unlocking it all at once clogs it

Releasing stopped workflow (pass 1) is correct. Doing this for 36 branches in one minute created **144
executions** and a queue of 100 — and the integration PRs, who are the ones who decide, went to the end
her. Two corrections, both measured on the same day:

- Approve **only the most recent run per branch and per workflow**; the rest is old push IC.
- As soon as a PR enters an integration branch, **cancel his runs** — his gate is now
be that of integration. On 9/14 this returned **81 executions** to the queue.

---

## 3-sexies. Renumber migration when the conflict is between CONTRIBUTORS

The 4-bis pass resolves the case of "our side against theirs": we are the ones who give in. He doesn't cover the case
that appears in a large line — **eight PRs of eight people claiming the same `NNNN`**, all
correct by the ruler given to them (`ls supabase/migrations/`), none with how to see the queue.

There is no choice that preserves everyone's numbering. The criterion that survives the audit is
**merge order**: whoever enters first gets what they ordered.

It's arbitrary **on purpose**. Any criteria of merit — higher PR, older author, "who
opened first" — would punish someone for a collision he couldn't see. Write the criteria on the
body of the commit, with a table of who got what, so the next person can check.

**Renumber by tool, and scope the replacement.** A script that swaps `0239` for `0244` in
`baseline.sql` integer rewrites the appendix label of **others** PRs who happened to cite
that number — it happened on 14/09, and the person who reported it was the test from a third PR. The label is
checks against the **filename** of the migration, which is the source of truth:

```bash
git diff --name-only <base>..HEAD -- supabase/migrations/ | grep '\.sql$' \
  | sed 's#.*/##' | sed -nE 's#^[0-9]{14}_([0-9]{4})_.*#\1#p' \
  | sort | uniq -c | awk '$1>1{print "DUPLICADO: "$2}'
```

The `sed -E 's/.*_([0-9]{4})_.*/\1/'` who was here is greedy in BOTH ways:
takes the **last** `_NNNN_` of the name (the slug, when it has 4 digits) and, with name
duplicate, returns the slug of both instead of NNNN — the duplicate of 0326
disappeared from `uniq -d` (measured: `sed` empty greedy, anchor `0326`). The anchor of
canonical name is the same as `scripts/migration-populacao.sh` (`pop_nnnn_de`) and
from `scripts/checar-colisao-de-migration.sh` (#1273).

**There are THREE artifacts that accompany the file name, not two.** The MANIFEST and the file label
appendix in `baseline.sql` are in the places you are looking for. The third no: **test that mentions the
migration path**. It saves the contents of the file by reading it from disk, and the red arrives as
`ENOENT: no such file or directory` — which doesn't look like incomplete renumbering.

Scan the class, not the instance — on a train with seven renumberings, grep costs one second:

```bash
for n in <lista dos NNNN que você mexeu>; do grep -rl "$n" tests lib app; done
```

And check both dimensions later, because `NNNN` unique does not guarantee unique timestamp:

```bash
ls supabase/migrations/*.sql | sed -E 's#.*/([0-9]+)_.*#\1#' | sort | uniq -d   # timestamps
ls supabase/migrations/*.sql | sed 's#.*/##' | sed -nE 's#^[0-9]{14}_([0-9]{4})_.*#\1#p' | sort | uniq -d  # NNNN (sem a pasta, senão a âncora nunca casa; com a âncora do nome canônico; o `s/.*_…_.*/` guloso pegava o slug e perdia a duplicata — #1273)
```

---

## 4. Complement — what the gates don't prove

`references/complemento-do-ci.md`, line by line, with the trigger for each one in the diff.

**The mechanical part of this is a script**, and running it is the first act of the pass:

```bash
bash triagem/scripts/complemento.sh <n>   # uma linha CHAVE<TAB>VALOR por checagem
```

It measures merge preview, migration triple and `NNNN` collision, new table RLS,
`security definer` without `revoke`, `console.log`, env var in both files, self-host kit,
channel ratchet, fork workflow, shard in `.changes/` and `## [X.Y.Z]` by hand. **All
line that it returns is a measurement, none is a verdict** — you are the one who decides, the one who refutes is the
skeptical.

What he **doesn't do is judge, and that's where his time pays off: duplicate between PRs, niche
versus generic, and whether the test monitors behavior or symbol.

**He needs the heads on the clone.** Without `git fetch origin pull/<n>/head`, `git merge-tree`
responds `not something we can merge` and the preview comes out as CONFLICT — on 14/09 that would paint
**74 of 74** PRs in red, and the number would be the instrument, not the PRs.

This is the reason triage technically exists. Repeating what the IC already does is theater; work is the
that it **doesn't** achieve — and the list is not an opinion, it's what was measured: the migration triple is
stored by a local hook that fork never runs, the RLS test covers a fixed list of tables,
`no-console` is a warning without `--max-warnings`, and no job tests the installer.

---

## 4-bis. Migration collision is due to TIMESTAMP and NNNN — and there is a hook that knows

This repo's `pre-commit` fails both collisions, against **all local branches**, and the
His message tells you what to do. He is the ruler; Don't try to guess before you hear it.

What he teaches and the written doctrine did not say: **renumber only the `NNNN` fabricated 12 of the collisions
timestamp of this repository.** The timestamp is the PK of `supabase_migrations.schema_migrations` —
repeated, the `db push` collides and the `db reset` breaks. Both have to be unique, and change together.

**Who renumbers, when two PRs collide** — and this is the non-technical part:

> **An external contributor's open PR maintains its numbering. It’s ours who renumbers
> side: internal draft without PR, and maintainer's PR.**

Measured in this queue: `0208` was from #565 (@JowaniOrantes, open at 04:47) and a local branch
ours without PR. Renumbering the work of those who contribute from outside to accommodate our draft is the
wrong exchange — and he can't even see our line. `CLAUDE.md` says "see the latest in
`ls supabase/migrations/`", he read, and got it right against `main`. **What he can't see, he can't
be charged to him** (pass 10).

The `DESKCOMM_GOV_MIGRATION_EDIT=1` escape exists for when you have already **decided** which number is
canonical — and the decision is written in the body of the commit, it is not implied by the use of escape.

---

## 5. Reproduction — in the `main` SHA, not in the PR base

Every PR that claims to fix bug:

1. Reproduce the defect in `main` **today**. If it doesn't reproduce, the PR may be fixing something that
it has already been fixed — and that is finding, not blocking.
2. Prove that the fix removes it.
3. If the edge is infrastructure, **upgrade the real dependency** and vary **one variable at a time**,
reporting to the matrix. `--dry-run`, `config` and `typecheck` are rendering, not behavior.

And the question that has its own name — **green-fail**:

> What is the probe that declares success, and does it measure the same path the user uses?

An installer has already finished with "Installation complete! Go to: https://$DOMAIN" with the site unreachable
from the outside, because the health probe was internal to the container. In a self-host product this is the most
face of all: the customer doesn't discover it's broken.

---

## 6. The missing test — the highest yield pass

If the PR changes behavior and does not include a test, **you write the test**. Don't ask first.

The value is not the test. It's just that writing it requires you to go through the entire path, and that's where the
defect that no one asked to look for. Real income from this house: a cascade of LGPD that left
the file in the bucket while the audit recorded that it had redacted; a realtime that remade the
same first page; the error handling of an entire script unreachable by `pipefail` + `set -e`.

After writing: **sabotage and see red.** Sabotage the line whose loss would be **silent** — the one that
independent convergence overwrites without generating conflict and that no symbol grep detects.
Presence of a symbol is not behavior. And when measuring discrimination, reverse **only the source**: reverse the
commit takes the tests along and returns green.


### 6-bis. The gate that PR left blind — the class that goes through "has a test"

Pass 6 asks *missing test?*. One question is missing, sister, and it is the one that escapes:

> **Did the PR create a SECOND door for data that already had guard on the first one?**

When the answer is yes, the existing gate **remains green** — it was not broken, it kept the
old scope. And nothing warns, because an absence guard doesn't know how to distinguish "I didn't find anything" from
"I didn't look there."

Measured in PR screening #474 (2026-09-03). `tests/unit/ocupacao-do-google-nao-expoe-titulo.test.ts`
prevent the name of a personal event from Google from reaching the Agenda screen, and its clipping was
`app/app/agenda/**`. O PR acrescentou a rota `app/api/v1/agenda/agendamentos` como segunda fonte da
same occupation — the one that replaces the server seed in the first refetch. The **same** sabotage
(`title` added to `select`) in both paths:

```
em app/app/agenda/page.tsx                  → exit 1   (a guarda pega)
em app/api/v1/agenda/agendamentos/route.ts  → exit 0   (a guarda passa)
```

The author had strictly respected the decision in the code — fixed label, column outside `select`, the
entire argument in the comment. What was missing was the mechanism behind it, and the design was at fault.

**How to search, in three movements:**

1. Does the PR touch data that already has custody? (`grep` the name of the table/column in `tests/`.)
2. Open your guard and **read her clipping** — it's almost always a constant path at the top. Guard
Fixed scope is the rule on this basis, not the exception.
3. Sabotage **on the new path** and on the old one. Two different exits for the same sabotage are the findings.

And when fixing the cutout, measure the **three** directions: clean → green; sabotaged on the new path →
red; sabotaged on the old path → **still** red. Without the third one, you might have switched
new roofing over old roofing and this is called repair.

### Two rules of order and ruler, both paid on 09/06/2026

**Commit BEFORE sabotage.** `git checkout -- <arquivo>` restores to the **HEAD**, not the
state before the sabotage. If the fix is not yet committed, it comes back together — and the
symptom is treacherous, because the test **passes** again. It cost to repair
`components/agenda/GradeDaAgenda.tsx`: sabotage proved exactly what it should (1 red,
naming `:710`) and the restore undid the work it was validating. The control that
report at the time is `numstat` before `checkout`:

```bash
git diff --numstat -- <arquivo>   # ANTES: só as linhas da sabotagem, se o conserto está commitado
git commit ... && <sabota> && <mede> && git checkout -- <arquivo>
git diff --numstat -- <arquivo>   # DEPOIS: vazio
```

**The threshold of a test comes from the MEASUREMENT, never from the guess.** A positive control written as
`toBeGreaterThan(100)` failed against the real value of **57** — the number was imagined, and the
Red read as a repair defect. Measure, write the measured number **and the cutout to which it corresponds.
refers** in the comment (57 in the cutout that the test reads, 140 on the entire surface: these are rulers
different), and place the floor well below it. Glued floor at today's value fails the next PR that
moving a file around — and then someone loosens it without reading why.

And **predict the count before running**: failing *less* than predicted is the guard's blind spot;
failing *more* is sabotage achieving what you didn't want to measure.

---

## 6-bis. The file where the scan was NOT mechanical

In a PR that applies the same transformation to **N** files — i18n, renaming, API migration —, the
premise *"it's mechanical, so it doesn't regress"* is true in N−1 files and false in one. **Look for this
a**: he decides the verdict, and it's the only place where this kind of PR hurts.

The probe is the diff, not the read — within the scope of the scan, find the lines that **don't** have the
form of transformation:

```bash
gh pr diff <n> > /tmp/d.patch
# ex.: varredura que só deveria ENVOLVER literais em t() — toda linha `-` cujo
# par `+` não seja a mesma string envolvida é candidata
grep -nE '^-' /tmp/d.patch | grep -vE 't\(' | head -40
```

Measured in PR #600: **202 files**, and only one where the message was *rewritten* instead of wrapped.
`lib/catalogo/planilha.ts` failed to say WHICH spreadsheet column was missing — who had the column
`nome` and didn't have a price list, I started receiving a request through the column I already had, in pt-BR, on
first contact with the catalogue. Single PR regression.

The meter didn't see it **because it accepted the premise** and wrote "risk for pt-BR: null for
construction". The person who found it was the skeptic, attacking exactly this phrase. It is the argument of pass 7
turned inward: the most comfortable statement in his own report is the one that deserves the probe.

---

## 7. Test your own suspicion before demanding

Rule of cultivation, not rigor.

In a review of this house, two of the reviewer's charges were tested and **fell** before turning
requirement. In another, a contributor was told to fix a bug that didn't exist in `main` — it would have
written code for a non-existent defect.

**No order leaves without the measurement that proves the defect attached to the order.** If you didn't measure it, it's not
pedido: is a question, and is written as a question.

**And there is a class of statement that is never publishable: the one that relies on the absence of registration
public.** Measured on 09/08/2026: the PR spec #628 said that a product decision had been *"made
directly with the product owner"*, and there was no issue, discussion or comment recording this.
draft verdict said *"decided in the owner's place"*. The skeptic debunked, and rightly so: the
competing explanation — **the conversation took place on a private channel** — cannot be eliminated by the trier.
Only the owner eliminates it.

*I didn't find a record* measures **your search**, not **his conduct**. Vira asks the owner before
publish; to the contributor it is marked as a question, with these words.

---

## 8. Reconciliation

What is mechanical, you fix, with your own commit. What changes a design decision
contributor **comes back as a question**, never as a patch on top. The difference between the two is: you
Can you articulate his intention and show that it survives his change?

**Where the fix comes in.** Pushing to the contributor's PR branch is allowed (decision of the
owner on 09/16/2026; the previous ban was overridden by mistake). The condition is that the PR allows
edit by maintainers:

```bash
gh pr view <n> --json maintainerCanModify --jq .maintainerCanModify   # true
```

Always commit new or merge from `main` inwards; never `--force`, never rebase, never rewrite
the author's commits. Before pushing, notify the PR so that the author brings the branch before
continue. When the PR does not allow editing, or when the work needs to separate scope (cutting,
reimplementation, extraction), the path is a branch of ours. For mechanical repair in a PR that allows
edition, PR's own branch is the shortest path: the CI runs on it, and it closes as embedded
don't merge.

**With whose authorship.** Contributor's work enters with his/her authorship (decision of the owner in
09/16/2026: *"I don't want credits, I just want the evolution of the system"*). Commit that takes his work —
ported, extracted or reimplemented from their PR — ships with
`git commit --author="Nome <email>"`, using the name and email he uses in his own commits
(`git log --format='%an <%ae>' origin/main..<head-do-PR> | sort -u`); git records who committed
separately. Prefer separate commits between his work and ours; when a commit mixes
both, he is the author. The addition that is ours alone, in a separate commit, remains our authorship,
so that history does not put in his name what he did not write. `Co-authored-by` ceases to be the form
main credit: goes to the second author when a commit combines the work of two people
outside.

---

## 8-0. The PR that does not merge — rebuilds itself

Pass 8-bis below says that the solution to conflict is to bring `main` inside — in the PR branch,
when it allows editing by maintainers, or in our branch with `git merge <head-do-PR>`. There is
**one** exception, and it is absolute: when the branch brings a file that **cannot be included** — database dump, binary,
credential, session artifact. Then `merge` is out, and `--squash` too: they both take the tree of
branch, and **public git history is permanent**. Removing later commit does not remove the blob.
This also applies to the PR that allows editing: pushing the removal in its branch leaves the blob in the
PR history, then the case is reconstructed in our branch.

```bash
git worktree add --detach <wt> origin/main && cd <wt> && git switch -c triagem/<n>-<slug>
base=$(git merge-base origin/main refs/triagem/pr<n>)
git diff --binary "$base" refs/triagem/pr<n> -- . ':(exclude)<o arquivo que não entra>' \
  | git apply --3way --index       # o que ELE mudou, apagou e criou — e nada além disso
git status --porcelain | grep -c <padrão>   # 0
git status --porcelain | wc -l              # controle positivo: >0, senão a sonda está morta
git commit --author="<Nome> <email>" ...    # autoria E a razão do squash, escritas
```

**The diff comes from `merge-base`, never from `origin/main`.** The previous recipe used
`origin/main..refs/triagem/pr<n>` to find what the PR deletes and `git checkout <head> -- .` to bring
the rest. The two compare the PR tree with today's `main`: the first is listed as "deleted by
author" every file that `main` created after the PR base, and the second one returns the entire
file that `main` changed in this interval. Proven in a disposable repository, both ways. AND
with the commit coming out with the contributor's `--author` (pass 8), these rollbacks would go to his name.

**Probe content by CATEGORY before sizing it**, and report by category — never the
material: `postgres://`, `service_role`, `$2a$/$2b$`, `PRIVATE KEY`, and the line count per
block `COPY`. The difference between *"synthetic QA waste"* and *"leak incident"* changes what
you write to the contributor, and he deserves to know which of the two it was. In the measured case (#600, a dump of
1,180,884 bytes): `ai_provider_credentials` and `channel_sessions` with **zero lines** — no key
IA nor webhook secret — 1 synthetic domain bcrypt hash and 114 refresh tokens from one instance
location. QA rubbish. It came out anyway.

And the **class** fix is part of the project (pass 11): there `.gitignore` already had `.qa-vps/` and
`backups/` with comment about service key — **the doctrine existed and only the standard was missing**, because
`backups/` does not marry `.qa-backups/`. Test the new pattern by tool, in both directions:

```bash
git check-ignore -v <arquivo que deve ser ignorado>   # exit 0, e a linha do .gitignore
git check-ignore -v <um .ts comum>                    # exit 1 — sem este, "pega" é "pega tudo"
```

**And the original PR closes**, by whoever has the authority to close it in that round: what's left of it is the
file that cannot enter, and this was discarded — there is no destination that keeps it open (decision
owner on 09/16/2026, pass 12-Tue). The closing says what came in, with the link, and why the file
does not enter; the credit for what was entered is at `--author` of the commit above. **Do not** use merge here
provenance of 12-ter: `-s ours` does not bring the tree, but makes its commits ancestors of the
`main`, and the blob that couldn't enter would go with every clone.

---

## 8-bis. Fork PR reconciliation: the merge that credits instead of discards

When a contributor's PR conflicts, the **no** solution is to close it by asking for a rebase. If he allows
edit by maintainers (pass 8), bring `main` into his branch
(`git merge origin/main`), resolve the conflict there and push, notifying the PR beforehand and without `--force` —
the CI runs in the PR itself, and it closes as `MERGED` in the merge. If it doesn't allow it, set up your own branch
with `git merge <head-do-PR>`, resolve the conflict on **our** side, and merge yours.

The detail that decides the outcome for the person: if his PR head becomes **ancestor** of `main`,
GitHub closes his PR as **`MERGED`**, not as `CLOSED`. The difference is what appears on the
profile and contribution count.

```bash
git merge-base --is-ancestor <head-do-PR> <sua-branch> && echo "vai fechar como MERGED"
```

This requires **merge commit, never squash** — squash rewrites the commits and the authorship disappears with it.
Confirmed twice in this queue (#559 by #566, and #565 by #574): both closed `MERGED`.

And check that the author survived, before pushing:

```bash
git log --format='%an <%ae>' origin/main..HEAD | sort | uniq -c
```

---

## 8-ter. Resolving Conflict: The Boundary Both Sides Shared

The most common resolution in this house is **"both sides stand"** — appendix against appendix in
`baseline.sql`, list against list in `e2e.yml`, entry against entry in a dictionary or in a
union type. She's almost always right, and there's a trap that caught me **three times in a row**:

> **Concatenate `ours + theirs` LOSES the line that both sides shared** — the key that
> closed the block, `/**` opened the next comment, `}` of the object. This line is
> OUTSIDE the conflict block (it is common context), and `git` places it after `>>>>>>>`.

Measured, in this order:

- `lib/database.types.ts` — the `}` closing `fn_mesclar_contatos` was shared; concatenation left
the open object → `TS1131: Property or signature expected` on line 7818.
- `lib/leads/activity-vocabulary.ts` — the `/**` that opened the comment in the block below was common;
concatenate closed the union early (the `;` of `task_completed`) and left an orphaned comment →
  `TS1434` + `TS1003` + `TS1161`.

**Neither of them appeared in the diff reading.** Both appeared in `pnpm typecheck`, and it is because
This is because it runs BEFORE the commit and not after the push.

And there is a guard before this, cheaper, which has also failed here: **the block that resolves and
commit in one fell swoop commits the markers when the conflict was in another file.** A
script that resolved `baseline.sql` and ended with `git add -u` pushed
`<<<<<<< / ======= / >>>>>>>` within `lib/i18n/dicionario.ts` to the remote — the conflict was
there, not in the baseline, and `add -u` doesn't ask.

The recipe, and the three guards are cheap:

```bash
# 1. resolva (ordem importa: no baseline, o bloco que JÁ estava na main vem primeiro)
# 2. GUARDA A — nenhum marcador sobrou, em arquivo NENHUM
grep -rn -E "^<<<<<<< |^>>>>>>> " --include="*.ts" --include="*.tsx" --include="*.sql" \
     --include="*.yml" --include="*.md" . | grep -v node_modules   # vazio é o esperado
# 3. GUARDA B — o delimitador compartilhado sobreviveu
pnpm typecheck; echo "exit=$?"                                      # 0 é o esperado
# 4. GUARDA C — chave/entrada duplicada entre os lados NÃO pode existir
#    (num objeto TS, a segunda vence em silêncio; num apêndice SQL, duplica o bloco)
# só então: git add <arquivos> && git commit
```

Guard C has its own measured case: at `baseline.sql` of #553, the branch side brought back the
migration block 0205 that `main` already had — 2 occurrences against 1. "Accept both sides"
would have duplicated an entire appendix in the file that the client's `install.sh` applies. **Compare the
labels on both sides before concatenating**; If one is repeated, stop and choose.

---

## 8-quater. Hooks deprecate MERGE, and this is not the defect they describe

A local hook from this box triggers a merge from `main` without you having edited anything:

| hook | why does it trigger on a merge | how to confirm before escaping |
|---|---|---|
| triple migration | it only examines files with status `A`, and a `git mv` enters as `R096` — so it **passes for free** in the renumbering | check by hand against `git log --all --name-only`, the open PRs and the other branches |

The NNNN that the hook checks is measured over the **question population** — the main of the
PRODUCT (the remote pointing to `melgarafael/DeskcommCRM`, with any name)
more `refs/heads` and `refs/remotes` — and not just about local branches, which was the
cutout measured as wrong at #1273. What the local population DOES NOT cover are the PRs
opened, and this is written in the hook message itself, along with the command that
copper (`pnpm checar:colisao-de-migration`). The `refs/remotes/[<remoto>/]pr/N` head copies
are out of purpose (survive the closing of the PR): the 0269 of the open PR #965,
who lived alone in `refs/remotes/origin/pr/965`, remains invisible to hook — whoever
catch is `checar`, from the open list.

**Invariants are no longer frozen** (PR #3594, decision doc 231 = A, 10/29): edit one
`tests/invariants/`'s file is free, and the guard (`loop/hooks/guard-invariants.sh`) just bars
**delete or rename** an invariant that `main` has. Who starts to monitor the loosening is the
triagem: in the diff of `tests/invariants/`, **adding is free**; **take a conference
(`expect`), put `skip`/`todo` or delete the file** becomes a decision document for the maintainer,
with the excerpt and the reason. Check it out with `git diff origin/main...HEAD -- tests/invariants/ | grep -E '^-.*expect|^\+.*\.(skip|todo)\('`.

The migration escape exists (`DESKCOMM_GOV_MIGRATION_EDIT=1`), and the invariants
(`DESKCOMM_GOV_INVARIANTS_EDIT=1`) is now only good for deliberate deletion. The two are
legitimate — but **the reason is written in the body of the commit, with the measurement**, never implicit
in the use of the variable. The line in the second case is the most important: the migration hook **is not a network
for renumbering**, and whoever reads his message thinking it is will renumber against a blunt ruler.
What changed in #1273 is the CUTTING, not the network: where it only measured local branches, the hook measures the
main of the product plus the remote ones, and the message goes on to **name** what was left out (the open PRs)
and tell you where the ceiling was measured. It continues without a network — hook that stops commit by `gh` exchanges a
rare risk for a daily crash.

### And there is the opposite case, which is worse: the CLEAN merge does not call any hook

The table above deals with the hook that fires when it shouldn't. The most expensive hole is the hook that **does not
it fires when it should** — and in a batch train it is the rule, not the exception.

`git merge` that ends **without conflict** creates the commit alone and **does not run `pre-commit`**. Two
PRs that bring migrations with different names (`…_0241_lembrete_em_degraus.sql` and
`…_0241_rascunho_de_agente_sem_numero.sql`) do not conflict textually — so the merge comes out clean, the
commit is born without the hook, and the duplicate `0241` enters silently.

Measured on 14/09: #804 thus entered lot 6, with `0241` that #770 already occupied in `main` since
batch 2. No guard detected it. The probe below did, after the batch was assembled.

**In a train, the migration collision is measured in the assembled TREE, the hook is never trusted:**

```bash
ls supabase/migrations/*.sql | sed 's#.*/##' | sed -nE 's#^[0-9]{14}_([0-9]{4})_.*#\1#p' | sort | uniq -d   # NNNN (sem a pasta + âncora do nome canônico — #1273)
ls supabase/migrations/*.sql | sed -E 's#.*/([0-9]+)_.*#\1#'     | sort | uniq -d   # timestamp
```

Empty in both is expected. Run after **every** merge that brings migration, and **always** before
to open the lot's PR — with **baseline** against `origin/main`: if she also returns the
duplicate, the number is old and not from the batch.

Baseline is not positive control, and the difference matters: the clean `main` returning empty does not
it proves that the probe sees — it just proves that there is no inherited debt. The positive control is the **ter probe
found** a real duplicate ever; on 14/09 it was `0241` from #804. Without this record, empty in
two is indistinguishable from a dead instrument.

---

## 8-quinquies. The PR whose content was REWRITE — the story merge

There is one case that 8-bis does not cover: the PR that **originated** an epic and whose code was redone by
entire before entering. Neither `git merge <head>` (would bring back what the revision replaced) nor
closing the PR (history would say that his work didn't get in) are right.

The outcome is `git merge -s ours <head>` on a branch starting from `main`: the story receives the
commits, the content remains as it is, and GitHub closes the PR as **merged**.

**The strategy is only honest if EVERYTHING that the PR brought came in** — that's the criterion (the owner's decision in
09/16/2026), and it is measured by reading the PR diff against `main` per change, not per file path.
The probe below is **support, and does not decide alone**: `git cat-file -e` is true for any
file that exists at `main`, including one that already existed before the PR, so a PR that only modifies
Existing files exit with 100% survival even if no changes have been made to them:

```bash
tot=0; viv=0
for f in $(git diff --name-only $(git merge-base pr<N> origin/main) pr<N>); do
  tot=$((tot+1)); git cat-file -e origin/main:$f 2>/dev/null && viv=$((viv+1))
done
echo "trazidos=$tot vivos_na_main=$viv"
```

In the voice epic (PR #628, 11/09/2026) it gave `trazidos=52 vivos_na_main=49`, and reading the content
confirmed what the number suggested. **Without reading, `-s ours` is a stamp.** If any changes to the PR
did not enter — with high or low survival —, this is not the case: the PR only partially entered, and the outcome depends on what was left (owner's decision on 16/09/2026). If what not
entered has a destination — pending decision, planned follow-up, waiting for a response from the author,
extension destination —, the PR is open with this destination written on it (12-ter). If it was discarded, the
PR closes by saying what went in, with the link, and why the rest doesn't go in; the credit of what entered remains
in the commits authored by him (pass 8).

Three hard rules:

1. **The body of the merge says it is history, not content**, and says why bring the content
would reverse the review. Write what changed and why — in #628 it was LGPD, opt-out, disconnect from
true, the desparear that didn't exist, and the switch to an upstream version **that has
authentication, something the original did not have**.
2. **`git diff --stat main HEAD` has to be empty.** It's proof that nothing was reversed, and it will
in the PR body.
3. **This is not a shortcut for big, boring PR.** It's for PR whose architecture has become that of the product.
If you are using `-s ours` to not resolve conflict, you are doing the wrong thing.

---

## 9. Verdict with provenance

```
VEREDITO: MERGEAR | MERGEAR+ISSUE | SEGURAR
main: <sha curto>            prévia do merge: <tree>
DESTINO:     <núcleo | extensão | ambos | infraestrutura/documentação> — <razão e dependências>
MEDIDO:      <o quê> — <comando> — <saída observada>
NÃO MEDIDO:  <o quê> — <por quê>
BLOQUEADOR:  <arquivo:linha> — <o defeito> — <como reproduzir>
VERSÃO:      <patch | minor | major | nenhuma> — <o que o dono da VPS precisa fazer>
```

**`NÃO MEDIDO` is a mandatory field.** Verdict without it is rejected by the skeptic and does not go to the PR.
Absence of data inherits the optimistic phrase of the writer; writing the void explicitly is what
prevents this.

**There is a second field that the skeptic charges, and it is about TOM: whose debt it is.** For each
blocker, before writing, answer — *there was a guard who should have caught this, and she
was she blind?* If so, the blocker is **ours**, he had no way of knowing, and the text changes to "missed"
to "our guard can't see, and I'll fix it".

Measured on 09/08/2026, in PR #628: **two of the five blockers I was going to charge him were ours.**
The two packaging guards (`canal-stable-move-em-bloco.test.ts:78` and
`packaging-artefato-do-cliente.test.ts:226`) bring the list of our images **handwritten** and
they do `toContain` on it — a fourth image is invisible by construction, and they both pass. He
I had updated all the gates that know how to count. The third was a translation regression born
in his **merge commit**, conflict collateral in a neighboring hunk: without the attribution, reads as
desleixo.

The cost of making this separation wrong is asymmetric. Demanding from him what is ours burns those who contributed
grace; Taking on what is his costs almost nothing.

Aplique a label do desfecho: `triagem:pronto`, `triagem:bloqueado` ou `triagem:decisao`.

---

## 10. Answer that brings you back

`references/resposta-ao-contribuidor.md`. The three hard rules:

- **Credit by name** what the contributor found or measured.
- **Never charge a gate that is not documented as an oversight.** When this happens, fix the
documentation in the same movement and say that the fault is with the project.
- **Never order without measurement attached** (pass 7).

An honest caveat, so we don't pretend to know: that crediting measurement makes the contributor come back is
**hypothesis** — no one asked him. The lever that IS measurable, and that you report, is **time
between opening the PR and the first human response**.

---

## 10-bis. Credit may be lost upon signing, and you are the one who sees it

A contributor to this queue opened three PRs signing as `root <root@vpsbr-…hostgator.com.br>` —
he committed directly from the VPS. `gh api …/pulls/<n>/commits --jq .[].author.login` returns **`null`**:
GitHub doesn't associate it with any account, and **the work doesn't appear on his profile**.

`.mailmap` exists for that, but his rule requires **proof**, and `root@<host>` doesn't have it — the
user `root` does not identify a person, and mapping based on the guess of who had access assigns work
to those who may not have done so. Then:

- **Do not map unilaterally.** The rule that the project wrote also applies to you.
- **Notify the person**, with the command ready, and offer to map it if they confirm. It's the work of ten
lines that return credit for all subsequent PRs.
- If it's the owner's decision to map retroactively, it's theirs — take it as a question.

No one who contributes for free should discover on their own that their work doesn't count.

---

## 11. Turnstile — the pass that prevents this screening from being eternal

Any defect that the gates did not catch becomes a **new gate** or a debt with an open issue.

The consequence is the elegant part: the pass 4 table is the **CI task list**. Each line that
turns real gate is a line that the sorting stops doing by hand. This procedure should be more
take it over time. If it is getting heavier, pass 11 is not being fulfilled.

---

## 11-bis. The N-way account: the gate that no one breaks alone

Three PRs changed the same menu invariant for files that **don't touch**: one added one
item to the registry, another removed one, the third rewrote the sidebar structure. **Zero
merge conflict. Zero gate disapproving each one's preview.** Red was born in the third
merge, where there was no PR to blame.

When two or more open PRs touch the same **measured quantity** (menu height,
changelog, suite time, spec count), add the deltas before merging the first one:

```bash
for n in <prs>; do gh pr diff $n --name-only; done | sort | uniq -c | sort -rn | head
```

Repeated file is an order notice. But the expensive case is the repeated **invariant** with no common file —
for this one, the question is *"what number does this PR push, and how much slack is left?"*, and it asks itself
**once for queue**, not once per PR. Two quotes from this queue were simultaneously
in ~100% and no one had added: the e2e at 30m00s of 30m, and the `verify` at 15m18s of 15m.

---

## 12. The version — because merging at `main` is not delivery

**The self-hoster pulls published image by version number.** A PR that stops at `main` only exists in
repository: no customer VPS receives it, ever. Screening until the merge and leaving leaves the work
of the contributor halfway — it stays in the repo, and the client continues with the defect.

The law is [`docs/doctrine/versionamento.md`](../docs/doctrine/versionamento.md). What changes for you:

### The fragment is blocking, and you write it when it is missing

Every PR that changes behavior brings a file in `.changes/` declaring **the effect on the operator** —
`nada_mudou`, `capacidade_nova` or `exige_acao` —, never the number. Without it, the work arrives at the VPS and
**does not appear on the update screen**: the owner receives the change and does not know about it.

External contributors do not know this rule, and pass 10 prohibits charging a gate that is not
documented. So: **if the PR changes behavior and does not contain a fragment, write yourself**, crediting the
author in the fragment text: in the PR branch itself, when it allows editing by maintainers, or
in our branch, always in a separate commit that remains with us. It's mechanical reconciliation
(pass 8), not design decision. It only comes back as a question if you can't say what changes to
quem opera.

> **⚠️ DO NOT BREAK LINE WITHIN PARAGRAPH FRAGMENT.** Write each paragraph of `.changes/`
> on a single line, no matter how long it is — Markdown renders the same.
>
> `fragmentos-de-release.test.ts` disapproves `**` that opens on one line and closes on another, because the
> asterisks arrive **literally** on the screen of anyone who reads the CHANGELOG. Who writes prose breaking at ~80
> columns out of habit get it right by accident most of the time and get it wrong when the break falls in the middle of the
> emphasis. It happened **three times on 9/11/2026**, in three different fragments — the third
> **after** this notice is already written saying "the bold fits on a single line".
>
> That's why the rule changed form: "be careful with bold" is discipline, and discipline
> failed three times in the same day. "Don't break any lines" is mechanical — there's no way to do it
> half. The gate only looks at the `.changes/` of the PR, so the red arrives along with the entire suite
> and it looks like a code defect.

The impact is **measured**, not kicked. The question is one: *does the operator need to do anything?*
New variable is the classic case — open `lib/env.ts` and see if it is `required()` or
`optional().default(...)`. Mandatory without default is `exige_acao`, and the fragment **must** bring the
`## Requer atenção` block telling you what to do. Check it out with `pnpm release:conferir`.

### Handwritten version section is BLOCKER

If the PR adds a line `## [X.Y.Z]` to `CHANGELOG.md`, this enters the verdict as a blocker and
leaves the branch. Nobody types a number: it is calculated from the fragments, and the section is assembled in the cut.

This is not precious — it was measured on 2026-08-27. The PR #354 had `## [1.7.0]` handwritten, and
Until that day, his merge would have created the tag and published the three images **alone**, skipping the
approval. The trigger today requires the signature of the cut, but the line at hand is still wrong: it
would produce a duplicate section, or a number that already came out.

```bash
gh pr diff <n> | grep -E '^\+## \[[0-9]+\.[0-9]+\.[0-9]+\]'   # vazio é o esperado
```

### The release probe CALIBRATES in the previous version, before taking effect in the new one

The release only ended when the three images are in the record and the tag `stable` points to them —
and this is checked via HTTP, not by the robot's green status (pass 12). But the probe that checks
also makes a mistake, and her error reads as "the release was not released".

**Run the probe against the PREVIOUS version first.** It has to say "all in the air". On 09/11/2026
This calibration caught two defects in a newly written probe, both otherwise invisible:

| what the probe did | what it looked like | what was |
|---|---|---|
| `gh release view vX --json isLatest` | "release vX does not exist" | `isLatest` **only exists in `gh release list`**; the `Unknown JSON field` was swallowed by a `\|\|` |
| `echo "== \`stable\` aponta… =="` | `stable: comando não encontrado` | backtick inside DOUBLE quotes executes, even though the heredoc is `<<'SH'` |

The second is [[feedback_heredoc_sem_aspas_executa_a_prosa]] inside out: the cited heredoc preserved
the **literal backtick in the file**, and bash executed it when RUNNING the script. Quote the heredoc
protects the writing, not the execution.

And this project's version tag **does not have the prefix `v` in the image registry** (`1.19.0`), although
the git tag has (`v1.19.0`). A probe that requests `v1.19.0` from GHCR returns 404 for an image that
it's there — it was the first result I got, and it reads as "did not publish."

### After the merge, the version is released — and this is not optional

The merge is from the maintainer (Fronteira). As soon as it happens, **the version needs to come out**, or the pass
12 was not fulfilled. The cutoff is `Actions → release → Run workflow`: it reads the fragments, calculates the
number, and opens a release PR in Portuguese. The merge of this PR creates the tag, publishes the three images and
moves channel `stable`.

You don't decide the number — it is a consequence of what the fragments declared. What do you report to
maintainer, in batch, is: **which PRs are ready and which version they produce together**.

And check out the outcome, because "the tag left" is not "the version arrived":

```bash
git ls-remote --tags origin 'refs/tags/vX.Y.Z'          # a tag existe
gh release list --limit 1                                # a release é a Latest

# A vitrine lista, nos TRÊS idiomas. O href carrega o prefixo da PÁGINA, então o padrão
# se monta com ele: trocar só a URL e manter `href="/changelog/..."` devolve 0 nas
# páginas em en e es COM a versão listada. Cada linha tem de dar http=200 e listada≥1.
# O http= vai junto porque `listada=0` sozinho não distingue "não listou ainda" de
# "essa página não existe" — num 404 a contagem também é 0.
V=X.Y.Z
for p in /changelog /en/changelog /es/changelog; do
  u="https://www.deskcomm.com.br$p"
  echo "$p: http=$(curl -sL -o /dev/null -w '%{http_code}' --max-time 30 "$u")" \
       "listada=$(curl -sL --max-time 30 "$u" | grep -c "href=\"$p/$V\"")"
done

# e as três imagens no digest da versão, contra `stable` — receita em
# docs/runbooks/ativar-packaging.md
```

**Give it 0? Look at `http=` BEFORE repeating.** `http=404` is not a cache window: it is the page
exist, and no amount of repetition fixes that. In this state, 0 does not speak of the version,
talks about the website — the showcase comes from a PR from the repository `deskcomm-site`, and without it in the air the pace of
court disapproves the entire release. Escalate to maintainer instead of investigating `CHANGELOG.md`.

**`http=200` with `listada=0`? Repeat before completing anything.** The page revalidates every
10 minutes and read `CHANGELOG.md` by `raw.githubusercontent.com`, who keeps another 5: the version
appears in up to ~15 min, and it is the access itself that schedules the regeneration. Therefore the step of
`release.yml` repeats the probe 35 times with one minute in between — not two. If it persists later
Furthermore, the investigation order is at `docs/doctrine/versionamento.md` (section "The Showcase").

The `grep -c` is on purpose: it counts, and to count it reads the entire entry. A `grep -q` in place
comes out at the first wedding, the `curl` on the other side of the pipe takes EPIPE and gives up — and the version
LISTED appears as missing as soon as the HTML has a line break after the link.

**The status of this case is 23, not 141.** `curl` ignores SIGPIPE and chooses its own code.
output (`CURLE_WRITE_ERROR`); with `set -o pipefail` the barrel status becomes 23, and `-s` swallows the
only sentence that would explain (`curl: (23) Failure writing output to destination` — replace with `-S -s`
to see her). The **141** that the error list records is the neighboring case — `echo "$DIFF" | grep -q`
at `complemento.sh` —, where the left of the pipe is the shell's builtin: builtin dies from the same sign,
and then 128+13. Searching 141 in a red screening for THIS recipe finds nothing.

---

## 12-Tue. The PR whose content entered DERIVED — the provenance merge

This pass is for the case where reconciliation (pass 8) **redeployed** the content into a branch
**wow** that doesn't contain the taxpayer's head — because the original version conflicted with the state of
today in a way that the merge didn't resolve, or carried a defect that a commit over head wouldn't
resolved. Defect that a commit above fixes goes above: in the PR branch, when it allows it
edition, or in the head merged into our branch (8-bis).
This is not the case with PR, which just doesn't allow editing by maintainers: then 8-bis merges the head into a branch
wow, his commits remain as ancestors, and the PR closes as incorporated without provenance. The commit that brings this
content comes out with his authorship — `--author` with the name and email he uses in his own commits
(pass 8). The provenance merge below records the origin in the graph; one does not replace the other.

The automatic outcome of this is his PR closing as **`CLOSED`**. And that's the record lying: the
trabalho entrou.

When the entire PR content entered this path, the fix is a **provenance merge** —
`git merge -s ours` from his head in your branch:

```bash
antes=$(git rev-parse HEAD^{tree})
git merge -s ours --no-edit -m "Merge PR #<n> de @<autor> — <título> (proveniência: entrou derivado)" refs/tri/<n>
[ "$antes" = "$(git rev-parse HEAD^{tree})" ] || echo "PARE: a árvore mudou, não era para mudar"
```

`-s ours` **does not bring any tree** — and the statement above is mandatory, because it is what separates
"register provenance" of "unintentionally importing content". What changes is just the graph: with the head
becoming an ancestor, GitHub closes as **`MERGED`**, and it is this difference that appears in the profile and in the
counting contributions from those who worked for free.

Write in the body of the commit **why** it was derived. A merge `ours` without explanation, in six
months, it looks like someone has discarded someone else's work.

Measured on 9/14: six PRs (#745, #739, #782, #784, #789, #794) would close `CLOSED` with the content
of them inside `main`. `git merge-base --is-ancestor refs/tri/<n> <sua-branch>` answer this
before, and it's cheap to check them all at once.

**When only part entered, the merge of provenance is not the outcome** (owner's decision in
09/16/2026). The partially incorporated PR is only open if what remains has a destination — decision
pending, planned follow-up, waiting for author response, or extension target —, written
in PR itself; and then the `-s ours` is not done, because with the ancestral head the GitHub would close it. If the
what was left was discarded, the PR closes, saying what went in, with the link, and why the rest didn't
enter; the credit for what was entered remains in the commits with his authorship. The one who closes is the one who has the
autoridade de fechar naquela rodada.

---

## 12-bis. Disk hygiene: one worktree per agent costs 1.2 GB

The "one worktree per agent" rule (failure mode 5) has a cost that no one had measured: with
`node_modules` real — mandatory, because symlink breaks Turbopack —, **each worktree weighs 1.2 to
2.5GB**. Fifteen of them filled the disk in the middle of the queue, and `ENOSPC` drops build, agent and
`gh` at once, with a message that doesn't seem like a lack of space.

**In a batch train the rule changes, and the trigger is different.** The worktree of a batch cannot be
removed when its PR is merged — the next batch is built on top of it. What accumulates is
pior: each `pnpm build` leaves **1.0 to 1.3 GB** of Turbopack cache on `.next/`, and in a train of five
lots this adds up to more than the `node_modules`.

Measured on 14/09: the disk reached **170 MB free** and `build` from batch 5 died with

```
failed to write to file `.../.next/cache/turbopack/.../00000031.sst`: No space left on device
```

— which **doesn't look like a lack of space** when read in the middle of a build log, and it's easy
mistake for batch defect. Removing already delivered worktrees returned 6 GB; delete the `.next/`
returned another 2.4 GB.

The right trigger on the train: **remove the worktree from a batch when its VERSION is published**, no
when the PR comes in — and delete the `.next/` from any lot you're not going to rebuild now.

Remove the worktree as soon as its PR is merged — not at the end of the session:

```bash
git worktree remove --force <caminho> && git worktree prune
df -h /System/Volumes/Data | tail -1     # confira, não presuma
```

---

## Fronteira: what you never do

| you do it alone | is the maintainer's word |
|---|---|
| release CI, label, welcome, comment verdict | **merge into `main`** |
| create worktree, run gate, write test, sabotage | **close a PR** (what was only partially entered remains open only if what remains has its destination written in the PR itself; if it was discarded, it closes — 12-ter) |
| open issue and follow-up PR | **merge the release PR** (he creates the tag) |
| fix CONTRIBUTING/README/docs | |
| write the missing fragment, and check it | |
| push new commit or merge from `main` into the PR branch that allows editing by maintainers — never `--force` nor rebase, warning in the PR beforehand (pass 8) | |
| trigger `Run workflow` from `release` after merge | |

No yes/no questions at every step: do everything, stop at merge, report in batch.

### When the maintainer moves this boundary

The table above is the **standard**, not a physical law: it exists because the maintainer did not delegate, and
disappears, in the part he delegates, on the day he delegates — delegating the merge does not delegate closing PR. If he says, in these words or equivalents,
*"merge, close and cut the release"*, the border has passed — and from then on refuse to merge
It's not prudence, it's disobedience.

What **doesn't** change when she passes, because she wasn't the one holding it:

- **Nothing enters without a green gate in the merge PREVIEW** (or without the 3-bis argument saying why the
  preview cannot diverge from the branch). The authority you receive expands what you can do, not what you can do.
  that you can say.
- **No UI enters without screen proof.** DoD 12. And when the path passes through an AI agent, the
  screen alone does not close: the case of acceptance measures the **par** (screen by agent + tool called
  direct, with the same raw text), and disagreement between the two means that the model was measured, not
  the tool — the defect remains where it was (law at `docs/doctrine/prova-em-par.md`, #489).
- **No PR is closed silently.** Closing is the only truly irreversible action for the
  contributor — his code survives in a fork, but his willingness to contribute again does not.
  Every closing comes with a written reason and credit for what he got right. When there is what
  reopen, the invitation is specific. When the PR closes because it was only partially entered and the rest was
  discarded, the text says what went in, with the link, and why the rest doesn't go in (12-ter): invite the
  reopening what was discarded would negate the discard.
- **What is a PRODUCT decision remains the owner's.** Authority to merge is not authority
  to decide whether a feature belongs in the product. When the question is of this nature, write it down
  as a single question, with options and a recommendation, and follow the rest of the queue while you wait.


---

## Failure modes you watch for yourself

Each of these was actually committed in this house, and that is why they are written:

1. Measure against disk instead of SHA. Declare SHA + `git status` in every assertion.
2. `cmd | tail` masks the exit code. Measure directly.
3. Presence of symbol read as behavior. Sabotage.
4. Reverting the commit takes the tests along with it and returns green. Revert **source only**.
5. Two agents in the same worktree read each other's sabotage as a bug. **One worktree per agent.**
6. In zsh, `$var:caminho` eats letters (modifiers `:c`/`:h`/`:t`). Use `${var}:caminho`.
7. `grep` empty needs **positive control** — without it it is indistinguishable from a dead instrument.
8. Absolute count measured on contaminated tree. Report the **delta**.
9. `NÃO MEDIDO` missing. It is a mandatory field.
10. Require without measuring (pass 7).
11. Treating safety nets as durable just because they exist. Tag, backup and replica are also measured.
12. **Read this file from disk.** This is failure mode #1 applied to the procedure itself, and it
was committed on 09/08/2026: the working tree was in a branch whose `TRIAGEM.md` had
**319 lines** while `origin/main` had **1800**. Twenty sections were never read —
including the 0-bis, which the screening team reinvented from scratch thinking it was a new pass. The first line
session is `git show origin/main:triagem/TRIAGEM.md`, and control is `wc -l` on both.
**Recurred on 09/14/2026**, in this same house and with the worst number: disk 319, `main` **2106**
— 6.6× — and again the screening began to rewrite as "new learning" passes that had already
were there. The same error twice means that the written rule is not enough: run `wc -l`
either **before** you open the file, not after you decide it's incomplete.
13. `gh run view --log-failed` returns *"run is still in progress"* while **another job of the same
run** is pending — and this reads as "unable to measure". Measure by job (`--job <id> --log`)
    ou espere o run inteiro fechar.
14. Count the IC red by memory instead of the footer now. A verdict of 09/08/2026
it said two red gates when it was **three**: `e2e` was pending at the time of measurement,
it closed red later, and remained at `NÃO MEDIDO`. **Recheck `gh pr checks` immediately before
from publishing** — the target moves as you write.
15. Publish supported statement in the absence of public record (pass 7).
16. Charge from the blocking contributor whose guard was blinded (pass 9).
12. **Queue measured in parallel saturates the machine, and saturation lies in red.** Measured in
    2026-09-03: seven screening agents running at the same time took the `load average` from 0.9 to
**90.7**, and in this regime `next build` died twice with `ELIFECYCLE 143` — `SIGTERM`, no
compilation error. The symptom imitates PR's defect perfectly: truncated log, no stack, no
guilty line. Before assigning a red to the code, run `uptime`. And scale: reading and
`gh` in parallel at will, but **one `build`/`test:db` at a time** — the two heavies are serial,
not because they are slow, but because competing with them corrupts the results of everything else.
13. **One worktree per agent becomes rubble if no one sweeps it.** The same measurement found **195**
registered worktrees, **23** of them `prunable`. Orphaned Worktree is not just disk: it appears in
`git worktree list` and makes the next session think there is live work where there isn't. Close your
with `git worktree remove --force` at the end of your pass, and turn `git worktree prune` at the end
the screening. This is pass 11 applied to the workspace itself: if the mess only grows, the
procedure is not paying for itself.
14. **Green from one gate is not green from another: they measure different DIMENSIONS.** `CLAUDE.md` already
warns that *chosen gate is not suite* — but there the cutout is by **file** (run
`vitest run tests/unit` instead of `pnpm test:unit`). This one is for **dimension**, and even escapes
whoever ran the entire suite: **vitest doesn't check type**. A tree with `test:unit` green can
have `typecheck` red, and the natural reading of green — "the suite is clean" — is false. Measured
on 2026-09-03 in a PR from this house: the author ran `tsc`, then added cases to the test, never
    reran `tsc`, saw green `test:unit` and opened the PR; CI's `verify` failed due to
`modeloDeAmbiente` receiving `null` where the type is `string | undefined`. **Type and behavior
they are independent axes** — the correct order is `typecheck` **after** the last edition, never before.

⚠️ **And the e2e spec is no exception: Playwright TRANSPILES without checking type.** Measured in
2026-09-04 — a spec ran **green with a type error inside it**, and whoever found it was the
`pnpm typecheck`. Green Spec says nothing about its types, just like `test:unit` doesn't
it says.

⚠️ **And the same command can have two dimensions INSIDE it, in sequence.** The `next build`
    prints **`✓ Compiled successfully`** and only **then** runs **`Running TypeScript`**. The check
    green from the first step appears on the screen **before** the second has begun — and that's where a
    `TS2589` failed, in a build that already seemed approved. Whoever stops reading at the first ✓ gives the build
    for good.

    This is different from running the wrong command (mode 23): here the command is the right one, the tool
    is correct, and the mistake is to **stop reading early**. **The rule of a command is the exit code, never a
    green line in the middle of the output.**
15. **Still tree is a precondition of the result, not details.** `scripts/test-db.sh` save that
    explicitly (`arvore_mexeu` → *"the tree changed DURING the race: this result is not valid,
    whether it passed or not"*). **`test:unit` does not have this guard**, and the absence produces a
    signature that reads as a defect: **1 red file with 0 red cases** — both
    numbers disagreeing. The measured cause was switching branches while the suite was running: the file left the
    disk in the middle and vitest was unable to load it. In a screening with several worktrees in
    At the same time, this stops being an accident and becomes a routine risk. Before assigning a red to the
    code, confirm that **nothing moved the tree during the race** — and, if it did, throw the
    result out and ride again, whether it passed or not.
16. **The target moves as you measure — and in batch it always moves.** Every measurement is valid for one
    SHA, and in a live repository the `head` of a PR changes mid-screening. Measured on 2026-09-03: one
    agent reported the `verify` of the red #495 at `d94e30e1`, with the root cause identified and
    reproduced. When the verdict was about to come out, the `head` was `61d9c066` — someone had fixed it at 7:49 pm —
    and `verify` was `SUCCESS`. Deferring to the report would have produced a request to repair the
    which was already fixed, which is exactly the error that pass 7 exists to prevent. **Before
    act on any third-party measurement — or yours, from half an hour ago —, recheck the
    `headRefOid`.**

    ⚠️ **And rechecking at the BEGINNING of the measurement is not enough — it has to be IMMEDIATELY BEFORE the merge.**
    Measured on the same day, on the same PR, in the opposite direction: I merged #495 at **21:29:38 UTC**; the
    author pushed at **21:31:07** the missing guard — the source scan that holds the two
    call repair sites. **89 seconds.** Behavior fix entered `main`; the network
    that protects him, no. And no one would have noticed, because everything turned green: it was precisely a guard
    against a defect that the suite did not fix.

    In a queue, the gap between "measured" and "merged" is where the contributor is working — he
    it's active *because* you responded. **Reread `headRefOid` as the last act before the merge**, and
    If it changed, review what the change touched.

    ⚠️ **And state WHICH event you compared.** When reporting the range, two honest people
    divergiram: I said **89 seconds**, the author said **three minutes**. The two numbers were
    right — I compared the **commit date** against the merge time, it compared the **commit time**
    push**. A commit stays on disk before being pushed, and the difference is exactly the interval.

    The ruler of this box becomes the **committer date of `headRefOid`** against the merge time — and
    whoever cites the number says which of the two events he measured. It is the *implied rule* way that the
    `CLAUDE.md` already names it, reappearing within the mode that exists to avoid it.
17. **`?branch=` is a blind probe when the fork opened the PR from its `main`.** Measured in
    2026-09-03: PRs #418 and #465 have `headRefName = main`, so `actions/runs?branch=main`
    returns the **`main` runs from upstream** — dozens of green runs with no relation whatsoever to
    the PR. A triator that reads this output concludes "the IC ran". It didn't run: in the real `head_sha` there was
**zero** executions, and the contributor had been waiting for days without anything having started.
    Use sempre `actions/runs?head_sha=$(gh pr view <n> --json headRefOid --jq .headRefOid)`.
18. **Re-run is not a new event.** When red is staleness — the CI tested against a `main`
old —, `gh run rerun` **does not resolve**: it reuses the original event payload, and the checkout
does `fetch` from the **fixed SHA** of that merge (`+61e359c…:refs/remotes/pull/<n>/merge`), not from the ref.
Measured at #422 on 2026-09-03. If the workflow does not have `workflow_dispatch` — and `e2e.yml` does not
has —, the only way is a new `pull_request` event. If the PR allows editing by maintainers,
push `git merge origin/main` in his branch (pass 8: warning in the PR before, without `--force`) — the
push is the event, and no one receives a "closed" email. If it doesn't allow it, close+reopen the PR.
**Warn the contributor before the close+reopen**, because they receive a "closed" email and this
reads as rejection.

⚠️ **And close+reopen is NOT enough on its own: the new run is born LOCKED.** Measured immediately afterwards, in
same #422 — I reopened the PR, the four workflows were created, and the four were born in
`conclusion: action_required`, waiting for manual approval again, because the fork policy
applies to **each** new event. And the worst: `gh pr checks` kept showing `e2e=FAILURE`
**from the old run**, so the screen said "failed again" when in fact **nothing had run**.
I almost reopened the diagnosis and publicly denied an explanation that was right.

**After every new event — the push to the branch or the close+reopen —, redo pass 1** —
release new runs and confirm via `head_sha`, never via `gh pr checks`:

    ```bash
    SHA=$(gh pr view <n> --json headRefOid --jq .headRefOid)
    gh api "repos/{owner}/{repo}/actions/runs?head_sha=$SHA&per_page=30" \
      --jq '[.workflow_runs[]|select(.conclusion=="action_required")]|.[].id'
    ```
19. **Inverted precedence: consult the source ONLY when the guess doesn't know.** A written cascade
how *"if you know the heuristic, use it; if not, go to the source"* makes the guess **win whenever he
you think you know** — and the good data is never heard. Measured on 2026-09-03, in PR #524, running at
true function:

    ```
    openrouter/openai/gpt-3.5-turbo   catalogo=false  registro=true   => enxergaImagem=true
    openrouter/google/gemma-2-9b-it   catalogo=false  registro=true   => enxergaImagem=true
    openrouter/anthropic/claude-2.1   catalogo=false  registro=true   => enxergaImagem=true
    openrouter/mistralai/mistral-7b   catalogo=false  registro=false  => enxergaImagem=false
    ```

In a router (OpenRouter) the internal register responds to the **manufacturer prefix**: see
`openai/` and states that the model sees an image, for any model from that manufacturer. THE
catalog has the information that **OpenRouter herself declared** (`architecture.input_modalities`), and
to `gpt-3.5-turbo` he says `false` — which is the truth. As the catalog was only consulted
when the registry did not know, and in a router the registry always "knows" if the prefix matches, the
declared data **was never read**.

The fourth line is what closes the argument: with `registro=false`, the cascade falls into the catalog and
get it right. It's not the record that's wrong — it's the **order**.

**The rule — and the first version of it, written here, was WRONG.** I had written *"source
declared first, a heuristic only in a vacuum"*, and whoever measured the case overturned the formulation in the same
    dia: **in the direct provider, the catalog column is a default that no one filled in** — measured
`false` for all models in a real installation. "Source first" there would make the system lie
`false` for everything, which is the same defect turned inside out.

The right rule is **MEASUREMENT WINS GUESS**, and the criterion is to have an opinion:

    | path | who's in charge | why |
    |---|---|---|
    | direct provider | the **record** | the catalog column is default not filled in — no opinion |
    | router | the **catalog** when he has an opinion | `supports_vision` is `not null default false`, so `null` only happens when **there is no line** |

    In other words: it is not the *origin* of the data that decides, it is whether that origin **has something to say about this
    case**. A default that no one has filled in is not given — it is an absence with the appearance of an answer, and it is
    This is exactly why the heuristic existed.

    ⚠️ **The rule has a SCHEMA PRECONDITION, and without it it collapses.** "Having an opinion" is only
    decidable because `supports_vision` is **`not null default false`**: it is the schema that does `null`
    mean *"there is no line"* instead of *"the provider declared false"*. In a **nullable** column,
    the two collapse into the same value, "has an opinion" becomes indistinguishable from "is empty", and the rule
    returns the defect **with the doctrine on the side of the one who made the mistake**.

    So, before applying: **check the nullability of the column**. If it is nullable, what
    distinguishes absence from declaration does not yet exist — and the fix is to create that distinction (a
    "do we know?" column, a sentinel, or make the column `not null` default) **before**
    write the precedence. Reservation brought by whoever measured the case, and it is part of the rule, not
    footnote. And when you find a waterfall
    in a PR, ask from each step: *he can answer WRONG with confidence, preventing the step
    next — which has the good data — of being consulted?* Cascade is where this class lives: `??`, `||`,
    `if (!conhecido) buscar(...)`, cache read before source, prefix/regex deciding what a field
    declared already responds.
20. **The fix that exchanges noise for SILENCE — and why this direction is the worst.** #524 was born
    to kill a **false** warning in the direct provider path, and in addition killed a warning
    **true** in the router path: before it the screen said *"gpt-3.5-turbo can't see
    images; photos and receipts will be ignored"*, and I was right; then, the warning disappears and `PUT`
    responds 200 clean.

    Both directions of error **do not cost the same**. Too much warning, the operator notices and complains —
    the defect reveals itself. Silence he **doesn't understand**: he loses the information without knowing that
    lost, and in a self-host product no one is watching over it.

    **So whenever a PR REMOVES a warning, an error, a log, or a validation, the question is
    mandatory:** *in which cases was this warning CORRECT, and do they continue to warn?* List the
    true cases **before** accepting the removal of false ones, and require a test that arrests at least
    least one real one — otherwise the next repair takes them together again, and in silence.

    Note that this PR had green checks, own test and fragment. **None of this measures the direction of the
    error.** Whoever found it was an adversarial review running the function with cases that separated the
    paths — and it was the author who confirmed it, remedying against PR itself instead of deferring to the
    report. It's pass 7 applied to itself, and that's what is expected of anyone who contributes here.
21. **The test that catches the SYMPTOM fails the right fix.** A case written during the
    investigation tends to code *the circumstance in which the defect appeared*, not *the property
    which must be worth*. As long as the defect exists, the two are indistinguishable — and the test passes. He
    It only reveals itself the day someone actually fixes it.

    Measured on 2026-09-03, in PR #544. The written case was *"with `count` null, do not assert absence"*.
    After the repair it turned **red - and I was right to stay**: with the repair, who can prove
    the end of the scan becomes the **empty page** (a fact independent of `count`), so in a
    store of 3000 items the fourth page comes back empty, the scan **is** complete, and assert absence
becomes **correct**. The null `count` had stopped meaning anything.

    **This is worse than missing testing**, and it's the point: a red that points to the fix pushes
    who then undoes the repair to "fix" the test. The right invariant — *just state
    absence has truly come to an end* — it was written with 12,000 items, above the page ceiling,
    where the scan is partial **in fact**.

    **And every "don't do X" test needs the sibling "but still do X when it's right."** Without it, the
    **degenerate** fix passes: *"never assert absence"* would satisfy the original case and make the
    **eternally evasive** agent — another defect, in the direction of which no one complains, because
    Excessive caution does not generate customer complaints. The control that closes this door here was a
    case of 2,500 items that comes to an end without `count` and **should** be able to say that it doesn't.

    When reviewing a new test, ask: *this case describes the CIRCUMSTANCE under which the bug was seen,
    or the PROPERTY that needs to be worth?* And: *what degenerate repair would go through it?*

    And note the uncomfortable inversion: **the danger of this class grows with the confidence that the team
    has it in the suite.** Where no one trusts the green, a wrong case is ignored; where green is brought to
    seriously — which is the state that is being pursued — it **directs** the decision, and directs it in the wrong direction.
    The better the testing discipline, the more expensive each test is that arrests the circumstance.
22. **Fragment not yet released is PROMISE, not history.** A PR that makes a promise already written
    become true **does not need its own fragment** — while the version was not cut, the text
    What the operator will read is what is in `.changes/`, and it has not yet been read by anyone.

    Measured in the pair #520 → #544: the #520 fragment promises *"the search goes through the catalog in pages,
    in code order, **until you find or finish**"*. That sentence wasn't entirely true
    in one of the branches, and #544 makes it true. The last release was **v1.12.0**, prior to the
    two — soon there was nothing to fix on the outside.

    A second fragment would say *"we fixed the fix"*, which is noise for those who operate: **the version
    it comes out in one piece or not at all**. The criterion is this, and not the existence of new code:

    | the PR… | own fragment? |
    |---|---|
    | makes true a promise already written and not yet released | **no** — check that the existing text remains true |
    | changes what the operator will read, or adds an effect | **yes** |
    | corrects something already released in a previous version | **yes** — that text has already been read |
23. **"The gate passed" is not a verifiable statement — the COMMAND is.** Measured on 2026-09-03, and the
Retraction came from whoever had made the statement:

    ```
    pnpm typecheck   =  tsc --noEmit -p tsconfig.typecheck.json
    o que foi rodado =  tsc --noEmit            ← sem -p, portanto contra tsconfig.json
    ```

And they both **purposely ask different questions**: `tsconfig.json` excludes `**/*.test.ts`,
`**/*.test.tsx` and `tests/**`; `tsconfig.typecheck.json` **reincludes** all of this — the exclusion
exists for the `next build` non-typecheck test, and the gate exists for typechecking. Rotate `tsc`
naked answers **build**'s question, not gate's, and calling it "typecheck passed"
states what was not measured.

The outcome was expensive: the royal gate disapproved **since always** (`exit 2`, a single `TS2589`), with
control in the parent commit by giving `exit 0`. Nobody had looked, because "typecheck passed" seemed
    resposta.

**Cite the command, not the name.** `pnpm typecheck exit=0` is verifiable; *"the typecheck passed"* is
a reminder of who typed something else. Read `package.json` before citing a gate — the
names lie by abbreviation, and this file already registers the same class in `test:unit`, which **does not
is** `tests/unit/`.

⚠️ **And delete the `.tsbuildinfo` before measuring.** Both tsconfig have `incremental: true`, and there are
`tsconfig.tsbuildinfo` **and** `tsconfig.typecheck.tsbuildinfo` on disk. With cache, `tsc` returns
the answer of a tree that perhaps no longer exists: **incremental transforms measurement into
memory**. In a scan of this session, 3 out of 5 worktrees had buildinfo.

    ### The part that is worth more than the rule

The discarded explanation was *"two type checkers disagree"* — and whoever discarded it named
why she was suspicious: **she made the TOOL seem inconsistent instead of making the
MEASUREMENT seems wrong.** Every hypothesis that exonerates those who measure deserves further examination, not the
less. It's the same class as the **changed ruler** in mode 16 — there were two **events** (commit against
push), here are two **commands** (`tsc` against `tsc -p <config>`) — and both times the
divergence seemed like a defect in the world and was a choice of instrument.
24. **Cost doesn't break anything — that's why it passes.** One more roundtrip per turn doesn't drop
test, no alert comes on and does not appear on any gate. It appears on the invoice weeks later and
no one links the account to the PR who created it. It is the defect class with the slowest return in this
house, and the only one that **gets worse with the success of the product**: the more conversations, the more expensive
the same carelessness.

The measured antidote, brought on 2026-09-03: **a stunt that EXPLODES if the expensive resource is
consulted.** In the direct provider path, where catalog consultation is unnecessary, the
database stuntman throws instead of responding — so the trip to the database turns **red**, and doesn't count
rising in silence.

    ```
    provedor direto  → dublê do banco LANÇA  → se alguém consultar, o teste quebra
    roteador         → dublê responde        → o caminho que PRECISA consultar segue medido
    ```

    Generalizando: when a path **shouldn't** touch an expensive resource — database, LLM, network, storage
—, it’s not enough to comment on that. **Inject a stunt that fails when touched.** It's the only way to
absence of a call becomes a saved property, instead of an intention written in a comment
that the next refactoring doesn't read.

This is the 6-bis pass looking the other way: there the question is *"the die goes through a door
without guard?"*; here is *"the call takes place at a door where it shouldn't?"*. The two prove themselves
in the same way — sabotaging and demanding red.

    ### The class is bigger than the case, and this house has already paid for two sisters

    | sister | shape | what it cost |
    |---|---|---|
    | unnecessary database consultation per shift | roundtrip more | the case above |
    | **extra LLM call per shift** | Likewise, **much higher cost per unit** | not measured here |
    | **audit line per cron round EMPTY** | more writing per minute | **95% of the audit log** on a real VPS, and ~51,840 lines/month on an installation that serves no one |

    The third one already has a gate, and its design is the template to copy:
    `tests/unit/cron-audita-so-quando-ha-efeito.test.ts` travels the **AST** of **every** route
    `app/api/v1/cron/` — **21** today — instead of a fixed list, then reach route that has not yet
    exists. And it measures **two** directions: *auditing when there was an effect* **and** *not stopping
    audit*. A gate that only prohibits writing would be satisfied by "never audit", which is the
    degenerate repair of pass 21.

    What unites the three: **no gate measures invoice.** The effect does not appear in testing, in lint, in
    like, in build — appears weeks later, in a place where no one is looking for a PR.
25. **COMPOUND allegation: separate before accepting or discarding entirely.** An allegation with two
    statements inside can have a false half and a true half, and the work is to **separate**.
    Portraying everything takes the good part with it; defending everything keeps the bad.

    Measured on 2026-09-03. The claim was: *"`pnpm typecheck` green and `next build` red, even
    file, same line — two checkers disagreeing"*.

    - **Failed:** there were no two checkers. The gate is `tsc --noEmit -p tsconfig.typecheck.json` and the
      that ran was `tsc --noEmit` (mode 23).
    - **Stay:** `next build` prints `✓ Compiled successfully` and only **then** runs
      `Running TypeScript`, and the error came out in the second step (mode 14).

    ### The cheap sign that tells you if there are two — use it before portraying

    > **List the atomic statements and see WHO each points the blame to. If they point to
    > different agents, it is almost never a single allegation.**

    Aqui: the fake half blamed the **tool** (it would be inconsistent); the real guilt
    **who stops reading early**. Different culprits, different allegations.

    And there is a bias that the signal disarms: the half that blames the tool is always the one most comfortable with.
    maintain, because it exonerates those who measured. She was the one who fell.
26. **The good outcome hides the method error — and it is the most dangerous case, because it does not leave
    red.** When the repair is right, no one goes back to look at how it was checked. O
    hit becomes an alibi for verification.

    Measured on 2026-09-03, and the report is from those who committed: a type error **within a data file
    test** was fixed, and the declared check was *"(empty = typecheck ok)"* — running `tsc`
    **naked**. But `tsconfig.json` **excludes** `**/*.test.ts` and `tests/**`. That green was
    **empty**: said nothing about the file that had just been fixed. **The repair was
    right, and it was the IC that proved this, not the measurement.**

    Compare with other errors from the same day: those that produced red were found within minutes,
    because red complains. This one stood until someone reopened the case **against himself**, without
    no symptoms calling for attention.

    **The question that disarms:** *what I rode would have turned RED if the repair had been
wrong?* If you can't respond with a control — a deliberate error that your probe
**see** —, you have an outcome, not a verification. And it applies to any probe, not just
    typecheck: `grep` which returns empty, test which passes, script which returns 0.

It is the exact brother of mode 7 (`grep` empty needs positive control), promoted from probe to
**method**: positive control is not a whim of `grep`, it is what separates measuring from remembering.

    ### The trigger, and it's a COMMAND — not "remember to ask"

The above rule has an honest flaw: whoever committed it only reopened the case because a detail of the
`tsconfig` arrived by chance. **The finding depended on luck, not on mechanism** — and rule triggered
by memory is the one that fails exactly on the tired day.

The mechanism exists, it is cheap, and it applies to every probe:

    > **Every probe that declares green can LIST what it looked at. Check that the file you
    > changed is on the list.**

Measured on 2026-09-03, and is the complete proof of the case of this pass:

    ```bash
    tsc --noEmit -p tsconfig.typecheck.json --listFilesOnly | grep -c 'tests/unit/branding-saida.test.ts'   # → 1
    tsc --noEmit -p tsconfig.json           --listFilesOnly | grep -c 'tests/unit/branding-saida.test.ts'   # → 0
    ```

**1** versus **0**, and that's the way that matters. Count the total on both sides as well.
works — gave 8,055 against 6,979 on the day — but **counting number gets old**: the tree
grows, the two numbers change, and the difference no longer means what it used to mean. THE
`grep -c <o seu arquivo>` responds **1 or 0** and will continue to respond 1 or 0 a year from now.

The green one was not about that file, and **the command says that without anyone needing it
suspect nothing**.

⚠️ **And prove it on THE REAL FILE, not on a synthetic one.** A deliberate error in a file
new proves that the mechanism exists; the listing about the file you **declared verified**
proves that your statement was empty. These are different questions, and only the second one closes the case
against you.

The recipe per tool:

    | probe | like asking "have you looked at my file?" |
    |---|---|
    | `tsc` | `--listFilesOnly` and `grep` your file |
    | `vitest` | `--reporter=verbose` (the output names the files) or `vitest related <fonte> --run` |
    | `eslint` | `--format=json` — the `filePath` of each entry is the list |
    | `grep` / own probe | the positive control of mode 7 |

The difference between this trigger and the rule: the rule asks you to **be suspicious**; the command responds
even when you **don't** suspect it. It's the same preference that `CLAUDE.md` already states elsewhere
context — *prefer command to statement, because command doesn't get old*. Here he doesn't either
depends on mood.
27. **Independent convergence is worth MORE when it differs by an explained constant.** Two measurements
of the same phenomenon that match **exactly** are weaker evidence than two that differ by
a constant and explainable offset — because the identical number also comes from someone having **copied the
method** without thinking.

Measured on 2026-09-03, on the #507 blocker. Two people measured the length of the URL, each with
your fixture:

    ```
              medição A    medição B
    ids=100     4.753 B      4.760 B
    ids=200     8.653 B      8.660 B     ← acima de 8.192 nas duas
    ```

**Seven bytes difference in the two lines.** What closes the argument is not "above 8,192"
coincident — is the offset being **constant**: a divergence of *mechanism* would scale with the
number of ids; this doesn't scale. Therefore, it is a different **fixed** part (the search term, the uuid of the
organization), and the two measurements describe the same phenomenon along independent paths.

The practical reading, when receiving a third-party measurement that confirms yours:

    | what do you see | what does it mean |
    |---|---|
    | **identical** number | it could be confirmation — or the same script run twice. Ask which fixture the other person used |
    | **constant** offset, explainable by the fixed part | **the strongest evidence**: two paths, one phenomenon |
    | divergence that **scales** with the parameter | different mechanisms. One of the two is measuring something else — go back to the ruler pass |

    It is the complement of the *discordant measurements* mode: not all differences are errors, and not all equality
    It's confirmation.
28. **When auditing your own audit, measure the lens — and put positive control on the probe that
    measures.** A high survival rate (18 out of 20 in a batch) can mean good findings **or**
    loose lens, and the two readings are indistinguishable without measuring.

    The cheap test: **count how many findings came with PLAYBACK (command run + output) versus
    how many came just from code reading.** If the majority were reading, the lens passed too close.

    ⚠️ **And the probe that classifies needs positive control, just like any other.** Measured in
    same day: automatic classification marked a finding as "zero signs of execution", and when reading
    the text was **one of the best measured of the lot** — he ran both versions of the function with the
    The same stuntman applied the exact expression of the route and showed before/after. The regex was looking for
    `exit=` and `Tests N`; the author wrote `[catalogo 503]` and `=> linha final:`. **The blind woman was
    probe, not the find** — mode 7 appearing inside the instrument it audits.

    And report the **margin**, not just the score. In a vote of 3 lenses with a cut of 2 refutations,
    count how many survivors had **one** rebuttal: those are the ones who scraped by, and the number
    of them says more about the rigor than the total. In the measured batch: 60 votes, 12 refuted, 2 found
    fell (4 votes) — leaving 8 refutations spread among 18 survivors.

    Finally, the denominator matters: **auditing code that no one has reviewed does not produce the same rate as
    audit already reviewed code**. A batch of 13 PRs from various authors and a batch of 3 PRs that the
    author himself has already reviewed adversarially are not comparable, and the difference between 90% and 17% of
    survival can be entirely that.
29. **Number derived from a CUT means nothing without the declared cut.** Two rates of the same
    type of measurement, produced by **different decision thresholds**, are not comparable — and the
    comparison seems legitimate because they are both "percentage of survivors".

    Measured on 2026-09-03, and was the **third** appearance of the implied ruler on the same day, for a
    new path:

    | # | what differed | the hidden ruler |
    |---|---|---|
    | 1 | 89 seconds × 3 minutes | **event**: committer date × push time |
    | 2 | typecheck verde × CI vermelho | **comando**: `tsc` × `tsc -p <config>` |
    | 3 | 90% × 25% survival | **threshold**: 1 refutation kills × 2 refutations kills |

None of the three were in bad faith, and that's what makes them dangerous: in all of them, two numbers of the same
*type* of measurement, produced by different criteria, compared as if they were the same
    grandeza.

In case 3, the batch of 20 finds gave **18 survivors** under "2 refutations kill" and **~10** under
"1 refutation kills" — 90% against 50%, from the same data. The difference that seemed to be in **rigor** was
**cut**.

⚠️ **And the text of the prompt disagreed with the code**: it said *"when in doubt, refute"* while the
code implemented `refutaram < 2`, which is the opposite. Prose and mechanism diverging within the
instrument itself — the same defect that this document pursues in the product code.

**When choosing the threshold, ask the cost of each error, not which one is "correct":**

    - **1 rebuttal kills** — conservative. Mata is a good find, and the cost is a defect that remains alive.
    - **2 rebuttals kill** — permissive. Let a weak find pass by, and the cost is **time
people**, which is a scarce resource.

In an **already merged** batch, the asymmetry is clear: a weak finding that passes becomes someone investigating
what doesn't exist. **Use 1.** And state the threshold next to the rate, always.

    ### The gate that stops this from coming back — and it's three lines long

The problem is not choosing the wrong threshold; It's the threshold **living in two places**. While the
criterion is in **prose** in the prompt and in **arithmetic** in the aggregator, the two diverge **without
symptom**: no test fails, no red appears, and the only way to find out is for someone
comparing rates of two harnesses by chance — which is exactly what happened.

**The rule: the prompt and the aggregator read the threshold from the SAME place.**

    ```js
    /** FONTE ÚNICA — o prompt e o agregador leem daqui. */
    const REFUTACOES_QUE_MATAM = 1

    // no prompt da lente:
    `${REFUTACOES_QUE_MATAM === 1
        ? 'Basta a SUA refutação para o achado cair — nenhuma outra lente precisa
           concordar com você, então pese o voto sabendo disso.'
        : `São precisas ${REFUTACOES_QUE_MATAM} refutações para o achado cair.`}`

    // no agregador:
    sobrevive: refutaram < REFUTACOES_QUE_MATAM

    // e no log final, para a taxa nunca sair sem o corte ao lado:
    log(`${n} sobreviveram (limiar: ${REFUTACOES_QUE_MATAM} refutação basta para matar)`)
    ```

Note the good side effect: with the constant at **1**, the prompt starts to **warn the reviewer** of
that his vote alone decides — information that changes how he weighs the decision, and that the version
previously hid from him.

This goes for any harness with a vote: adversarial review, panel of judges, any
aggregation by cutting. **The criterion that you live in two places is a criterion that will differ.**
30. **Good probe stored, bad probe when deciding.** The improvised instrument appears
precisely at the moment of decision — and that is where it costs the most.

Two cases measured on the same day, both by those who had the right probe available:

    - A rating of 20 finds by `grep` of `exit=` and `Tests N` marked as "no execution"
**the best measured find of the lot**, which wrote `[catalogo 503]` and `=> linha final:`.
      Custo: wasted time and a wrong conclusion about the audit itself.
    - An improvised `jq` for the final decision to release a PR **added only the checks
present** — and "absent" became "green" by default. The PR was almost released with one of the five
mandatory **without having started**. The good tool existed and was stored on a monitor that
it was about lack of purpose.

The second is worse, and the difference tells you where to look: **classifying wrong takes time; decide wrong
delivery**. The rush to complete is exactly when the shortcut comes into play.

The rule: **the probe that decides is the one that most needs positive control** — and if you already have one
good probe for that question, use it, even if it seems exaggerated to "just check one thing".

    ### The cheapest case in the same family: the LABEL read as STATE

A probe that **groups** states for display convenience turns label inaccuracy into
reporting inaccuracy. Measured on the same day: a monitor printed **"rotating"** to `QUEUED`,
`PENDING` and `IN_PROGRESS` together, and the report came out as *"already left the queue for execution"* when
the raw data said `QUEUED` — still in the queue.

Nothing practical has changed here (they both mean "wait"), which is why the case is good for
    aprender: **the error goes unnoticed precisely when it costs nothing**, and the habit it
form is what costs later.

The same vice appeared in my report, in another way: I had been reporting `4/5` without saying
**which** was missing nor **in which state** — an aggregate that hides the difference between "failed",
"it's running" and "it hasn't even started", which are three different decisions.

**The rule: when reporting gate status, print one per line with the raw value.** And if aggregated,
Tell us what was left out:

    ```bash
    # ruim: esconde qual e em que estado
    ... | jq '[.[] | select(.state=="SUCCESS")] | length'

    # bom: a contagem VEM com o resto nomeado
    ... | jq '{verdes: [...|select(.state=="SUCCESS")]|length,
               faltando: [...|select(.state!="SUCCESS")|"\(.name)=\(.state)"]}'
    ```

⚠️ **AND "ABSENT" in `gh pr checks` has TWO opposite causes.** A mandatory check may not
appear because (a) the workflow was never triggered — and then someone needs to act — or because (b)
it is **running now** and the *façade check* (the job that adds the children, like `e2e` and
`imagens-ok`) only reports at the end. Measured on 2026-09-04: `gh pr checks` said `e2e=AUSENTE` in a PR
whose `actions/runs` showed `e2e: in_progress`.

The two causes call for opposite things — releasing/re-firing versus just waiting — so **a
list of checks is not enough: confirm by run**.

    ```bash
    SHA=$(gh pr view <n> --json headRefOid --jq .headRefOid)
    gh api "repos/{owner}/{repo}/actions/runs?head_sha=$SHA&per_page=20" \
      --jq '.workflow_runs[] | "\(.name): \(.status)/\(.conclusion // "-")"'
    ```

This is the third time that `gh pr checks` cheats in this doctrine — in modes 17 and 18 showing the run
**old man**, here hiding the run **in progress**. The rule that comes out of the three: **`gh pr checks` works
to see what you have already completed; To find out what's going on, go to `actions/runs` on
    `head_sha`.**
31. **`exit 1` with an EMPTY FOOTER is not a failure — it is "nothing ran".** And in the case of sabotage, this
confusion is fatal, because red is exactly the result you **expect**: you read "the
guard took it" when what happened was the command didn't measure anything.

Measured on 2026-09-03. A probe passed two test paths via unquoted variable — and **o
shell here is `zsh`, which does not word-split `$VAR`**. vitest received a single argument
non-existent, replied `No test files found` and **1** came out. The **top five** results of
    sabotagem daquele PR vieram assim, e quase foram lidos como acerto.

What is reported is the **footer**: `Test Files … | Tests …` missing or zero. `exit 1` alone is
ambiguous between three things — failed, couldn't find file, couldn't load — and the three
require opposite reactions.

    ```bash
    pnpm test:unit <alvo> > /tmp/s.log 2>&1; echo "exit=$?"
    grep -aE "Test Files|Tests " /tmp/s.log | tail -2   # VAZIO aqui = não mediu, não "reprovou"
    ```

**The rule: every sabotage declares, in addition to the exit code, how many cases were run.** Forecast of
*"1 red of 12"* is verifiable; prediction of *"it will give an error"* is satisfied by a command
    quebrado. E no `zsh`, prefira **argumentos literais** ou `bash -c` — `${=VAR}` existe, mas
remembering him is the kind of thing that fails on a tired day.
32. **Saturation produces MASS false red, and mass is the signal.** One round of `test:unit`
disapproved **19 files and 39 cases** — *none* of them touched by PR, all with
`Test timed out in 15000ms` — while a `test:shell` ran in parallel. Serialized and alone:
    **639/639 verde, zero timeouts**.

The signature that distinguishes it from a real defect, and it is cheap to read:

    | sign | saturation | defect |
    |---|---|---|
    | quantity | dozens of files at once | few, concentrated |
    | message | `Test timed out` / `Hook timed out` | named assertion |
    | relationship with diff | files that PR **does not touch** | PR archives |
    | isolated reproduction | **green** | red again |

**Never report measured count under competition.** Run `uptime`, serialize, and say in measurement
that serialized — a number collected on a saturated machine is neither conservative nor optimistic: it is another
number, from another question.

    ### The same disease in the CI: the NEIGHBOR's red

On the local machine, saturation becomes a timeout; in the runner it becomes **port occupied**. Measured in
2026-09-04, in a rejected `e2e`:

    ```
    failed to bind host port for 0.0.0.0:54324 … address already in use
    Error: failed to start containers
    ```

The environment **did not go up** — no spec actually ran — and the job appears as `failure` equal to
a broken assertion. With the queue full (23 runs lined up at that moment, all coming from
merges on the same day), two jobs compete for the same fixed port on the local stack.

**How to distinguish it from a defect, and it's cheap:** look in the log for the phase in which it died. If the failure
appears **before** any spec name — in "Up Supabase local", in `docker`, in bind
door —, no assertion was evaluated and the red is not from PR.

    ```bash
    gh run view --job <id> --log-failed | grep -aE "address already in use|failed to start containers"
    ```

⚠️ **And here `gh run rerun` is correct**, unlike mode 18: there the problem was the old SHA and
re-run reproduced the wrong base; here the SHA is right and what failed was the environment. **Re-run
against environment failure is correct; against staleness is theater.** The question that separates the two:
*what has changed since the failure — the code or the machine?*
33. **The merge preview is a DISPOSABLE tree — committing to it silently loses work.** The pass
3 order the preview (`git merge-tree` or a worktree with `main` merged) to run the
gates. This tree exists to **measure**, not to store.

Measured on 2026-09-04, and the outcome was public: I wrote the release fragment and fixed a
privacy gate **within the preview**, I gave the verdict in the contributor's PR saying that the
two were done, and I merged his PR with GitHub. The preview was never pushed. The fix
he entered; **the two artifacts I promised, no** — and the statement was written in his PR
for hours.

    ```
    .changes/<o fragmento>                 → não existe na main
    <a constante do gate estendido>        → 0 ocorrências na main
    ```

**There is no symptom.** No conflict, no red, no nothing: the contributor's PR merge is
legitimate and complete — except that *his* work was in another tree, which no one asked for
nobody.

The rule: **your work is born in a real branch — from `origin/main`, or the branch itself
branch of the PR when it allows editing by maintainers (pass 8) —, never in the preview.** If you
already wrote in the preview, `cherry-pick` for a real branch **before** merging the PR that the
originated — after the merge, the preview becomes an orphan tree that only you know exists, and the
worktree can be swept by any cleanup.

And there's the check that closes, which costs one command per pledged artifact:

    ```bash
    # depois de mergear, confira na main o que você DISSE que fez
    git show origin/main:<caminho do artefato> >/dev/null 2>&1 && echo ok || echo "NÃO CHEGOU"
    ```

It was the **second** time in the same day that an artifact was left behind in a merge — the first was
a guard pushed 89 seconds later (mode 16). Both have the same form: **merge delivers
what was in the PR, and nothing else**; everything you promised and didn't put in there needs a
own path, and a conference afterwards.

**And there is a distinction that changes the fix**, pointed out by those who reviewed this mode. The three
occurrences have the same form, but the *place* where the work got stuck is different in kind:

    | where the work was | why was lost | what fixes |
    |---|---|---|
    | branch pushed, PR from another | no one **looked** | a reminder: check after the merge |
    | local commit, not pushed | no one **pulled** | a command: `git show origin/main:` |
    | **preview tree** | the tree **exists to be destroyed** | don't commit there, ever |

    The first two are accidents of attention. The third is not: the preview is **disposable for
    construction**. Work committed to it does not run the risk of being lost — it **is already born lost**,
    and no conference discipline corrects this, because the conference happens after the
    tree has fulfilled its function, which is to disappear. It's the difference between forgetting the key on top of the
    table and leave it in the trash bag: the second case doesn't ask for a better memory, it asks not to put it.

34. **object error: measuring with perfect precision the wrong thing.** **Symptom:** a severe alarm, sustained by a correct measurement. The command ran, the output is real, the
    reasoning closes — and the conclusion is false, because the object measured was not the object in effect.

    The case that generated this mode almost became a report that the release would not come out: the guard that
    authorizes the cut had no round for the commit that removed the fragments. True — and irrelevant.
    That commit was from **within PR**; whoever is at `main` is the **merge**, and the guard rotates at the merge.

    The mode is treacherous because it **imitates rigor**. He who measures carefully feels that he is being careful, and the
    All care applies to the execution of the measurement, none to the choice of what to measure. Measure again, with more
    whim, it doesn't come out of the hole: it returns the same wrong answer with more decimal places.

    The question that comes out, and it comes **before** the command:

    > **What object does this rule run on?** Commit or merge? The branch or the preview? The file in
    > disk or `origin/main`? The function or the *call site*?

    And the corollary, which is the find within the find: the same guard had a second failure mode that only
    appeared when the right object was named. In a *merge commit*, the visible author is **who clicked**; the
    subscriber of the work is the **second parent** (`HEAD^2`). A guard that read the merge author would refuse
    the release itself — and would pass every test that wasn't a bot-signed merge. It's not a gate
    that is born red (mode 21): it is worse, **it is born green and only red in production**.

35. **the newly created tree does not have `node_modules`, and the gate lies both ways.** `git worktree add` copies what is versioned, and `node_modules` is not. In a new tree:

    | command | what returns | what it looks like |
    |---|---|---|
    | `npx tsc --noEmit -p tsconfig.json` | **exit=0, 0 erros** — tendo carregado **9 arquivos** | sucesso |
    | `npx vitest run <arquivo>` | download another version from the network, does not resolve `vitest/config`, **exit=1 without footer** | red test |

The two outputs cheat in **opposite** directions, and the first one is the worst: it returns the number
**optimistic**, which no one questions. A `typecheck` that has passed is the last thing anyone re-reads.

The mechanical trigger, which costs one command:

    ```bash
    npx tsc --noEmit -p tsconfig.json --listFilesOnly | wc -l   # milhares = mediu; dezenas = não mediu
    ```

For conferences that do not depend on types — key duplication, the regex of a gate, block order —
**reproduce the rule with `python3`/`grep` in the tree itself and validate with positive control.** Exits in
seconds, versus the gigabyte of a `pnpm install` that you won't reuse.

36. **the hook refuses the commit, and the next `push` publishes the wrong SHA silently.** A `git commit` blocked by a governance hook does not interrupt the block: the `push` on the next line runs,
publishes **the HEAD that already existed**, and returns success. The echo you wrote (`echo "salva: ✓"`) comes out
equal to the right path.

This is how three branches were born pointing to `main`'s commit, with the entire work just in the
disk of a disposable tree — mode 33 and mode 36 adding together.

Two defenses, and the second is the one that catches:

    ```bash
    DESKCOMM_GOV_MIGRATION_EDIT=1 git commit ...        # a variável que o hook exige
    git log --oneline -1 && git diff --stat origin/main..HEAD   # o commit EXISTE e tem o tamanho certo?
    ```

It's the same family as [block that edits and commits]: **a block where one step fails and the next
"succeeds" produces a true statement about the wrong thing.** Never let success echo
depends only on whether the last command returned zero.

37. **parallel extracts all choose the same migration number.** Three slices of the same giant PR, running at the same time. Each one reads `ls supabase/migrations/`, sees that
the last one is `0207`, and chooses `0208`. Two even choose the **same timestamp**.

Alone, each one is right — and that's what makes mode invisible: no single review sticks.
The collision only exists in the set, and the set is not reviewed by anyone.

And the free number **cannot be found on `main`**: it can be found on open **PRs**, which have already been reserved
the following without having merged them.

    ```bash
    # A população da pergunta, inteira: main do produto + TODO PR aberto (inclusive
    # de fork). O script declara o que mediu e o que não mediu, e sai 1 em colisão.
    pnpm checar:colisao-de-migration
    ```

If reading is manual, three things are mandatory, and each one corrects one
measured cropping that lied: list of PRs needs `--limit 1000` (the default
of gh is **30** and he cuts silently — on 09/19/2026 there were 30 out of 35, and the recipe
via 12 of the 20 PRs with migration); the list of files has to come from git on the
head fetched (`git diff --name-only --diff-filter=A <base>...refs/tri/N -- supabase/migrations`),
and not from `gh pr view --json files`, which cuts **100** files per PR (the
#1180 had 223, and 8 new migrations were outside the top 100); and NNNN
exits with the canonical name anchor, `^[0-9]{14}_([0-9]{4})_`, applied to the NAME
without the folder — `_0[0-9]{3}_` without anchor gets the slug number. The variable of
repository is not `origin/main`: it is the remote one that points to
`melgarafael/DeskcommCRM`, with any name (#1273).

**At the time of ALLOCATING, the `checar` is not enough:** it measures the file that the PR ALREADY
added and, without new migration, responds `OK — nenhuma migration acrescentada`
no number at all. The ceiling is the main thing in flight, in both universes (NNNN and
timestamp)**, and what is in flight is listed like this (CURRENT heads of open ones;
a line `NNNN timestamp #PR`, and `NAO MEDIDO #N` when the head didn't come):

    ```bash
    abertos=$(mktemp)
    gh pr list --repo melgarafael/DeskcommCRM --state open --limit 1000 --json number --jq '.[].number' > "$abertos"
    git fetch -q --force origin $(sed 's#.*#pull/&/head:refs/tri/&#' "$abertos")
    while read -r n; do
      if a=$(git diff --name-only --diff-filter=A origin/main...refs/tri/$n -- supabase/migrations 2>/dev/null); then
        printf '%s\n' "$a" | sed 's#.*/##' | sed -nE "s|^([0-9]{14})_([0-9]{4})_.*|\2 \1 #$n|p"
      else
        echo "NAO MEDIDO #$n (a cabeça não veio no fetch)"
      fi
    done < "$abertos" | sort
    rm -f "$abertos"
    ```

Biggest NNNN: `sort -n | tail -1` on this output and on the main one; largest timestamp:
`sort -k2`. Next is the BIGGEST +1 in both (measured on 9/27/2026 with 16 open:
runs the same in zsh and bash).

**And renumbering is three files, not one.** The name of `.sql`, the label `-- ---- … (migration NNNN) ----`
in the `baseline.sql` appendix, and the `MANIFEST.md` line. In MANIFEST the number is **pasted to the slug**
(`0208_juntar_contatos_duplicados`), so a `sed` per single word doesn't reach it — and the
`grep -c 0208` next returns `1` because of some other occurrence, **confirming a fix
that didn't happen**. Check by line content, not count.

38. **Two PRs change the SAME line, git reports conflict, and both sides are wrong.** The pass
3-bis covers the case of **zero** overlap that collides in an inventory. This is the opposite and is more
easy to get wrong, because it seems like a common conflict to resolve.

Measured on 09/06/2026. #597 **removed** a wrong validation in `leads/import/route.ts`
(`if (!pipelineId || !stageId)` — the front never sends `stage_id`, so the route returned 422 in
100% of imports). The #600, an i18n scan output from the same `main`, **involved this
same wrong line in `t()`**.

    ```
    <<<<<<< HEAD                        (o conserto)
      if (!pipelineId) {
        return fail("validation_failed", "Escolha o funil de destino.", 422, …
    =======                             (a tradução)
      if (!pipelineId || !stageId) {
        return fail("validation_failed", t("Escolha o funil e a etapa de destino."), 422, …
    >>>>>>> triagem/600-espanhol
    ```

Taking the #600 side returns the bug; taking the one from #597 loses the translation. **The resolution is the logic of
one with the intention of the other** — and the new phrases enter the dictionary, if not the coverage of
language regresses in silence, without any gate to accuse.

Measure the previews **against each other** before merging the first one, not just against `main`:

    ```bash
    git merge-tree --write-tree <pr-a> <pr-b> > /tmp/mt.log 2>&1
    grep -c CONFLICT /tmp/mt.log
    ```

And write why **in the file itself**: whoever opens that section later will not have both PRs
in the head, and the resolution seems arbitrary without reason alongside it.

39. **The most comfortable statement in your report is the one that deserves the probe.** Pass 7 requires testing
suspicion before becoming a requirement. This is the same argument turned inward: test the
**convenience** before turning to conclusion.

Two shapes measured in the same round, both in well-done agent reports:
*"regression risk in pt-BR: null by construction"* (it was null in 201 of the 202 files), and
*"that exit=1 was ambient noise, it doesn't count"* — a contrary measurement discarded by
hypothesis. Both would do without the skeptic; Neither was dishonest.

In practice: re-read your own verdict looking for the phrases that **close** an investigation
instead of opening it, and re-measure these.

40. **The background notification brings the exit of `echo`, and it inverts the sign precisely at the
    sabotagem.** `nohup pnpm test:db … > /tmp/log 2>&1; echo "exit=$?"` rodado em background faz o
harness announce **"completed (exit code 0)"** with the red suite: the code reported is that of
`echo`, the last command on the line. Measured on 2026-09-07 — the notification said exit 0 and the footer
    do log dizia `Tests 1 failed | 13 passed`.

Failure mode 2 (`cmd | tail` masks exit) is the brother of this one, but the consequence here is
worse, and that's why it deserves its own number: in a **sabotage**, the expected result is the
red. "exit 0" does not read as "passed", it reads as *"the sabotage did not reach the mechanism"* —
in other words, like *"my test is weak"*. The inverted sign corrupts exactly the evidence that exists
to distrust green, and the natural outcome is to rewrite a test that was correct.

In practice: the exit code of a background notification is never a verdict. Read the footer
(`Test Files` / `Tests`), which is the authority. If you want the real exit, it has to be the LAST
line instruction — or write it: `cmd > log 2>&1; echo $? > /tmp/rc`.

41. **The invariant that fails may have been born in the SAME PR as the mechanism it monitors.** Before
of a red invariant, the reflex question is "is the code wrong or is the test wrong?"
poorly written?" — and she skips a previous question, which is mechanical and costs two commands:
**was this law already in `main`?**

    ```bash
    git cat-file -e origin/main:<arquivo-do-teste>   # a lei é vigente ou proposta?
    git grep -n "<símbolo da guarda>" origin/main     # e o mecanismo que ela vigia?
    ```

Measured at PR #613: the invariant required that conversation collision ABORTS contact merging, and
both he and the guard who attended him were born in the same PR commit, they were never in the
`main`. On the other side, the partial merger was already a published contract — function, route, hook, dialogue —
locked by spec in mandatory check `e2e`. It wasn't a "code against testing": it was a proposed law
against current law**, and the proposal loses. Treated as an established invariant, red
pushes to fix the code — which would have broken the dominant path of an already
    publicado.

The corollary, which is what separates this from "erasing the uncomfortable test": guard concern does not
goes out with it. Measure it, and if it survives the measurement, turn it into an assertion **at least
production reading path** — never by a handwritten `select` equivalent, which
it would remain green if the filter disappeared from the code.

42. **The release PR merges with MERGE COMMIT, never with squash — and the tag is checked later.**
Measured on 2026-09-07: I merged "Release 1.17.0" with `--squash`, out of habit, and the cut failed:

    ```
    ::error::Este commit apagou 12 fragmento(s) de .changes/ mas não foi assinado
             pelo App da release (assinante: deskcommcrm-release[bot]).
    ::error::A tag v1.17.0 NÃO foi criada.
    ```

The guard reads the author of `HEAD^2` — the second parent, which in a merge commit is the tip of the branch.
release signed by the App. **Squash has no second father**, so whoever responds becomes
who merged. `release.yml` already said this in a comment, and I merged it without reading it.

The outcome is the worst possible because it is SILENT for those who operate: `main` gets the
CHANGELOG announcing the version, fragments consumed and **no tags**. The text states
that the version came out; the registry has nothing. Those on the "latest version" don't receive it.

In practice, and in this order:

    ```bash
    gh pr merge <n> --merge                       # NUNCA --squash no PR de release
    git ls-remote --tags origin | grep vX.Y.Z     # a tag existe?
    ```

If the cut failed, the fix is to reverse the merge (the fragments go back to `.changes/`),
run the release workflow again and merge the new PR with merge commit. And check out the
SIGNATURE before merging, which costs one command: `git log -1 --format='%an' origin/release/X.Y.Z`.

43. **"Failed N times" is not a rate — divide by the number of EXECUTIONS before reporting.**
I started treating part 3 of e2e as fragile and even wrote "3 out of 5 executions failed",
building on top of that a structural hypothesis (the `trace`-on block running first against a
cold server) and almost messing with the partition because of it. The measurement in the last 30 runs:

    | parte | falhas | sucessos |
    |---|---|---|
    | 1 | 2 | 27 |
    | 2 | 8 (+2 canceladas) | 19 |
    | 3 | **1** | **15** |

Part 3 was the MOST stable of the three. I had been adding up the flaws I saw without dividing them into
executions that I didn’t see — and the 8 in part 2, which I hadn’t counted, were the defects of
real product.

Bias has its own name here: you LOOK at the job that failed, and never look at the ones that failed.
passed. The sample that reaches your eyes is biased by construction. Before proposing
repair for "what keeps breaking", tell both sides:

    ```bash
    for p in 1 2 3; do printf "parte %s: " $p
      gh run list --workflow=e2e.yml --limit 30 --json databaseId --jq '.[].databaseId' \
      | while read r; do gh run view $r --json jobs \
          --jq ".jobs[] | select(.name|test(\"parte \\\\($p\\\\)\")) | .conclusion" 2>/dev/null; done \
      | sort | uniq -c | tr '\n' ' '; echo; done
    ```

44. **You committed the SABOTAGE, and the commit body states the restoration that did not go in.**
The "sabotage, commit red, restore" cycle ends in a restore that lives **on the disk**.
If the next `git commit --only <paths>` does not include those paths, the one that goes to the remote is the
sabotaged state — with the repair on the side, correct and inert.

Measured on 09/11/2026, in the reconciliation of PR #643: the `patchedDependencies` of `package.json`
was published deleted, and the file at `patches/` remained versioned and correct, with no one to
apply it. The body of that commit said, verbatim, *"predicted 1 red, observed 1
    failed | 3 passed. **Restaurado: 4 passed.**"*

Two things that make this the worst variant in the family (memory
`feedback_sabotar_antes_de_commitar`):

    - **The commit message lies truthfully.** It describes what you DID ON THE DISK; the
commit is what you PUBLISHED. This is the only error on which the two differ, and days later
you read your own body as if it were state evidence. It is not.
    - **The symptom arrives disguised as a difference in environment.** It passes on your machine (the disk has the
restoration) and fails in CI (the commit does not have it). The first explanation that is written is
"CI's pnpm doesn't apply the patch" — and then you spend half an hour tracking down the import chain
for a symptom whose cause is yours.

**The probe, and it comes BEFORE any environment hypothesis:**

    ```bash
    git diff HEAD --stat                       # o disco diverge do que eu publiquei?
    git show HEAD:<arquivo> | diff - <arquivo> # e diverge exatamente onde o gate lê?
    ```

If there is a discrepancy in any file that the gate reads, the explanation ends there. And to
    sabotar: `git status --porcelain` after restoring **and** `git diff --cached` before
commit — `--only` does not protect against forgetting a path.

45. **`git checkout <pr> -- <arquivo>` reverts newer work, and context diff hides
this.** A PR that waited has a branch from before. Get the entire file from it to extract one
correction of two lines brings with it the absence of everything that entered afterwards.

Measured on 9/11/2026 when extracting crontab fix from PR #683:

    ```
    $ git checkout pr683 -- hostgator-setup-kit/_common.sh
    $ git diff --stat origin/main -- hostgator-setup-kit/_common.sh
     1 file changed, 11 insertions(+), 41 deletions(-)
                                        ^^^^^^^^^^^^^^ 41 linhas da main iam embora
    ```

**The control is `--stat`, and it is mandatory after every `checkout <ref> -- <path>`.**
If the number of deletions is greater than the size of the fix you wanted, restore and apply
by hand. Telling this to the contributor is not a criticism of him: it is the normal cost of a PR that waited, and
the wait was ours.

46. **PR that mixes P0 fix and owner decision — extract the fix, keep the PR open.**
A PR with four things inside, three fixes and a choice of visual identity, has no
single outcome. Holding everything until the decision comes leaves an installation P0 in the queue behind a
matter of taste; merging everything decides what the product will look like without the owner.

The outcome is **two**: the fix comes out in its own PR, today, with the commit authored by him
(pass 8); the original PR is left open with a decision document, and the contributor receives the
explanation of why his work was broken — including the phrase that matters: *"I'm not
refusing; It's not me who decides this"*.

Open because the pending decision is the fate of what's left (owner's decision on 09/16/2026,
pass 12-ter). When the owner decides and what is left is discarded, the PR closes, saying what
entered, with the link, and why the rest doesn't enter.

47. **CI is a shared and saturable resource, and you are the one who saturates.** Open six PRs of
reconciliation in twenty minutes put **41 executions in the queue** of the account on 09/11/2026, with 8 in
flight — and the first victim was the version cut itself, which remained `queued` for more than a
hour behind the PRs checks he was going to publish.

It's the `feedback_saturacao_sem_perguntar_quem_satura` applied to the CI instead of the local machine.

**⚠️ The obvious probe lies, and lies downwards.** `gh run list --limit 20 | select(queued)`
returned **17** at the same time the API said 41: `--limit` cuts the list BEFORE the
filter, so the number that comes out is at most the limit. And the
`feedback_ausencia_afirmada_a_partir_de_lista_truncada` — to COUNT, ask the counter:

    ```bash
    gh api "repos/<owner>/<repo>/actions/runs?status=queued"      --jq .total_count
    gh api "repos/<owner>/<repo>/actions/runs?status=in_progress" --jq .total_count
    ```

The rule of thumb: **before opening the next PR, count on `total_count`.** Above ~15 in
queue, finish what's in flight before piling more. And the version cut goes **before** the
next batch, never after — he is the one who delivers, and the others just prepare.

48. **The monitor status probe matches the wrong name and declares green.** A filter
`test("^(verify|invariants|e2e|build-and-size|imagens-ok)$")` looks like the exact list of five
mandatory checks. It **doesn't match almost anything that exists**, and the name of the jobs is the reason —
measured on 09/11/2026 with `gh pr checks <N> --json name,bucket`:

    | what `branch protection` demands | what appears in `gh pr checks` |
    |---|---|
    | `e2e` | `e2e-parte (1)`, `e2e-parte (2)`, `e2e-parte (3)` — with space and parentheses |
    | `imagens-ok` | `imagem-do-app-sobe` and three `build-and-push (…, Dockerfile…, …)` |
    | `verify`, `invariants`, `build-and-size` | iguais |

The required contexts are **aggregators**, and only appear when the parties close. A filter
exact equality over these five names caught **three** checks out of seventeen, and a monitor
announced `#707 VERDE` with two of the three parts of e2e still running.

It is failure mode 7 (positive control) applied to name filter: **a probe that does not find
the job is indistinguishable from a past job.** Don't list names — ask for status:

    ```bash
    gh pr checks <N> --json name,bucket --jq '
      [.[]|select(.bucket!="skipping")]
      | if   (any(.bucket=="fail"))    then "VERMELHO"
        elif (any(.bucket=="pending")) then "AINDA RODANDO"
        else "VERDE" end'
    ```

The corrected probe picked up, in the first cycle, a red `e2e-parte (1)` that the previous one had
    declarado verde.

49. **The value of the fixture contains the word the assertion is looking for.** An email seeded as
    `convite.pendente.<uuid>@deskcomm.test` fez `row.getByText("Pendente")` casar **duas** coisas na
same line — the email cell and the status badge —, and Playwright failed due to strict mode.

The defect is not in the assertion or in the screen: it is in the **fixture**, which embeds the vocabulary that the
test uses to assert. It's [[feedback_mesmo_texto_significados_opostos]]'s family with the
exchanged roles — here the same text is an accident of the data, not of the product.

    Conserto: `{ exact: true }` (the stamp says exactly the word; the address does not), **with the reason
written on the line** — because whoever reads `getByText("Pendente")` in a month's time has no way
guess that the cause lives at the address sown thirty lines above.

50. **The `origin` is from the repository, not the worktree — and changing it breaks all sessions.**
A `git push` failed with `fatal: repository 'https://github.com/alguem/DeskcommCRM.git/' not
    found`: the remote had been pointed to the documentation's **example address**.

`[remote "origin"]` lives in `.git/config` of the MAIN repository, and worktree has no config
remote. A `set-url` in one session breaks `fetch` and `push` from **all others** to the
same time — including those who did nothing — and the error reads as a credential problem.

It is the brother of the shared stash: the worktree isolates the TREE, not the CONFIGURATION.

**The probe, before touching the token or `gh auth`:** `git remote get-url origin`. And, before
restore, PROVE which is right instead of rebuilding from memory:

    ```bash
    curl -s -o /dev/null -w "%{http_code}\n" https://github.com/<candidata>/<repo>
    gh repo view --json nameWithOwner --jq .nameWithOwner
    ```

51. **Next puts a `role="alert"` on every page, and it beats yours.**
    `<div role="alert" aria-live="assertive" id="__next-route-announcer__">`, vazio, existe em
ANY route. An `getByRole("alert")` matches the two and fails by strict mode — with its
visible and correct alert on the screen, which makes the red look like a product defect.

Ask for the element (`p[role="alert"]`), not just the paper. Same family as mode 49: the target
ambiguous is not the fault of the assertion or the screen, it is a third party that no one wrote.

52. **The "failed" mechanism may only need one more round — probe the function before accusing it.**
A PR invariant #657 failed with the enrollment stopped at `active`, and the hypothesis —
the author's and mine — was that `fn_claim_due_followup_enrollments` was failing. The hypothesis
was good: the engine **swallows claim failure**, and his comment says that `claimed: 0` is
indistinguishable from "nothing won". But she was wrong.

    ```
    SONDA-CLAIM-OK  {"n":1}                        ← a função reclamava normalmente
    SONDA-TICK      {"claimed":1,"advanced":1}     ← e o tick avançou
    SONDA-POS       {"status":"active","current_node_id":"end"}
    ```

The engine advances **one node per round**: the first tick took the enrollment to the final node, the
second is that it executes it. The test had just one tick.

**The Rule:** When a documented silent engine is the suspect, call it **direct**,
isolated, before writing a diagnostic line. Three `console.log` in an invariant test
they cost a round of `test:db` and exchange a theory for a number. His silence makes the
Too easy an accusation — and that's exactly why she needs proof.

53. **`git diff --diff-filter=U` empty read as "mergeou".** Empty means "no conflict
now" — even when the merge was not even attempted, because a hook blocked the previous commit.
The measure is that `HEAD` has walked: `antes=$(git rev-parse HEAD)` and compares afterwards. On 14/09 a
loop reported "OK, no conflict" for six PRs that `pre-commit` had blocked.

54. **Green gates read "batch is ready".** `typecheck`, `lint`, `lint:channels`,
`test:unit`, `test:shell` and `test:db` **do not build the app**. Measured on 9/14: the six greens
(823 test files, 194 invariant) and the red `build` in the CI — `Is a directory
    (os error 21)`, in a glob that matched the pnpm platform symlink. The defect lives in **emit**,
where no test arrives. In one batch, `pnpm build` before opening the PR.

55. **Global text replacement when renumbering migration.** Swap `0239` for `0244` in
`baseline.sql` integer rewrites the appendix label of **others** PRs who cited the number.
It happened on 14/09, and the person who reported it was a third PR test. Scope by name
migration file, which is the source of truth.

56. **`sed` to insert multiline text.** It refuses with `unescaped newline inside substitute
    pattern`, and within a loop this fails **in the middle** while the rest follows: on 9/14, 11 of 29
verdicts were not posted and the loop printed "verdicts posted" at the end. Text longer than
one line goes through Python, and the loop checks the `returncode` of each send.


57. **Reconciliation that REMOVES an artifact and leaves the inventory that declared it.** Take away one
workflow, a route or a screen is half the fix: the other half is the map that enumerates it
(`GATILHO_ESPERADO`, `registry.ts`, `SPECS_PARTE_*`). On 14/09 I removed the deployment workflow from
a fork and left its three entries in `GATILHO_ESPERADO` — and I didn't see why, in the worktree of
reconciliation, I only ran the test that I knew was affected. **After reconciling, run the suite,
not the file.** The file you remember is what you already know; What breaks is what you don't
    pensou.

58. **Two reconciliations done in a different order than the merge order.** Reconciled the inventory
from crons `vercel.ts` (deleted on 17/09) from #767 before #805 entered the batch; #805 created a
cron that that inventory didn't know about. Every reconciliation was right against the tree in which
was made. **Inventory is checked in the tree of the assembled LOT, after the last merge** — never
in the isolated reconciliation branch.

59. **Exit 1 with zero failures, and both probes agreeing on zero.** The footer `Tests … 0 failed` and
the empty `grep FAIL` does not exhaust what fails a suite: untreated error comes out in a third
line, `Errors N error`. On 15/09 a batch suite came out `exit=1` with 866 files passed.
The exit code is the authority; when it diverges, read `Errors` — and prove that it is charge by running the
pointed file **isolated, more than once**, and then the suite again in the final tree.

60. **Merge gate that was already red, half fixed.** A PR arrived with `verify`
And `invariants` red ones. I fixed `verify` and assumed `invariants` was the same cause,
without opening the log. It wasn't — it was an invariant that the PR had updated in one of two lines
sisters. **Each red job has its log.** Two reds are not a defect until the second
log say they are.

61. **The measuring instrument lied in three directions in the same batch.** On 15/09 the
`triagem/scripts/complemento.sh` gave the lot 8 dossier three numbers that were his, no
of the PRs — and the analyst only didn't inherit them because he checked each one:
    - **SIGPIPE with `pipefail`.** `echo "$DIFF" | grep -q` returns 141 in large diff (the `grep -q`
closes the pipe on the first hit and `echo` dies). The probe read FALSE precisely when it thought:
`rls_enable AUSENTE — bloqueador` in #865 with the line twice in the diff, and
`migration_constraint`, `migration_idempotente` and `falha_em_verde` simply **disappeared** —
the latter was the real PR find. Fix: here-string (`grep ... <<<"$DIFF"`), without pipe.
    - **Comment married as code.** `definer_revoke: SEM revoke` in #861, which does not create a function
      none: matched `+-- \`security define\` nova ⇒ ... não é acionado`. Repair: the probes
Semantics only read lines added to the code file, without comments.
    - **`.test.tsx` out of the account.** `muda fonte SEM teste` in #860, which brought
`agenda-confirmar-pela-tela.test.tsx`. `main` has more than a hundred `.test.tsx`.

The control that proves the fix has **four quadrants**, not one: define in CODE and in
COMMENT, each in SMALL and LARGE diff. The old script was wrong both ways —
it accused the comment in the small diff and lost the code in the large one. A case-only control
    that motivated the fix would have approved half of it.

62. **Renumber PR migration that brought new invariant: the prose changes, the fixture stays.** When
renumber `0255` from #861 to `0257`, the scoped swap reached three value labels
test (`"segredo-de-app-de-teste-0255"`) inside `tests/invariants/` — and `pre-commit`
blocked, because at the time it was frozen **even when it was born in the same batch**
(freeze was removed on 10/29, #3594; editing is free). The lesson continues: the label
fixture does not mention the migration, it is text without effect. Change only the sentence that points to the
migration(comment, MANIFEST, appendix label, path read by test) and leave the value.

63. **The PR that should close alone continues `OPEN` right after the batch merge.** On 15/09 #841
`OPEN` appeared with lot 7 already `MERGED`, and his head was already an ancestor of `main`. The GitHub
processes closing by ancestry with a delay of tens of seconds. **Measure the
ancestry before acting** (`git merge-base --is-ancestor <head> origin/main`); if it is
ancestor, wait and reread — reopening, commenting, or merging again in this interval produces noise
in the PR of those who contributed.

64. **Prove the JOURNEY OF THE REASON, not the function that the PR changed.** The #858 said in the body "today this is
impossible **even on the screen**: `PainelDeMarcacao` assembles the options from the slot list" — and it changed
just the server. Dossier, three fixers and the skeptic measured the server (sabotages, 620 cases)
and they turned green; Only QA on screen saw that the business owner was still unable to fit in.
**Before measuring, copy the phrase "As it appeared"/"What changes" from the PR to the dossier brief and
write the journey it describes.** This is the one that needs to be green — and if the screen doesn't
offers, screening builds the port (that's what went into batch 8) or declares it in the fragment.

65. **Slice that promises "through the screen" and delivers the action without a caller.** #861 fulfilled the F3 slice of
issue #850 ("App Secret and verify token **on the screen**") with table, action and reading on the route — and
    `git grep updateMetaApp -- app components hooks lib` only thought of the action itself. The probe is
    cheap and goes to pass 4: **every server action or new route has at least one caller outside the
    own file and tests?** Without a caller, the capacity does not exist for those who operate, and the
    fragment that announces it is false.

66. **Table GRANT invariant at `test:db` is green by construction.** The prelude of
    `scripts/test-db.sh` simulates Supabase's default ACL for FUNCTIONS and not for TABLES; in a
    Supabase real every new table from `public` is born with `arwdDxt` to `anon`, `authenticated` and
    `service_role`, and the dump only ADDS grants. The #873 revoked TRUNCATE from `api_audit_log`, the
    invariant came out green, and the skeptic showed `service_role: DELETE 1` with the default ACL reproduced
    — the phrase "append-only, nor `service_role`" from `CLAUDE.md` was already false in `main`. **All PR that
    assert "role X cannot Y in table Z" is measured with `grant all on table … to anon,
    authenticated, service_role` in the transaction BEFORE the PR block** (issue #887 asks for the prelude).

67. **Dedupe by `kind` makes the less serious warning cover the more serious one.** #871 extended `event_dead` to
    death of AI dispatch; with an open media `event_dead`, "AI became unresponsive" does not
    opened. When extending a deduplicated warning to a new case, **measure with another warning of the same type already
    open** — the count "1000 deaths → 1 warning" alone approves the defect.

68. **Migration number promised to PR that did not enter is a debt owed to the contributor.** I wrote on
    #867 "gets `0258`" and at #865 "`0259`"; twenty minutes later #873 and #874 arrived with
    migration, green gates and no pending decision — and they entered early. I had to edit both
    comments. **The number is for whoever ENTERS first**; to the contributor say "the next one free immediately
    of integration".

69. **`bash scripts/test-db.sh` without `pnpm` is a gate that did not rotate.** The prelude prints `✓ install ok`
    and `✓ update ok`, and then `vitest: comando não encontrado`, exit 127 — the green lines are at the
    log, invariants do not. The path is `pnpm test:db`. And `pnpm test:db -- <arquivo>` **no
    filter**: runs 200 (three agents paid 10 minutes for it on the same day).

70. **Do not move the HEAD of a worktree with gates running.** A provenance merge (#860, tree
    identical) entered the batch worktree while `test:unit` was running. Harmless this time, but the
    gates log started declaring a SHA that was no longer the HEAD. Provenance comes **after** the
    gates, or the gates summary declares the **tree** (`git rev-parse HEAD^{tree}`), which is what the
    test measured.

71. **The watchman that swallows `gh`'s failure remains silent during a network outage.** The monitor of a
    re-run had `gh … || { sleep 30; continue; }` and expired in 30 minutes "no event": the network had
    fallen (an agent died with `ENOTFOUND` in the same interval) and the run had already finished green.
    Watchman's Silence is not "still running". **Count consecutive instrument failures and issue warning to
    starting from N**, like any other terminal state.

72. **E2e red on a lot that does not touch the area: measure the flash before investigating the lot.**
    Batch 9 (#893) fell at `logo-moldura-no-tema-escuro` in both attempts, without any
    tag, cache or layout in the diff. The trace showed `POST /api/v1/marca/logo` 200 and the sidebar
    still with the product brand 15 s later — the symptom of a rush that the product itself
    `lib/branding/instalacao.ts` documents. Re-run on the same SHA: green. **The order is: batch diff ×
    spec area; fault trace; re-run on the same SHA; and only then complete.** The flashing light turns
    issue with trace (#895), I can't fix it within the batch.

73. **`git commit … | tail; echo "rc=$?"` prints `rc=0` with the BARRED commit.** Recurrence of
"pipe mask exit" (batch 9, Central notice title): pre-commit refused, `tail` left 0, and
the next line asserted the commit. **In commit, the probe is the HEAD has walked**
(`antes=$(git rev-parse HEAD)` … compare), never an exit printed after pipe.

74. **Changing `args` when resuming a workflow invalidates the cache of everything that interpolates them.** When resuming the
batch 12 I updated `medidoEm`, the SHA of main and the previous batch; the 17 dossiers — the expensive part —
they started over from scratch, because the context block interpolated the three. Worse than the cost: the text
new one had it mounted on a branch that the merge of the previous batch had already deleted, and the agent
obeyed an impossible instruction. **When resuming, change `args` only when the text would be FALSE
without the change**; and, when it changes, reread the entire script looking for the instruction that
new reality made it unrealizable.

75. **Agent killed due to usage limit or reboot leaves commits that the workflow journal does not
records.** The diary only keeps the `result` of those who finished. On the disc, the five groups from batch 12
there were 5 to 12 unpublished local commits, and two had uncommitted work. **Before
    retomar:** `git log <base>..HEAD` in each worktree, save the uncommitted one as patch, restore
the tree and **publish the branches**. Without this, the resumed agent tries `git worktree add -b` in a
path that already exists and fails, or redoes what was already ready — and the resumption prompt needs
say that there is previous work, otherwise it testifies to sabotage that was not carried out.

76. **The scratchpad on `/private/tmp` does not survive a reboot.** On 9/16 the Mac rebooted in the middle of the
batch 12 and took rescue patches, dossiers, the release notice template and the lessons archive.
**What needs to last longer than the session goes to durable disk** — a branch, memory, or a
folder outside of `/tmp`. What is disposable can stay on the scratchpad.

77. **After a reboot, nothing that was running exists anymore.** Supabase from QA, `next start`,
Docker Desktop and test processes disappear; the worktrees and published branches remain. An agent
resumed that relies on the "standing environment" of the previous report measures the void. **Post-reboot recovery
starts with `uptime`, `docker info` and `git status` in each worktree**, not the journal.

78. **Guard whose mechanism was reversed turns red stating a contract that the project does not have
more.** In batch 12, #921 left the integration due to the owner's decision, and the test we wrote for
watch his point of use survived the revert — three red cases charging a stamp that
neither integration nor `main` do any more. **When reversing a PR from within a batch, look for
also what WE write because of him**: guard, fragment, evidence and map line. THE
probe is the mechanism, not the file: if `git grep <símbolo>` in the source returns empty of both
    lados, a guarda perdeu o objeto.

79. **Gate that scans a FOLDER becomes blind when the reading changes address — and the blindness is green.**
The agenda's privacy gate demanded that the screen paths read the external occupancy; o #915
joined the two inline queries in a module, and the case "none asks for the title" became valid for
emptiness, which is exactly the outcome that control existed to deny. **Before touching the
gate, check the decision at the new address** (here: no `select` asks for the title, and the type
returned does not have the field); and then **expand the reach for the owner of the reading**, without taking away
nobody — enlarging is not allowlist, removing is.

80. **Four fronts on the same machine turn a gate into nobody's red.** With QA in
screen, a build from another session, the batch suite and the search agents together, the load reached
    89: cases of `test:db` that take seconds took 36 s, 50 s, and 112 s, and the entire suite died with
`SIGTERM` — which is not reproof, it is death. **Batch gate turns by itself.** Before firing,
measure `uptime` and `ps`; when seeing `exit=143` or absurd times per case, the outcome is to remedy with the
empty machine, never investigate the batch.
