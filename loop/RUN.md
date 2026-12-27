# RUN.md — how to trigger the gov-loop

The loop is the same in either mode: a throwaway session executes `loop/LOOP.md`
from scratch, guided only by the state on disk. What changes is who presses the button.

**Where the loop RUN: at the main checkout — `/Users/rafaelmelgaco/DeskcommCRM`
(`loop/loop.config.json → main_checkout`) — AFTER branch `gov/setup` is
merged into `main`.** The `DeskcommCRM-gov` worktree exists only to assemble the
machinery without touching the main checkout; it is not the loop house.

## Prerequisites (once, at post-merge main checkout)

- Repo with `main` already containing `gov/setup`; `nvm use && pnpm install`; `jq`
  installed (hooks and score depend on it); Node ≥ 22.18 in PATH
  (`node loop/update-feature.ts` uses native type-stripping); docker (the suite
  `tests/invariants` uses disposable Postgres).
- **Deterministic hooks** (the part of the protocol that isn't prose):
  ```bash
  bash loop/setup-hooks.sh
  ```
This arms via `core.hooksPath`: `pre-commit` (immutability of features.json —
  only `passes`/`verification` change outside of human session with
  `DESKCOMM_GOV_PLAN_EDIT=1`; migration triple with NNNN validated against all
  the local branches; deletion of `tests/invariants/**`) and `pre-push` (push only with
  `DESKCOMM_GOV_PHASE_MERGE=1`, exported only by the turning ritual).
- **Guard PreToolUse from Claude Code** (merge ADDITIVE into `.claude/settings.json`
  local — preserves existing hooks, e.g. from Lina Space):
  ```bash
  node loop/setup-claude-guard.mjs
  ```
Sets the Edit/Write lock on `plan/features.json` (mutation only via
  `node loop/update-feature.ts`), from Edit/Write in existing invariant and from
  Bash commands that delete tests.
- **`.gitignore` of the loop** (operational state is outside of git — otherwise the answer
  of the human in the inbox and the `started` line of sessions.log would dirty the working tree and
  the clean floor guard as stasharia): the block is already in `.gitignore` of the repo
  (`loop/inbox.items.md`, `loop/sessions.log`, `loop/logs/`, `loop/locks/`).
  **`loop/checkpoints/evidence/` is NOT ignored** — checkpoint screenshot is
  versioned evidence.
- `plan/features.json` populated (26 features G1-01..G6-04); `plan/progress.md`
  exists; `loop/loop.config.json`:
  ```json
  {
    "max_sessions_per_day": 12,
    "main_checkout": "/Users/rafaelmelgaco/DeskcommCRM",
    "parallel_ui_lane": false,
    "smoke": "pnpm typecheck && pnpm lint && pnpm test:unit"
  }
  ```
("today" of the daily ceiling is in the America/Sao_Paulo time zone.)
- Slash command (modo interativo): `.claude/commands/deskcomm-gov-loop.md`.
**`/deskcomm-gov-loop`, not `/loop`** — `/loop` collides with the built-in skill
`loop` and with the plugin `ralph-loop` installed on the owner's machine; fire the
Wrong mechanism is a real risk.
- **G1-06 is `human_input`** (the owner's 5 product decisions): phase G1 can
lock on it — the inbox will ask you. The other features of G1 do not depend on it.

## Interactive mode (you looking)

```bash
cd /Users/rafaelmelgaco/DeskcommCRM && claude
> /deskcomm-gov-loop
```
One session = one feature. Want another feature, open ANOTHER session (`claude` again
or `/clear` before `/deskcomm-gov-loop`). Never chain two features together
talk — accumulated context is exactly the off-disk state that the loop prohibits.

Good for: the first ~5 sessions of each phase (calibrate acceptance and briefings
observing), inbox response sessions, post-checkpoint refusal unlocking
(which is interactive in nature) and debugging the loop itself.

## Headless mode (scheduled on the owner's machine)

Save as `loop/run-session.sh` (unversioned by default — create as needed
schedule) and schedule with a cadence of ≥2h:

```bash
#!/usr/bin/env bash
set -u
REPO="/Users/rafaelmelgaco/DeskcommCRM"; cd "$REPO" || exit 1

[ -f loop/STOP ] && exit 0
# gate barato em bash: checkpoint pendente ou recusado => nem invoca o modelo
for r in loop/checkpoints/*-report.md; do
  [ -e "$r" ] || continue
  [ -f "${r%-report.md}.approved" ] || exit 0
done
for rej in loop/checkpoints/*.rejected; do
  [ -e "$rej" ] && exit 0   # fase recusada: destravamento é humano/interativo
done

# lock portátil: flock NÃO existe no macOS stock. mkdir é atômico em POSIX;
# o trap devolve o lock na saída (não usar exec).
LOCKDIR="/tmp/deskcomm-gov-loop.lock.d"
mkdir "$LOCKDIR" 2>/dev/null || exit 0
trap 'rmdir "$LOCKDIR"' EXIT

mkdir -p loop/logs
claude -p "Leia loop/LOOP.md e execute o protocolo à risca." \
  --permission-mode acceptEdits \
  --allowedTools "Read,Edit,Write,Bash,Grep,Glob,Task" \
  >> "loop/logs/$(date +%Y%m%d-%H%M%S)-core.log" 2>&1
```

**launchd (macOS — the owner's machine)** — same pattern as gale-loop:
`~/Library/LaunchAgents/com.deskcomm.gov-loop.plist` with `ProgramArguments`
`/bin/bash -lc '/Users/rafaelmelgaco/DeskcommCRM/loop/run-session.sh'` e
`StartCalendarInterval` every 2 hours in the 7am-11pm window. On Linux/VPS, cron
(`CRON_TZ=America/Sao_Paulo` + `0 7-23/2 * * *`) ou systemd timer.

Cadence ≥2h on purpose: the daily ceiling (`max_sessions_per_day: 12`) is the expense
maximum; the interval gives time for ONE session to end before the next (the lock
/tmp and the lane lock in the repo hold overlap anyway — defense in
profundidade).

## Loop safety rules (unbreakable — and ENFORCED, not just written)

1. **Never `git push` without checkpoint approved — physical enforcement**: the hook
`loop/hooks/pre-push` refuses any push without `DESKCOMM_GOV_PHASE_MERGE=1`, and
this variable is only exported by the phase change ritual (CHECKPOINT.md), which
it only fires with the owner's `.approved`. Nothing leaves the machine without a human gate — for
construction, not by obedience. (Owner's alternative: open PR — CHECKPOINT.md.)
2. **Branch per phase** (`gov/G1`, `gov/G2`...): `main` only receives phase merge
approved — main is always the last state blessed by the owner. Never namespace
   `vendaval/*` nem `feat/EPIC-*`.
3. **Session ceiling/day** (`max_sessions_per_day: 12`) checked by the session itself
via today's `started` lines (America/Sao_Paulo) at `loop/sessions.log` — the
line is written in the OPENING, so a session that dies in the middle counts in the budget.
4. **Kill switch**: `touch loop/STOP` stops the loop in the next session (and the script doesn't even
   invoca o modelo). `rm loop/STOP` religa.
5. **Plan immutability — physical enforcement**: pre-commit
(`loop/hooks/validate-features.sh`) rejects commit that changes any field
`plan/features.json` in addition to `passes`/`verification` — unless
`DESKCOMM_GOV_PLAN_EDIT=1` (human session). And the legitimate mutation is ONLY via
   `node loop/update-feature.ts` (o PreToolUse barra Edit/Write direto).
6. **`tests/invariants/**` — protected deletion, free editing**: freezing the
eval from epic has been retired (the directory is the general suite of invariants from
project, 526 files, behind check `invariants`). Pre-commit
(`guard-invariants.sh`) bar `D`/`R` of invariant that `main` has, without
   `DESKCOMM_GOV_INVARIANTS_EDIT=1`; PreToolUse blocks `rm` before it becomes
   comando. `M` e `A` passam livres.
7. **Triple migration — physical enforcement**: `check-migration-triple.sh` requires
baseline.sql + `-- manifest:` in .sql in the same commit as the new migration and unpublished NNNN in
all local branches (the chain `vendaval/F2-*` has unmerged migrations).
8. **Minimum headless permissions**: `--permission-mode acceptEdits` +
`--allowedTools` explicit (no `--dangerously-skip-permissions` in a
machine with real credentials).
9. **No secret in artifact**: `.env*` outside git; inbox/progress/report never
contain key or PII (LGPD — user feedback has already entered the backlog
abstracted by theme, zero PII in this repo).
10. **Verifier is non-negotiable in any mode** — including interactive "only one
little feature". `passes:true` without PASS registered is corruption of the loop state.
And the verdict is only valid with the orchestrator's hash-check checked (LOOP.md §3).

## Observing the loop (without interrupting)
- `tail -f loop/logs/<mais recente>` — the current session.
- `git log --oneline gov/G1` — what has already entered.
- `plan/progress.md` — the diary. `loop/inbox.items.md` — what needs you.
- `loop/sessions.log` — openings and results (started without pair = session that died).
- `jq '[.features[] | select(.passes)] | length' plan/features.json` — placar (de 26).
