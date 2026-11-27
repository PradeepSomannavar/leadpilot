---
description: Triage a contributor PR end to end — welcome, measure, reproduce, fix, respond. Stop before merge; that belongs to the maintainer.
---

**Before stating any status, run the probe. Prose goes stale; the probe measures the current state.**

Read `triagem/TRIAGEM.md` **from `origin/main`** and follow it exactly:

```bash
git fetch origin && git show origin/main:triagem/TRIAGEM.md
```

**Verify that you read the entire file, because an old copy looks complete.** On 2026-09-08, a
session opened the on-disk file: **319 lines**, ending neatly at "Failure modes," with no indication
that anything was missing — `origin/main` had **1,800**. Twenty sections were missed, and pass 0-bis
was reinvented from scratch. There was no warning; stale documents do not announce that they are stale.

```bash
echo "disco: $(wc -l < triagem/TRIAGEM.md) | main: $(git show origin/main:triagem/TRIAGEM.md | wc -l)"
```

If the two counts differ, **the on-disk copy does not exist for this session** — not for a quick
reference, not even to "check just one thing." The same applies to this command file.

The PR number was provided as an argument; if not, build the queue with **both** commands below —
the second is not optional, and is explained in pass 0-bis:

```bash
gh pr list --state open                       # o mais antigo sem label triagem:*
gh pr list --state closed --limit 20 --json number,author,closedAt,mergedAt \
  --jq '.[] | select(.mergedAt == null) | "#\(.number) \(.author.login) \(.closedAt)"'
```

Six reminders to follow even before opening the file:

1. **Read doctrine from `origin/main`, never from disk — including `TRIAGEM.md`.** Run `git
   fetch` first, and read every gate config with `git show origin/main:<path>`. Your checkout may
   be behind, and triaging with the wrong criteria is worse than not triaging.

   This has happened **within this very pass**: a session read the on-disk `TRIAGEM.md` on a work
   branch where it was 15 KB, while `main` had 86 KB — then triaged without passes 3-bis, 3-ter,
   8-bis, and 12-bis, exactly the passes that session needed. The document describing failure
   mode #1 was itself a victim of failure mode #1.
2. **Welcome the contributor before the verdict**, within minutes, and do not include any evaluation.
   This repository's measured bottleneck is latency, not quality: the historical rejection rate is zero.
3. **Never send a request to the contributor without attaching the measurement that proves the defect.**
   We have asked people to fix bugs that did not exist.
4. **Never merge or close a PR.** That is the maintainer's decision, reported in batches.

    One exception only: when the maintainer delegates it in this same instruction. Delegation applies
    to what it names — delegating the merge does not delegate closing a PR, and delegating the closing
    does not delegate the merge. The delegated part of pass 12's boundary is suspended for this round,
    and not for the following ones.

    For a partially merged PR, without delegated authority to close it, report the disposition of the
    remainder: if it has a destination, the PR
    stays open with it written in the PR itself; if it was discarded, the PR closes saying what went in,
    with the link, and why the rest did not (owner's decision on 16/09/2026, pass 12-ter). And pushing
    to the contributor's PR branch **is** allowed when they allow edits by maintainers —
    a new commit or a merge of `main`, never `--force` or a rebase, announcing it in the PR first (pass 8).
5. **A merge to `main` is not delivery — triage ends only when a release is published** (pass 12). The
   self-hoster pulls the image by version number; a PR that stops at `main` reaches no VPS at all.
   In practice: a PR that changes behavior needs a fragment in `.changes/` (and you write it
   when it is missing, crediting the author); a `## [X.Y.Z]` section written by hand in `CHANGELOG.md` is
   a blocker; and after the merge the cut is made through `Actions → release → Run workflow`. Nobody types
   the number: it is calculated from what the fragments declared.
6. **Record the destination: core, extension, both, or infrastructure/documentation** (pass 2-bis).
   The core remains complete without extensions. This classification guides architecture; it does
   not require contributors to use a nonexistent SDK or authorize removing already-distributed features.

## Tools — run them; don't reread

Executables are in `triagem/instrumentos/` (dependency-free Python 3, `--json` for machine
output; tests in `triagem/instrumentos/tests/`). Run in this order:

```bash
bash    triagem/instrumentos/preflight.sh              # 0. o ambiente mente hoje?
python3 triagem/instrumentos/sonda.py <pr> [<pr>...]   # 1. estado, e de quem é cada vermelho
python3 triagem/instrumentos/apendice.py --arquivo supabase/baseline.sql --verificar   # 2. se houve conflito de apêndice
python3 triagem/instrumentos/renumerar.py --proximo-livre                              # 3. se houve colisão de migration
python3 triagem/instrumentos/promessas.py --abertos    # o que prometemos e não entregamos
```

4. **Before any push, `loop/hooks/pre-push` decides, not you** — for a contributor fork it rejects
   `--force`, a remote tip that is not an ancestor of the pushed commit, and a tip that changed
   since your fetch.

`NÃO MEDIDO` is a result, not an instrument defect: it is returned instead of an unmeasured
negative. Do not interpret it as "not present."
